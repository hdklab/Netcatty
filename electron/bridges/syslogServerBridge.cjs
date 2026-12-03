"use strict";

/**
 * Syslog receiver bridge - lets this Netcatty instance collect system logs
 * from remote devices. The listeners live in the main process; the renderer
 * only owns configuration, the entry buffer and the status display.
 *
 * Channels:
 *   netcatty:syslog:start  / :stop / :status / :snapshot / :clear
 *   netcatty:syslog:batch  (push)  parsed entries
 *   netcatty:syslog:status (push)  running state + counters
 */

const os = require("node:os");
const { createSyslogServer } = require("./syslogServer.cjs");

/** Electron is required lazily so the bridge can be unit-tested under plain node. */
function getBrowserWindow() {
  try {
    return require("electron").BrowserWindow || null;
  } catch {
    return null;
  }
}

const STATUS_CHANNEL = "netcatty:syslog:status";
const BATCH_CHANNEL = "netcatty:syslog:batch";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const LAN_HOSTS = new Set(["0.0.0.0", "::"]);

let current = null;
let broadcastTimer = null;
let lastError = null;

/**
 * Resolve the requested bind address. Only loopback, the wildcard or one of
 * this machine's own IPv4 addresses is accepted; anything else is rejected so
 * a stale saved address cannot silently widen the listener to every interface.
 */
function normalizeBindHost(value, localAddresses) {
  const text = String(value ?? "").trim();
  if (!text) return "0.0.0.0";
  if (LOOPBACK_HOSTS.has(text)) return "127.0.0.1";
  if (LAN_HOSTS.has(text)) return "0.0.0.0";
  if (localAddresses.includes(text)) return text;
  return null;
}

function normalizePort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

/**
 * Every usable IPv4 address, used for the "point your device here" hints.
 * Virtual/bridge interfaces are skipped so the addresses shown are reachable
 * from another machine on the network.
 */
let lanAddressCache = { at: 0, addresses: [] };

function pickLanAddresses() {
  if (Date.now() - lanAddressCache.at < 5000) return lanAddressCache.addresses;
  const VIRTUAL = /^(docker|br-|veth|virbr|vmnet|vboxnet|utun|tun|tap|wg|tailscale|zt|ham|podman|Mihomo|mihomo|lo)/i;
  const addresses = [];
  try {
    for (const [name, entries] of Object.entries(os.networkInterfaces() || {})) {
      if (VIRTUAL.test(name)) continue;
      for (const entry of entries || []) {
        if (!entry || entry.family !== "IPv4" || entry.internal) continue;
        if (entry.address.startsWith("127.") || entry.address.startsWith("169.254.")) continue;
        addresses.push(entry.address);
      }
    }
  } catch {
    // ignore
  }
  const unique = [...new Set(addresses)];
  lanAddressCache = { at: Date.now(), addresses: unique };
  return unique;
}

const IDLE_STATUS = {
  running: false,
  host: "127.0.0.1",
  udpEnabled: false,
  tcpEnabled: false,
  udpPort: 5514,
  tcpPort: 5514,
  counters: { received: 0, dropped: 0, truncated: 0 },
  sources: 0,
  lastError: null,
  lanAddresses: [],
  localAddresses: [],
};

function pickLocalAddresses() {
  const lanAddresses = pickLanAddresses();
  return [...new Set([...lanAddresses, "127.0.0.1"])];
}

function getStatus() {
  const lanAddresses = pickLanAddresses();
  const localAddresses = pickLocalAddresses();
  if (!current) return { ...IDLE_STATUS, lanAddresses, localAddresses };
  return { ...current.server.getStatus(), lastError, lanAddresses, localAddresses };
}

/** Coalesce status frames so a burst of traffic is not one IPC call per entry. */
function scheduleBroadcast() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    broadcastStatus();
  }, 250);
  broadcastTimer.unref?.();
}

