"use strict";

/**
 * Syslog wire-format helpers shared by the main-process receiver
 * (`electron/bridges/syslogServer.cjs`) and the renderer formatting code.
 *
 * Supports the two standard formats devices actually emit:
 *   - RFC 5424 (version 1, structured data, optional fields)
 *   - RFC 3164 (BSD legacy: `Mmm dd hh:mm:ss host tag[pid]: msg`)
 * Anything else is kept as a raw message so a non-standard device is still
 * visible instead of being dropped.
 */

const SYSLOG_SEVERITY_NAMES = [
  "emerg",
  "alert",
  "crit",
  "err",
  "warning",
  "notice",
  "info",
  "debug",
];

const SYSLOG_MAX_RAW_CHARS = 8192;

const MONTHS = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

function severityName(severity) {
  const index = Number(severity);
  if (!Number.isInteger(index) || index < 0 || index > 7) return "info";
  return SYSLOG_SEVERITY_NAMES[index];
}

function severityFromName(name) {
  const index = SYSLOG_SEVERITY_NAMES.indexOf(String(name || "").toLowerCase());
  return index >= 0 ? index : 6;
}

/**
 * Parse the leading `<PRI>` header. Returns nulls when the datagram has no
 * valid priority (some appliances send bare text) so callers can fall back.
 */
function parsePriority(text) {
  const match = /^<(\d{1,3})>/.exec(text);
  if (!match) return { facility: null, severity: null, rest: text };
  const priority = Number(match[1]);
  if (!Number.isFinite(priority) || priority < 0 || priority > 191) {
    return { facility: null, severity: null, rest: text };
  }
  return {
    facility: Math.floor(priority / 8),
    severity: priority % 8,
    rest: text.slice(match[0].length),
  };
}

/** RFC 3164 timestamps omit the year; assume the current one and fix the wrap. */
function parseLegacyTimestamp(monthName, dayText, timeText, now) {
  const month = MONTHS[monthName];
  const day = Number(dayText);
  if (month === undefined || !Number.isFinite(day)) return null;
  const time = /^(\d{2}):(\d{2}):(\d{2})$/.exec(timeText);
  if (!time) return null;
  const reference = new Date(now);
  let year = reference.getFullYear();
  const stamp = new Date(
    year,
    month,
    day,
    Number(time[1]),
    Number(time[2]),
    Number(time[3]),
  );
  // A December log read on Jan 1st, or a clock-skewed device, otherwise lands
  // in the future; roll back a year in that case.
  if (stamp.getTime() - reference.getTime() > 24 * 60 * 60 * 1000) {
    year -= 1;
    stamp.setFullYear(year);
  }
  const value = stamp.getTime();
  return Number.isFinite(value) ? value : null;
}

