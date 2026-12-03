/**
 * Syslog receiver ("this PC collects remote system logs") configuration model.
 *
 * The listeners run in the main process (`electron/bridges/syslogServer.cjs`);
 * this module owns the persisted shape, its validation and the formatting the
 * panel needs. Wire parsing lives in `syslog.shared.cjs` so the main process
 * and the renderer share one implementation.
 */

export type SyslogTransport = "udp" | "tcp";

export type SyslogSeverity = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface SyslogEntry {
  /** Monotonic id assigned by the receiver; used for dedupe + incremental sync. */
  id: number;
  receivedAt: number;
  /** Timestamp carried by the message, if the device sent one. */
  timestamp: number | null;
  facility: number | null;
  severity: number;
  severityName: string;
  hostname: string;
  appName: string;
  procId: string;
  msgId: string;
  message: string;
  /** Peer address (`ip:port` for UDP, `ip` for TCP). */
  source: string;
  transport: SyslogTransport;
  /** Original wire text, for the "show raw" view. */
  raw: string;
}

export interface SyslogSourceSummary {
  /** Stable key: `hostname|appName`, falling back to the peer address. */
  id: string;
  label: string;
  hostname: string;
  appName: string;
  count: number;
  lastAt: number;
  lastSeverity: number;
}

export interface SyslogCounters {
  received: number;
  dropped: number;
  /** Messages that arrived from an unexpected/oversized source and were cut. */
  truncated: number;
}

export interface SyslogServerStatus {
  running: boolean;
  host: string;
  udpEnabled: boolean;
  tcpEnabled: boolean;
  udpPort: number;
  tcpPort: number;
  counters: SyslogCounters;
  sources: number;
  lastError: string | null;
  /** Every reachable IPv4 address, for the "point your device here" hints. */
  lanAddresses: string[];
  /** Every local IPv4 address, for the bind-address picker. */
  localAddresses: string[];
}

export interface SyslogServerConfig {
  /** Persisted on/off switch: the receiver starts with the app when true. */
  enabled: boolean;
  /**
   * Local address to bind. Empty (or `0.0.0.0`) listens on every interface;
   * `127.0.0.1` keeps it local-only; any other value must be one of this
   * machine's IPv4 addresses.
   */
  bindAddress: string;
  udpEnabled: boolean;
  tcpEnabled: boolean;
  udpPort: number;
  tcpPort: number;
}

export type SyslogServerError =
  | "invalid-port"
  | "invalid-address"
  | "no-transport"
  | "port-in-use"
  | "permission-denied"
  | "listen-failed";

/**
 * 5514 is the conventional unprivileged syslog port. Port 514 needs root on
 * Linux/macOS, so it stays a deliberate choice rather than the default.
 */
export const DEFAULT_SYSLOG_UDP_PORT = 5514;

export const DEFAULT_SYSLOG_SERVER_CONFIG: SyslogServerConfig = {
  enabled: false,
  // Every interface by default: the whole point is that other devices send
  // their logs here. A specific address can be picked in the panel.
  bindAddress: "",
  udpEnabled: true,
  // TCP is on by default too: devices that support only stream syslog (or
  // prefer reliable delivery) must not need a settings trip. Both listeners
  // accept the same port because they are separate protocols.
  tcpEnabled: true,
  udpPort: DEFAULT_SYSLOG_UDP_PORT,
  tcpPort: DEFAULT_SYSLOG_UDP_PORT,
};

export const IDLE_SYSLOG_SERVER_STATUS: SyslogServerStatus = {
  running: false,
  host: "127.0.0.1",
  udpEnabled: false,
  tcpEnabled: false,
  udpPort: DEFAULT_SYSLOG_UDP_PORT,
  tcpPort: DEFAULT_SYSLOG_UDP_PORT,
  counters: { received: 0, dropped: 0, truncated: 0 },
  sources: 0,
  lastError: null,
  lanAddresses: [],
  localAddresses: [],
};

export const SYSLOG_BUFFER_LIMIT = 5000;

function normalizePort(value: unknown, fallback: number): number {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : fallback;
}

