const test = require("node:test");
const assert = require("node:assert/strict");

const {
  parseSyslogPayload,
  parsePriority,
  severityName,
  createSyslogTcpFramer,
} = require("./syslog.shared.cjs");

test("parsePriority splits facility and severity", () => {
  assert.deepEqual(parsePriority("<34>1 - - - - - -"), {
    facility: 4,
    severity: 2,
    rest: "1 - - - - - -",
  });
  // Out-of-range priority is treated as "no header" instead of crashing.
  assert.equal(parsePriority("<999>hello").severity, null);
  assert.equal(parsePriority("hello").facility, null);
});

test("severityName covers every RFC level", () => {
  assert.equal(severityName(0), "emerg");
  assert.equal(severityName(3), "err");
  assert.equal(severityName(7), "debug");
  assert.equal(severityName(42), "info");
});

test("parses an RFC 5424 message with structured data", () => {
  const entry = parseSyslogPayload(
    '<165>1 2024-05-01T12:34:56.789Z web01 nginx 4242 ID47 [exampleSDID@32473 iut="3" eventSource="Application"] Started worker',
    { receivedAt: 1700000000000, source: "10.0.0.5:514", transport: "udp" },
  );
  assert.equal(entry.facility, 20);
  assert.equal(entry.severity, 5);
  assert.equal(entry.severityName, "notice");
  assert.equal(entry.hostname, "web01");
  assert.equal(entry.appName, "nginx");
  assert.equal(entry.procId, "4242");
  assert.equal(entry.msgId, "ID47");
  assert.equal(entry.message, "Started worker");
  assert.equal(entry.timestamp, Date.parse("2024-05-01T12:34:56.789Z"));
  assert.equal(entry.source, "10.0.0.5:514");
  assert.equal(entry.transport, "udp");
});

test("parses an RFC 5424 message with a dash structured-data field", () => {
  const entry = parseSyslogPayload("<14>1 - host app - - - hello world");
  assert.equal(entry.severity, 6);
  assert.equal(entry.hostname, "host");
  assert.equal(entry.appName, "app");
  assert.equal(entry.message, "hello world");
  assert.equal(entry.timestamp, null);
});

test("parses an RFC 3164 message with a tag and pid", () => {
  const entry = parseSyslogPayload(
    "<34>Oct 11 22:14:15 mymachine su[123]: 'su root' failed for lonvick on /dev/pts/8",
    { receivedAt: Date.parse("2024-10-11T22:14:20Z") },
  );
  assert.equal(entry.facility, 4);
  assert.equal(entry.severity, 2);
  assert.equal(entry.hostname, "mymachine");
  assert.equal(entry.appName, "su");
  assert.equal(entry.procId, "123");
  assert.match(entry.message, /failed for lonvick/);
  assert.ok(entry.timestamp && entry.timestamp > 0);
});

test("keeps non-standard payloads as raw messages", () => {
  const entry = parseSyslogPayload("<13>plain device text without a header");
  assert.equal(entry.severity, 5);
  assert.equal(entry.hostname, "");
  assert.equal(entry.message, "plain device text without a header");
  assert.equal(entry.raw, "<13>plain device text without a header");
});

test("TCP framer reads octet-counted frames", () => {
  const framer = createSyslogTcpFramer();
  const payload = "<13>counted";
  const prefix = `${payload.length} `;
  assert.deepEqual(framer.feed(`${prefix}${payload}`), [payload]);
  // A partial frame stays buffered until the rest arrives.
  assert.deepEqual(framer.feed(`${prefix}<13>cou`), []);
  assert.deepEqual(framer.feed("nted"), ["<13>counted"]);
});

test("TCP framer reads newline-delimited frames", () => {
  const framer = createSyslogTcpFramer();
  assert.deepEqual(framer.feed("<14>a\n<14>b\n"), ["<14>a", "<14>b"]);
});

test("TCP framer buffers partial newline messages", () => {
  const framer = createSyslogTcpFramer();
  assert.deepEqual(framer.feed("<13>part one"), []);
  assert.deepEqual(framer.feed(" and two\nrest"), ["<13>part one and two"]);
  assert.deepEqual(framer.feed("\n"), ["rest"]);
});
