import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_SYSLOG_SERVER_CONFIG,
  buildSyslogFilter,
  formatSyslogEndpoint,
  isWildcardBindAddress,
  normalizeSyslogServerConfig,
  passesSeverityFilter,
  resolveSyslogBindHost,
  syslogSourceIdFor,
  type SyslogEntry,
} from "./syslog";

function entry(patch: Partial<SyslogEntry> = {}): SyslogEntry {
  return {
    id: 1,
    receivedAt: 1,
    timestamp: null,
    facility: 1,
    severity: 6,
    severityName: "info",
    hostname: "web01",
    appName: "nginx",
    procId: "",
    msgId: "",
    message: "started worker",
    source: "10.0.0.5:514",
    transport: "udp",
    raw: "",
    ...patch,
  };
}

test("defaults listen on both transports and every interface", () => {
  const config = normalizeSyslogServerConfig(undefined);
  assert.deepEqual(config, DEFAULT_SYSLOG_SERVER_CONFIG);
  assert.equal(config.udpEnabled, true);
  assert.equal(config.tcpEnabled, true);
  assert.equal(config.bindAddress, "");
  assert.equal(resolveSyslogBindHost(config), "0.0.0.0");
  assert.equal(isWildcardBindAddress(config.bindAddress), true);
  assert.equal(resolveSyslogBindHost({ ...config, bindAddress: "127.0.0.1" }), "127.0.0.1");
  assert.equal(isWildcardBindAddress("10.1.2.3"), false);
});

test("a specific local address and legacy scope are both honoured", () => {
  assert.equal(
    normalizeSyslogServerConfig({ bindAddress: "192.168.1.28" }).bindAddress,
    "192.168.1.28",
  );
  assert.equal(normalizeSyslogServerConfig({ scope: "loopback" }).bindAddress, "127.0.0.1");
  assert.equal(normalizeSyslogServerConfig({ scope: "lan" }).bindAddress, "");
});

test("normalization rejects garbage ports and keeps one transport on", () => {
  const config = normalizeSyslogServerConfig({
    enabled: true,
    scope: "weird",
    udpEnabled: false,
    tcpEnabled: false,
    udpPort: 0,
    tcpPort: "70000",
  });
  assert.equal(config.enabled, true);
  assert.equal(config.bindAddress, "");
  assert.equal(config.udpEnabled, true, "both transports off would make the switch dead");
  assert.equal(config.udpPort, DEFAULT_SYSLOG_SERVER_CONFIG.udpPort);
  assert.equal(config.tcpPort, DEFAULT_SYSLOG_SERVER_CONFIG.tcpPort);
});

test("normalization keeps a valid explicit port", () => {
  const config = normalizeSyslogServerConfig({ udpPort: 514, tcpPort: 601 });
  assert.equal(config.udpPort, 514);
  assert.equal(config.tcpPort, 601);
});

test("endpoint formatting never renders an empty host", () => {
  assert.equal(formatSyslogEndpoint("192.168.1.28", 5514, "udp"), "udp://192.168.1.28:5514");
  assert.equal(formatSyslogEndpoint("", 5514, "tcp"), "tcp://127.0.0.1:5514");
});

test("severity filter is an inclusive ceiling", () => {
  assert.equal(passesSeverityFilter(0, null), true);
  assert.equal(passesSeverityFilter(0, 3), true);
  assert.equal(passesSeverityFilter(3, 3), true);
  assert.equal(passesSeverityFilter(6, 3), false);
});

test("source id prefers host and app, else the peer address", () => {
  assert.equal(syslogSourceIdFor(entry()), "web01|nginx");
  assert.equal(syslogSourceIdFor(entry({ hostname: "", appName: "" })), "10.0.0.5:514");
});

test("plain query matches message, host, app and source", () => {
  const filter = buildSyslogFilter({ query: "WORKER", useRegex: false, maxSeverity: null, sourceId: null });
  assert.equal(filter.matches(entry()), true);
  assert.equal(filter.matches(entry({ message: "other" })), false);
  const byHost = buildSyslogFilter({ query: "10.0.0", useRegex: false, maxSeverity: null, sourceId: null });
  assert.equal(byHost.matches(entry()), true);
});

test("regex filter compiles and matches the log text case-insensitively", () => {
  const filter = buildSyslogFilter({
    query: "^start.*(worker|job)$",
    useRegex: true,
    maxSeverity: null,
    sourceId: null,
  });
  assert.equal(filter.error, null);
  assert.equal(filter.matches(entry()), true);
  assert.equal(filter.matches(entry({ message: "created worker" })), false);
  // A raw fallback line is still searchable when the device sent no header.
  assert.equal(
    filter.matches(entry({ message: "start job", raw: "<13>start job" })),
    true,
  );
});

test("an invalid regex reports its error and stops filtering", () => {
  const filter = buildSyslogFilter({
    query: "(unclosed",
    useRegex: true,
    maxSeverity: null,
    sourceId: null,
  });
  assert.ok(filter.error);
  assert.equal(filter.matches(entry()), true, "must not hide every row");
});

test("severity and source filters compose", () => {
  const filter = buildSyslogFilter({
    query: "",
    useRegex: false,
    maxSeverity: 4,
    sourceId: "web01|nginx",
  });
  assert.equal(filter.matches(entry({ severity: 4 })), true);
  assert.equal(filter.matches(entry({ severity: 6 })), false);
  assert.equal(filter.matches(entry({ severity: 4, hostname: "db01" })), false);
});
