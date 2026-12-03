import { useSyncExternalStore } from 'react';
import { localStorageAdapter } from '../../infrastructure/persistence/localStorageAdapter';
import { STORAGE_KEY_SYSLOG_SERVER } from '../../infrastructure/config/storageKeys';
import { netcattyBridge } from '../../infrastructure/services/netcattyBridge';
import {
  DEFAULT_SYSLOG_SERVER_CONFIG,
  IDLE_SYSLOG_SERVER_STATUS,
  SYSLOG_BUFFER_LIMIT,
  normalizeSyslogServerConfig,
  resolveSyslogBindHost,
  type SyslogEntry,
  type SyslogServerConfig,
  type SyslogServerError,
  type SyslogServerStatus,
  type SyslogSourceSummary,
} from '../../domain/syslog';

/**
 * App-wide state for the syslog receiver ("collect remote system logs here").
 *
 * The listeners live in the main process, so this store only owns the persisted
 * configuration, mirrors the pushed runtime status, and keeps the entry buffer
 * the viewer renders. It is a module-level store (not a hook) because the
 * receiver must keep collecting while the page is unmounted.
 */

function readStoredConfig(): SyslogServerConfig {
  try {
    const raw = localStorageAdapter.readString(STORAGE_KEY_SYSLOG_SERVER);
    if (!raw) return { ...DEFAULT_SYSLOG_SERVER_CONFIG };
    return normalizeSyslogServerConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SYSLOG_SERVER_CONFIG };
  }
}

type State = {
  config: SyslogServerConfig;
  status: SyslogServerStatus;
  entries: SyslogEntry[];
  sources: SyslogSourceSummary[];
  /** A start/stop round-trip is in flight. */
  busy: boolean;
  /** The list is frozen; incoming entries are still counted by the receiver. */
  paused: boolean;
  error: SyslogServerError | null;
};

let state: State = {
  config: readStoredConfig(),
  status: { ...IDLE_SYSLOG_SERVER_STATUS },
  entries: [],
  sources: [],
  busy: false,
  paused: false,
  error: null,
};

let unsubscribeStatus: (() => void) | null = null;
let unsubscribeBatch: (() => void) | null = null;
let bootstrapped = false;

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function setState(patch: Partial<State>): void {
  state = { ...state, ...patch };
  emit();
}

function persistConfig(config: SyslogServerConfig): void {
  try {
    localStorageAdapter.writeString(STORAGE_KEY_SYSLOG_SERVER, JSON.stringify(config));
  } catch {
    // Storage quota problems must not stop the receiver from starting.
  }
}

export function getSyslogServerState(): State {
  return state;
}

export function subscribeSyslogServer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSyslogServer(): State {
  return useSyncExternalStore(subscribeSyslogServer, getSyslogServerState, getSyslogServerState);
}

function appendEntries(entries: SyslogEntry[]): void {
  if (state.paused || entries.length === 0) return;
  const next = state.entries.concat(entries);
  if (next.length > SYSLOG_BUFFER_LIMIT) {
    next.splice(0, next.length - SYSLOG_BUFFER_LIMIT);
  }
  setState({ entries: next });
}

function applyBatch(batch: {
  entries?: SyslogEntry[];
  counters?: SyslogServerStatus['counters'];
  sources?: SyslogSourceSummary[];
}): void {
  if (!batch) return;
  const status = { ...state.status };
  if (batch.counters) status.counters = batch.counters;
  if (batch.sources) {
    status.sources = batch.sources.length;
    setState({ sources: batch.sources, status });
  } else {
    setState({ status });
  }
  appendEntries(batch.entries ?? []);
}

function applyStatus(status: SyslogServerStatus | undefined): void {
  if (!status) return;
  setState({ status });
}

export function setSyslogServerConfig(patch: Partial<SyslogServerConfig>): void {
  const next = normalizeSyslogServerConfig({ ...state.config, ...patch });
  if (JSON.stringify(next) === JSON.stringify(state.config)) return;
  persistConfig(next);
  setState({ config: next, error: null });
}

/**
 * Start the listeners with the current config. Persists `enabled` so the
 * receiver comes back on the next launch unless the user stops it.
 */
