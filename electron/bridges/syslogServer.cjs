"use strict";

/**
 * Syslog receiver (RFC 5424 / RFC 3164) for the "remote system logs" page.
 *
 * The listener lives in the main process: other devices point their syslog
 * client at this machine (UDP by default, TCP optional) and the parsed entries
 * are pushed to the renderer in throttled batches. Nothing here touches
 * Electron, so the receiver can be unit-tested under plain node.
 */

const dgram = require("node:dgram");
const net = require("node:net");
const {
  parseSyslogPayload,
  createSyslogTcpFramer,
} = require("../../domain/syslog.shared.cjs");

const DEFAULT_MAX_ENTRIES = 5000;
const BATCH_INTERVAL_MS = 200;
/** Cap a single IPC frame so a burst cannot stall the renderer. */
const MAX_BATCH_ENTRIES = 400;
/** Pending entries held between frames before the oldest are dropped. */
const MAX_PENDING_ENTRIES = 4000;
const MAX_DATAGRAM_BYTES = 64 * 1024;

function describeSource(entry) {
  const host = String(entry.hostname || "").trim();
  const app = String(entry.appName || "").trim();
  if (host && app) return `${host} · ${app}`;
  if (host) return host;
  if (app) return app;
  return entry.source || "unknown";
}

function createSyslogServer(options = {}) {
  const host = typeof options.host === "string" && options.host ? options.host : "0.0.0.0";
  const udpPort = Number(options.udpPort);
  const tcpPort = Number(options.tcpPort);
  const udpEnabled = options.udpEnabled !== false;
  const tcpEnabled = options.tcpEnabled === true;
  const maxEntries = Number.isFinite(options.maxEntries) ? options.maxEntries : DEFAULT_MAX_ENTRIES;
  const onBatch = typeof options.onBatch === "function" ? options.onBatch : () => {};
  const log = typeof options.log === "function" ? options.log : () => {};

  /** @type {import("../../domain/syslog").SyslogEntry[]} */
  const entries = [];
  const sources = new Map();
  let seq = 0;
  let received = 0;
  let dropped = 0;
  let truncated = 0;

  let udpSocket = null;
  let tcpServer = null;
  const tcpSockets = new Set();

  let pending = [];
  let flushTimer = null;
  let closed = false;

  function counters() {
    return { received, dropped, truncated };
  }

  function sourceSummaries() {
    return Array.from(sources.values())
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, 200);
  }

  function scheduleFlush() {
    if (flushTimer || closed) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      if (closed) return;
      const batch = pending;
      pending = [];
      if (batch.length > 0) {
        onBatch({ entries: batch, counters: counters(), sources: sourceSummaries() });
      }
    }, BATCH_INTERVAL_MS);
    // A background burst must not keep the app alive on quit.
    flushTimer.unref?.();
  }

  /** Parse one wire payload and append it to the ring buffer. */
  function ingest(payload, peer, transport) {
    const binary = typeof payload !== "string" && payload != null;
    const text = typeof payload === "string" ? payload : String(payload ?? "");
    if (!text) return null;
    if (binary && payload.length > MAX_DATAGRAM_BYTES) {
      truncated += 1;
    }
    const entry = {
      id: ++seq,
      ...parseSyslogPayload(text, {
        receivedAt: Date.now(),
        source: peer || "",
        transport: transport === "tcp" ? "tcp" : "udp",
      }),
    };
    entries.push(entry);
    received += 1;
    if (entries.length > maxEntries) {
      const overflow = entries.length - maxEntries;
      entries.splice(0, overflow);
      dropped += overflow;
    }

    const key = `${entry.hostname}|${entry.appName}` || entry.source;
    const summary = sources.get(key);
    if (summary) {
      summary.count += 1;
      summary.lastAt = entry.receivedAt;
      summary.lastSeverity = entry.severity;
    } else {
      sources.set(key, {
        id: key,
        label: describeSource(entry),
        hostname: entry.hostname,
        appName: entry.appName,
        count: 1,
        lastAt: entry.receivedAt,
        lastSeverity: entry.severity,
      });
    }

    pending.push(entry);
    if (pending.length > MAX_PENDING_ENTRIES) {
      const overflow = pending.length - MAX_PENDING_ENTRIES;
      pending.splice(0, overflow);
      dropped += overflow;
    }
    scheduleFlush();
    return entry;
  }

  function listenUdp() {
    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket("udp4");
      const onBindError = (error) => {
        try {
          socket.close();
        } catch {
          // already closed
        }
        reject(error);
      };
      socket.once("error", onBindError);
      socket.bind({ address: host, port: udpPort, exclusive: false }, () => {
        socket.removeListener("error", onBindError);
        socket.on("error", (error) => log("[Syslog] UDP error:", error?.message || error));
        socket.on("message", (message, rinfo) => {
          const peer = rinfo?.address ? `${rinfo.address}:${rinfo.port}` : "";
          ingest(message, peer, "udp");
        });
        udpSocket = socket;
        resolve();
      });
    });
  }

  function listenTcp() {
    return new Promise((resolve, reject) => {
      const server = net.createServer((socket) => {
        tcpSockets.add(socket);
        const framer = createSyslogTcpFramer();
        socket.on("data", (chunk) => {
          for (const message of framer.feed(chunk)) {
            ingest(message, socket.remoteAddress || "", "tcp");
          }
        });
        socket.on("error", () => {
          // Client resets are normal for TCP syslog senders.
        });
        socket.on("close", () => tcpSockets.delete(socket));
      });
      const onListenError = (error) => {
        try {
          server.close();
        } catch {
          // not listening yet
        }
        reject(error);
      };
      server.once("error", onListenError);
      server.listen({ host, port: tcpPort }, () => {
        server.removeListener("error", onListenError);
        server.on("error", (error) => log("[Syslog] TCP error:", error?.message || error));
        tcpServer = server;
        resolve();
      });
    });
  }

  async function listen() {
    closed = false;
    try {
      if (udpEnabled) await listenUdp();
      if (tcpEnabled) await listenTcp();
    } catch (error) {
      await close();
      throw error;
    }
  }

  async function close() {
    closed = true;
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const socket = udpSocket;
    udpSocket = null;
    if (socket) {
      await new Promise((resolve) => {
        try {
          socket.close(resolve);
        } catch {
          resolve();
        }
      });
    }
    const server = tcpServer;
    tcpServer = null;
    for (const client of Array.from(tcpSockets)) {
      try {
        client.destroy();
      } catch {
        // ignore
      }
    }
    tcpSockets.clear();
    if (server) {
      await new Promise((resolve) => {
        try {
          server.close(resolve);
        } catch {
          resolve();
        }
      });
    }
  }

  function getStatus() {
    return {
      running: Boolean(udpSocket || tcpServer),
      host,
      udpEnabled: Boolean(udpSocket),
      tcpEnabled: Boolean(tcpServer),
      udpPort,
      tcpPort,
      counters: counters(),
      sources: sources.size,
      lastError: null,
    };
  }

  function snapshot() {
    return entries.slice();
  }

  function clear() {
    entries.length = 0;
    sources.clear();
    pending = [];
    received = 0;
    dropped = 0;
    truncated = 0;
  }

  return { listen, close, getStatus, snapshot, clear, ingest, listSources: sourceSummaries };
}

module.exports = {
  createSyslogServer,
  describeSource,
  DEFAULT_MAX_ENTRIES,
  MAX_BATCH_ENTRIES,
};
