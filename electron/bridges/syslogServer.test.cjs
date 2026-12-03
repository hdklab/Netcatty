"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createSyslogServer, describeSource } = require("./syslogServer.cjs");

function collectServer(options = {}) {
  const batches = [];
  const server = createSyslogServer({
    host: "127.0.0.1",
    udpEnabled: false,
    tcpEnabled: false,
    udpPort: 5514,
    tcpPort: 5514,
    ...options,
    onBatch: (batch) => batches.push(batch),
  });
  return { server, batches };
}

test("ingest parses, numbers and summarizes entries", () => {
  const { server } = collectServer();
  const first = server.ingest("<13>May  1 10:00:00 host app[7]: hello", "10.0.0.9:514", "udp");
  const second = server.ingest("<11>1 2024-05-01T10:00:01Z host app - - - boom", "10.0.0.9:514", "tcp");
  assert.equal(first.id, 1);
  assert.equal(second.id, 2);
  assert.equal(first.severity, 5);
  assert.equal(second.severity, 3);
  assert.equal(second.transport, "tcp");

  const status = server.getStatus();
  assert.equal(status.counters.received, 2);
  assert.equal(status.sources, 1, "same host+app is one source");
  assert.equal(status.running, false);

  const sources = server.listSources();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].label, "host · app");
  assert.equal(sources[0].count, 2);
  assert.equal(sources[0].lastSeverity, 3);
});

test("the ring buffer keeps only the newest entries and counts the drops", () => {
  const { server } = collectServer({ maxEntries: 3 });
  for (let index = 0; index < 5; index += 1) {
    server.ingest(`<13>May  1 10:00:0${index} host app: line ${index}`, "10.0.0.9:514", "udp");
  }
  const snapshot = server.snapshot();
  assert.equal(snapshot.length, 3);
  assert.deepEqual(snapshot.map((entry) => entry.id), [3, 4, 5]);
  assert.equal(server.getStatus().counters.received, 5);
  assert.equal(server.getStatus().counters.dropped, 2);
});

test("clear resets entries, sources and counters", () => {
  const { server } = collectServer();
  server.ingest("<13>May  1 10:00:00 host app: hello", "10.0.0.9:514", "udp");
  server.clear();
  assert.deepEqual(server.snapshot(), []);
  assert.deepEqual(server.listSources(), []);
  assert.deepEqual(server.getStatus().counters, { received: 0, dropped: 0, truncated: 0 });
});

test("unparseable payloads are still ingested at info severity", () => {
  const { server } = collectServer();
  const entry = server.ingest("raw device text", "192.0.2.10:1234", "udp");
  assert.equal(entry.severity, 6);
  assert.equal(entry.message, "raw device text");
  assert.equal(entry.source, "192.0.2.10:1234");
});

test("describeSource falls back through app, host and peer", () => {
  assert.equal(describeSource({ hostname: "a", appName: "b", source: "x" }), "a · b");
  assert.equal(describeSource({ hostname: "a", appName: "", source: "x" }), "a");
  assert.equal(describeSource({ hostname: "", appName: "b", source: "x" }), "b");
  assert.equal(describeSource({ hostname: "", appName: "", source: "x" }), "x");
});

test("batches are coalesced instead of one IPC frame per message", async () => {
  const { server, batches } = collectServer();
  server.ingest("<13>May  1 10:00:00 host app: one", "10.0.0.9:514", "udp");
  server.ingest("<13>May  1 10:00:01 host app: two", "10.0.0.9:514", "udp");
  assert.equal(batches.length, 0, "nothing is pushed synchronously");
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(batches.length, 1);
  assert.equal(batches[0].entries.length, 2);
  assert.equal(batches[0].counters.received, 2);
});