function broadcastStatus() {
  const payload = getStatus();
  const BrowserWindow = getBrowserWindow();
  for (const win of BrowserWindow?.getAllWindows?.() || []) {
    if (win?.isDestroyed?.()) continue;
    try {
      win.webContents.send(STATUS_CHANNEL, payload);
    } catch {
      // window may be closing
    }
  }
}

function broadcastBatch(batch) {
  const BrowserWindow = getBrowserWindow();
  for (const win of BrowserWindow?.getAllWindows?.() || []) {
    if (win?.isDestroyed?.()) continue;
    try {
      win.webContents.send(BATCH_CHANNEL, batch);
    } catch {
      // window may be closing
    }
  }
}

async function stopSyslogServer() {
  if (!current) return getStatus();
  const { server } = current;
  current = null;
  try {
    await server.close();
  } catch (error) {
    console.error("[Syslog] failed to close listeners:", error);
  }
  console.log("[Syslog] receiver stopped");
  scheduleBroadcast();
  return getStatus();
}

async function startSyslogServer(payload = {}) {
  const udpEnabled = payload.udpEnabled !== false;
  const tcpEnabled = payload.tcpEnabled === true;
  if (!udpEnabled && !tcpEnabled) {
    return { success: false, error: "no-transport", status: getStatus() };
  }
  const udpPort = normalizePort(payload.udpPort ?? 5514);
  const tcpPort = normalizePort(payload.tcpPort ?? 5514);
  if ((udpEnabled && !udpPort) || (tcpEnabled && !tcpPort)) {
    return { success: false, error: "invalid-port", status: getStatus() };
  }
  const localAddresses = pickLocalAddresses();
  const host = normalizeBindHost(payload.bindHost ?? payload.host, localAddresses);
  if (host === null) {
    return { success: false, error: "invalid-address", status: getStatus() };
  }

  await stopSyslogServer();
  lastError = null;

  const server = createSyslogServer({
    host,
    udpEnabled,
    tcpEnabled,
    udpPort: udpPort || 5514,
    tcpPort: tcpPort || 5514,
    onBatch: (batch) => {
      broadcastBatch(batch);
      scheduleBroadcast();
    },
    log: (...args) => console.log(...args),
  });

  try {
    await server.listen();
  } catch (error) {
    const code = error?.code === "EADDRINUSE"
      ? "port-in-use"
      : error?.code === "EACCES"
        ? "permission-denied"
        : "listen-failed";
    lastError = error?.message || String(error);
    console.warn(`[Syslog] failed to start (${code}):`, lastError);
    return { success: false, error: code, detail: lastError, status: getStatus() };
  }

  current = { server, host };
  console.log(
    `[Syslog] receiver listening on ${host} (udp=${udpEnabled ? udpPort : "off"}, tcp=${tcpEnabled ? tcpPort : "off"})`,
  );
  broadcastStatus();
  return { success: true, status: getStatus() };
}

function listSyslogEntries() {
  if (!current) return { success: true, entries: [] };
  return { success: true, entries: current.server.snapshot() };
}

function clearSyslogEntries() {
  current?.server.clear();
  const status = getStatus();
  broadcastStatus();
  return { success: true, status };
}

function registerHandlers(ipcMain) {
  ipcMain.handle("netcatty:syslog:start", (_event, payload) => startSyslogServer(payload || {}));
  ipcMain.handle("netcatty:syslog:stop", () => stopSyslogServer());
  ipcMain.handle("netcatty:syslog:status", () => getStatus());
  ipcMain.handle("netcatty:syslog:snapshot", () => listSyslogEntries());
  ipcMain.handle("netcatty:syslog:clear", () => clearSyslogEntries());
}

module.exports = {
  registerHandlers,
  startSyslogServer,
  stopSyslogServer,
  getStatus,
  listSyslogEntries,
  clearSyslogEntries,
  STATUS_CHANNEL,
  BATCH_CHANNEL,
};