export async function startSyslogServer(): Promise<SyslogServerError | null> {
  const bridge = netcattyBridge.get();
  if (!bridge?.startSyslogServer) {
    setState({ error: 'listen-failed', busy: false });
    return 'listen-failed';
  }
  setState({ busy: true, error: null });
  try {
    const result = await bridge.startSyslogServer({
      bindHost: resolveSyslogBindHost(state.config),
      udpEnabled: state.config.udpEnabled,
      tcpEnabled: state.config.tcpEnabled,
      udpPort: state.config.udpPort,
      tcpPort: state.config.tcpPort,
    });
    if (!result?.success) {
      const failure = (result?.error as SyslogServerError) || 'listen-failed';
      setState({ busy: false, error: failure });
      applyStatus(result?.status);
      return failure;
    }
    const config = { ...state.config, enabled: true };
    persistConfig(config);
    setState({ config, busy: false, error: null });
    applyStatus(result.status);
    return null;
  } catch {
    setState({ busy: false, error: 'listen-failed' });
    return 'listen-failed';
  }
}

export async function stopSyslogServer(): Promise<void> {
  const bridge = netcattyBridge.get();
  const config = { ...state.config, enabled: false };
  persistConfig(config);
  setState({ config, busy: true, error: null });
  try {
    const status = await bridge?.stopSyslogServer?.();
    applyStatus(status);
  } catch {
    // ignore: the run state is authoritative from the next status push
  }
  setState({ busy: false, status: { ...state.status, running: false } });
}

/** Toggle used by the page's main switch; returns the failure, if any. */
export async function setSyslogServerEnabled(
  enabled: boolean,
): Promise<SyslogServerError | null> {
  if (!enabled) {
    await stopSyslogServer();
    return null;
  }
  return startSyslogServer();
}

/** Persist a config change and restart when the listeners are already up. */
export async function updateSyslogServerConfig(
  patch: Partial<SyslogServerConfig>,
): Promise<void> {
  const previous = state.config;
  setSyslogServerConfig(patch);
  if (state.config === previous) return;
  if (state.status.running) await startSyslogServer();
}

export async function clearSyslogEntries(): Promise<void> {
  const bridge = netcattyBridge.get();
  setState({ entries: [], sources: [] });
  try {
    const result = await bridge?.clearSyslogEntries?.();
    applyStatus(result?.status);
  } catch {
    // ignore
  }
}

/**
 * Freeze/unfreeze the rendered list. While paused the receiver keeps buffering
 * in the main process, and resuming reloads that buffer so nothing is lost.
 */
export async function setSyslogPaused(paused: boolean): Promise<void> {
  setState({ paused });
  if (paused) return;
  const bridge = netcattyBridge.get();
  try {
    const result = await bridge?.listSyslogEntries?.();
    if (result?.success && Array.isArray(result.entries)) {
      const next = result.entries.slice(-SYSLOG_BUFFER_LIMIT);
      setState({ entries: next });
    }
  } catch {
    // ignore: the next batch keeps the list moving
  }
}

/**
 * Mirror the main-process status, load the buffer, and resume a receiver the
 * user left enabled. Idempotent; AppView calls it on mount.
 */
export function bootstrapSyslogServer(): () => void {
  if (bootstrapped) return () => {};
  bootstrapped = true;
  const bridge = netcattyBridge.get();
  if (bridge?.onSyslogServerStatus && !unsubscribeStatus) {
    unsubscribeStatus = bridge.onSyslogServerStatus((status) => {
      applyStatus(status as SyslogServerStatus);
    });
  }
  if (bridge?.onSyslogBatch && !unsubscribeBatch) {
    unsubscribeBatch = bridge.onSyslogBatch((batch) => {
      applyBatch(batch);
    });
  }
  void (async () => {
    try {
      const status = await bridge?.getSyslogServerStatus?.();
      applyStatus(status as SyslogServerStatus);
      const snapshot = await bridge?.listSyslogEntries?.();
      if (snapshot?.success && Array.isArray(snapshot.entries)) {
        const next = snapshot.entries.slice(-SYSLOG_BUFFER_LIMIT);
        setState({ entries: next });
      }
    } catch {
      // ignore
    }
    if (state.config.enabled && !state.status.running) {
      void startSyslogServer();
    }
  })();
  return () => {
    bootstrapped = false;
    unsubscribeStatus?.();
    unsubscribeStatus = null;
    unsubscribeBatch?.();
    unsubscribeBatch = null;
  };
}