function parseTimestamp(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed === "-") return null;
  const value = Date.parse(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** RFC 5424 structured data: `-` or one or more `[...]` blocks (escapes included). */
function readStructuredData(text) {
  const trimmed = text.replace(/^\uFEFF/, "");
  if (!trimmed.startsWith("[")) {
    const dash = /^-\s?/.exec(trimmed);
    if (dash) return { rest: trimmed.slice(dash[0].length) };
    return { rest: trimmed };
  }
  let index = 0;
  while (index < trimmed.length && trimmed[index] === "[") {
    index += 1;
    let escaped = false;
    while (index < trimmed.length) {
      const char = trimmed[index];
      if (escaped) {
        escaped = false;
        index += 1;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        index += 1;
        continue;
      }
      if (char === "]") {
        index += 1;
        break;
      }
      index += 1;
    }
    while (trimmed[index] === " ") index += 1;
  }
  return { rest: trimmed.slice(index) };
}

const RFC5424_HEADER = /^1\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s/;

function dashToEmpty(value) {
  return !value || value === "-" ? "" : value;
}

function parseRfc5424(rest) {
  const header = RFC5424_HEADER.exec(rest);
  if (!header) return null;
  const afterHeader = rest.slice(header[0].length);
  const { rest: message } = readStructuredData(afterHeader);
  return {
    timestamp: parseTimestamp(header[1]),
    hostname: dashToEmpty(header[2]),
    appName: dashToEmpty(header[3]),
    procId: dashToEmpty(header[4]),
    msgId: dashToEmpty(header[5]),
    message: message.replace(/^\uFEFF/, "").trim(),
  };
}

const RFC3164_HEADER =
  /^([A-Z][a-z]{2})\s{1,2}(\d{1,2})\s(\d{2}:\d{2}:\d{2})\s+(\S+)\s*([\s\S]*)$/;

function parseRfc3164(rest, now) {
  const header = RFC3164_HEADER.exec(rest);
  if (!header) return null;
  const body = header[5] || "";
  const tag = /^([^\s:[\]]+)(?:\[(\d+)\])?:\s?([\s\S]*)$/.exec(body);
  return {
    timestamp: parseLegacyTimestamp(header[1], header[2], header[3], now),
    hostname: header[4].trim(),
    appName: tag ? tag[1] : "",
    procId: tag && tag[2] ? tag[2] : "",
    msgId: "",
    message: (tag ? tag[3] : body).trim(),
  };
}

/**
 * Turn one wire payload (one UDP datagram or one framed TCP message) into the
 * normalized entry the renderer renders. Never throws: unparseable content is
 * returned as a raw message at info severity.
 */
function parseSyslogPayload(raw, meta = {}) {
  const receivedAt = Number.isFinite(meta.receivedAt) ? meta.receivedAt : Date.now();
  const text = String(raw ?? "")
    .split("\u0000")
    .join("")
    .replace(/\r?\n+$/, "");
  const parsedPriority = parsePriority(text);
  let parsed = parseRfc5424(parsedPriority.rest);
  if (!parsed) parsed = parseRfc3164(parsedPriority.rest, receivedAt);
  if (!parsed) {
    parsed = {
      timestamp: null,
      hostname: "",
      appName: "",
      procId: "",
      msgId: "",
      message: parsedPriority.rest.trim(),
    };
  }
  const severity = parsedPriority.severity === null ? 6 : parsedPriority.severity;
  return {
    receivedAt,
    timestamp: parsed.timestamp,
    facility: parsedPriority.facility === null ? null : parsedPriority.facility,
    severity,
    severityName: severityName(severity),
    hostname: parsed.hostname.slice(0, 255),
    appName: parsed.appName.slice(0, 128),
    procId: parsed.procId.slice(0, 64),
    msgId: parsed.msgId.slice(0, 64),
    message: parsed.message.slice(0, 16384),
    source: String(meta.source || "").slice(0, 128),
    transport: meta.transport === "tcp" ? "tcp" : "udp",
    raw: text.slice(0, SYSLOG_MAX_RAW_CHARS),
  };
}

/**
 * RFC 6587 TCP framing. A stream carries either octet-counted frames
 * (`123 <payload>`) or newline-delimited messages; both are accepted because
 * devices differ. Returns a stateful `feed(chunk)` that yields whole messages.
 */
function createSyslogTcpFramer(options = {}) {
  const maxBuffer = Number.isFinite(options.maxBuffer) ? options.maxBuffer : 512 * 1024;
  let buffer = "";

  return {
    feed(chunk) {
      buffer += typeof chunk === "string" ? chunk : String(chunk ?? "");
      const messages = [];
      for (;;) {
        const counted = /^(\d{1,7}) /.exec(buffer);
        if (counted) {
          const length = Number(counted[1]);
          if (!Number.isFinite(length) || length <= 0 || length > maxBuffer) {
            // Broken count: drop the header so the stream can resynchronize.
            buffer = buffer.slice(counted[0].length);
            continue;
          }
          const start = counted[0].length;
          if (buffer.length < start + length) break;
          messages.push(buffer.slice(start, start + length));
          buffer = buffer.slice(start + length);
          continue;
        }
        const newline = buffer.indexOf("\n");
        if (newline < 0) break;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.trim()) messages.push(line);
      }
      if (buffer.length > maxBuffer) buffer = "";
      return messages;
    },
    get pendingChars() {
      return buffer.length;
    },
  };
}

module.exports = {
  SYSLOG_SEVERITY_NAMES,
  SYSLOG_MAX_RAW_CHARS,
  severityName,
  severityFromName,
  parsePriority,
  parseLegacyTimestamp,
  parseSyslogPayload,
  createSyslogTcpFramer,
};