export function normalizeSyslogServerConfig(raw: unknown): SyslogServerConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_SYSLOG_SERVER_CONFIG };
  }
  const record = raw as Record<string, unknown>;
  const legacyScope = record.scope === "loopback" ? "127.0.0.1" : "";
  const udpEnabled = typeof record.udpEnabled === "boolean"
    ? record.udpEnabled
    : DEFAULT_SYSLOG_SERVER_CONFIG.udpEnabled;
  const tcpEnabled = typeof record.tcpEnabled === "boolean"
    ? record.tcpEnabled
    : DEFAULT_SYSLOG_SERVER_CONFIG.tcpEnabled;
  return {
    enabled: record.enabled === true,
    bindAddress: typeof record.bindAddress === "string"
      ? record.bindAddress.trim().slice(0, 64)
      : legacyScope,
    // Keeping both transports off would make the switch do nothing; fall back
    // to UDP, the protocol devices send by default.
    udpEnabled: udpEnabled || !tcpEnabled,
    tcpEnabled,
    udpPort: normalizePort(record.udpPort, DEFAULT_SYSLOG_SERVER_CONFIG.udpPort),
    tcpPort: normalizePort(record.tcpPort, DEFAULT_SYSLOG_SERVER_CONFIG.tcpPort),
  };
}

export function resolveSyslogBindHost(config: SyslogServerConfig): string {
  const address = config.bindAddress.trim();
  return address || "0.0.0.0";
}

/** True when the config listens on every interface rather than one address. */
export function isWildcardBindAddress(address: string): boolean {
  return !address.trim() || address.trim() === "0.0.0.0" || address.trim() === "::";
}

export function formatSyslogEndpoint(
  host: string | null | undefined,
  port: number,
  transport: SyslogTransport,
): string {
  const address = host && host.trim() ? host.trim() : "127.0.0.1";
  return `${transport}://${address}:${port}`;
}

/** Lowest (most severe) first, for the panel's severity filter. */
export const SYSLOG_SEVERITY_FILTERS: readonly { id: string; severity: SyslogSeverity }[] = [
  { id: "emerg", severity: 0 },
  { id: "alert", severity: 1 },
  { id: "crit", severity: 2 },
  { id: "err", severity: 3 },
  { id: "warning", severity: 4 },
  { id: "notice", severity: 5 },
  { id: "info", severity: 6 },
  { id: "debug", severity: 7 },
] as const;

/** `maxSeverity` is inclusive: 4 keeps emerg..warning and hides notice/info/debug. */
export function passesSeverityFilter(severity: number, maxSeverity: number | null): boolean {
  if (maxSeverity === null) return true;
  const value = Number(severity);
  if (!Number.isFinite(value)) return true;
  return value <= maxSeverity;
}

export function haystackMatchesSyslogQuery(entry: SyslogEntry, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return syslogHaystack(entry).includes(needle);
}

function syslogHaystack(entry: SyslogEntry): string {
  return `${entry.message} ${entry.hostname} ${entry.appName} ${entry.source}`.toLowerCase();
}

export interface SyslogFilterOptions {
  /** Free-text or regular expression, matched case-insensitively. */
  query: string;
  useRegex: boolean;
  /** Inclusive max severity (0..7); null keeps every severity. */
  maxSeverity: number | null;
  /** Restrict to one source (host · app); null keeps every source. */
  sourceId: string | null;
}

export interface SyslogFilter {
  matches(entry: SyslogEntry): boolean;
  /** Set when the regular expression does not compile; the UI shows it inline. */
  error: string | null;
}

/**
 * Build the panel's filter. An invalid regular expression reports its error and
 * stops filtering (rather than hiding every row, which reads as "no logs").
 */
export function buildSyslogFilter(options: SyslogFilterOptions): SyslogFilter {
  const query = options.query.trim();
  let pattern: RegExp | null = null;
  let error: string | null = null;
  if (query && options.useRegex) {
    try {
      pattern = new RegExp(query, "i");
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Invalid regular expression";
    }
  }
  const needle = query.toLowerCase();
  return {
    error,
    matches(entry) {
      if (options.sourceId && syslogSourceIdFor(entry) !== options.sourceId) return false;
      if (!passesSeverityFilter(entry.severity, options.maxSeverity)) return false;
      if (!query || error) return true;
      // A regular expression targets the log text itself so anchors (^...$) stay
      // predictable; plain text also matches host/app/source.
      if (pattern) return pattern.test(entry.message) || pattern.test(entry.raw);
      return syslogHaystack(entry).includes(needle);
    },
  };
}


export function syslogSourceIdFor(entry: Pick<SyslogEntry, "hostname" | "appName" | "source">): string {
  const host = entry.hostname.trim();
  const app = entry.appName.trim();
  if (host || app) return `${host}|${app}`;
  return entry.source || "unknown";
}
