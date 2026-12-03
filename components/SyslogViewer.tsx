import {
  ArrowDownToLine,
  Copy,
  Pause,
  Play,
  Rss,
  Search,
  ServerCog,
  Trash2,
} from 'lucide-react';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../application/i18n/I18nProvider';
import {
  clearSyslogEntries,
  setSyslogPaused,
  setSyslogServerEnabled,
  updateSyslogServerConfig,
  useSyslogServer,
} from '../application/state/syslogStore';
import {
  SYSLOG_SEVERITY_FILTERS,
  buildSyslogFilter,
  formatSyslogEndpoint,
  isWildcardBindAddress,
  type SyslogEntry,
} from '../domain/syslog';
import { cn } from '../lib/utils';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';

type BackendError = string | null;

const SEVERITY_TONE: Record<number, string> = {
  0: 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400',
  1: 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400',
  2: 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400',
  3: 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400',
  4: 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-400',
  5: 'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-400',
  6: 'border-border/50 bg-muted/50 text-muted-foreground',
  7: 'border-border/40 bg-transparent text-muted-foreground/70',
};

const SEVERITY_ROW_TONE: Record<number, string> = {
  0: 'text-red-600 dark:text-red-400',
  1: 'text-red-600 dark:text-red-400',
  2: 'text-red-600 dark:text-red-400',
  3: 'text-red-600 dark:text-red-400',
  4: 'text-amber-700 dark:text-amber-400',
  5: 'text-sky-700 dark:text-sky-400',
  6: 'text-foreground/80',
  7: 'text-muted-foreground',
};

function formatEntryTime(entry: SyslogEntry, locale: string): string {
  const value = entry.timestamp ?? entry.receivedAt;
  try {
    return new Date(value).toLocaleTimeString(locale || undefined, {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function severityLabel(t: (key: string) => string, severity: number): string {
  const name = SYSLOG_SEVERITY_FILTERS[severity]?.id ?? 'info';
  return t(`syslog.severity.${name}`);
}

interface SyslogViewerProps {
  /** Optional: the page is not full-bleed inside the vault layout. */
  className?: string;
}

/**
 * Remote system log viewer: this PC runs a syslog receiver (UDP + TCP, RFC 5424
 * and RFC 3164) and the page shows what any device sends to it, with severity /
 * source / text or regular-expression filtering.
 */
export const SyslogViewer = memo(function SyslogViewer({ className }: SyslogViewerProps) {
  const { t, resolvedLocale } = useI18n();
  const { config, status, entries, sources, busy, paused, error } = useSyslogServer();

  const [query, setQuery] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [maxSeverity, setMaxSeverity] = useState<number | null>(null);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);
  const [udpPortDraft, setUdpPortDraft] = useState(String(config.udpPort));
  const [tcpPortDraft, setTcpPortDraft] = useState(String(config.tcpPort));
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setUdpPortDraft(String(config.udpPort));
    setTcpPortDraft(String(config.tcpPort));
  }, [config.tcpPort, config.udpPort]);

  const filter = useMemo(
    () => buildSyslogFilter({ query, useRegex, maxSeverity, sourceId }),
    [query, useRegex, maxSeverity, sourceId],
  );
  const visible = useMemo(() => entries.filter((entry) => filter.matches(entry)), [entries, filter]);

  useEffect(() => {
    if (!follow || paused) return;
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [visible.length, follow, paused]);

  const copy = useCallback(async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied((current) => (current === key ? null : current)), 1500);
    } catch {
      // clipboard unavailable: leave the label unchanged
    }
  }, []);

  const errorMessage: BackendError = useMemo(() => {
    switch (error) {
      case 'invalid-port':
        return t('syslog.error.invalidPort');
      case 'no-transport':
        return t('syslog.error.noTransport');
      case 'invalid-address':
        return t('syslog.error.invalidAddress');
      case 'port-in-use':
        return t('syslog.error.portInUse');
      case 'permission-denied':
        return t('syslog.error.permissionDenied');
      case 'listen-failed':
        return t('syslog.error.listenFailed');
      default:
        return null;
    }
  }, [error, t]);

  const bindOptions = useMemo(() => {
    const addresses = status.localAddresses.length ? status.localAddresses : ['127.0.0.1'];
    const selected = config.bindAddress.trim();
    // A saved address whose interface disappeared must stay selectable so the
    // panel shows what will actually be dialed instead of a blank trigger.
    if (selected && !isWildcardBindAddress(selected) && !addresses.includes(selected)) {
      return [...addresses, selected];
    }
    return addresses;
  }, [config.bindAddress, status.localAddresses]);

  const endpoints = useMemo(() => {
    const wildcard = isWildcardBindAddress(config.bindAddress);
    const addresses = wildcard
      ? (status.lanAddresses.length ? status.lanAddresses : ['127.0.0.1'])
      : [config.bindAddress.trim() || '127.0.0.1'];
    const list: string[] = [];
    for (const address of addresses) {
      if (config.udpEnabled) list.push(formatSyslogEndpoint(address, config.udpPort, 'udp'));
      if (config.tcpEnabled) list.push(formatSyslogEndpoint(address, config.tcpPort, 'tcp'));
    }
    return list;
  }, [config.bindAddress, config.tcpEnabled, config.tcpPort, config.udpEnabled, config.udpPort, status.lanAddresses]);

  const applyPorts = useCallback(() => {
    const udpPort = Number(udpPortDraft);
    const tcpPort = Number(tcpPortDraft);
    void updateSyslogServerConfig({ udpPort, tcpPort });
  }, [tcpPortDraft, udpPortDraft]);

  const copyAllVisible = useCallback(() => {
    const text = visible
      .map((entry) => {
        const time = new Date(entry.timestamp ?? entry.receivedAt).toISOString();
        const source = entry.hostname || entry.source || 'unknown';
        const app = entry.appName ? ` ${entry.appName}` : '';
        return `${time} ${source}${app} [${entry.severityName}] ${entry.message}`;
      })
      .join('\n');
    void copy(text, 'all');
  }, [copy, visible]);

  const toggleSource = useCallback((id: string) => {
    setSourceId((current) => (current === id ? null : id));
  }, []);

    const runState = status.running ? t('syslog.status.running') : t('syslog.status.stopped');
  // rsyslog/syslog-ng target syntax takes host:port, not a scheme URL.
  const hintEndpoint = (endpoints[0] ?? '127.0.0.1:5514').replace(/^[a-z]+:\/\//, '');

  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)} data-section="vault-syslog">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b border-border/40 px-4 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-md bg-muted/60 text-muted-foreground">
            <Rss size={16} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{t('syslog.title')}</div>
            <div className="truncate text-[11px] text-muted-foreground">{t('syslog.subtitle')}</div>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 text-[11px]',
              status.running ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground',
            )}
            data-syslog-state={status.running ? 'running' : 'stopped'}
          >
            <span className={cn('size-1.5 rounded-full', status.running ? 'bg-emerald-500' : 'bg-muted-foreground/50')} />
            {runState}
          </span>
          <Switch
            checked={config.enabled}
            disabled={busy}
            onCheckedChange={(checked) => void setSyslogServerEnabled(checked)}
            aria-label={t('syslog.toggle')}
          />
        </div>
      </header>

      {errorMessage ? (
        <div className="shrink-0 border-b border-destructive/30 bg-destructive/10 px-4 py-1.5 text-xs text-destructive">
          {errorMessage}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[264px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-border/40 p-3">
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              <ServerCog size={12} />
              {t('syslog.listener.title')}
            </div>
            <label className="flex items-center justify-between gap-2 text-xs">
              <span className="shrink-0 text-muted-foreground">{t('syslog.listener.bindAddress')}</span>
              <Select
                value={config.bindAddress || '0.0.0.0'}
                onValueChange={(value) =>
                  void updateSyslogServerConfig({ bindAddress: value === '0.0.0.0' ? '' : value })
                }
              >
                <SelectTrigger className="h-6 w-[148px] text-xs" data-syslog-bind-address>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0.0.0.0">{t('syslog.bind.all')}</SelectItem>
                  {bindOptions.map((address) => (
                    <SelectItem key={address} value={address}>
                      {address === '127.0.0.1' ? t('syslog.bind.loopback') : address}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={config.udpEnabled}
                  onChange={(event) => void updateSyslogServerConfig({ udpEnabled: event.target.checked })}
                  className="size-3 accent-primary"
                />
                UDP
              </span>
              <Input
                value={udpPortDraft}
                onChange={(event) => setUdpPortDraft(event.target.value)}
                onBlur={applyPorts}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') applyPorts();
                }}
                inputMode="numeric"
                className="h-6 w-[74px] text-right text-xs"
                aria-label={t('syslog.listener.udpPort')}
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={config.tcpEnabled}
                  onChange={(event) => void updateSyslogServerConfig({ tcpEnabled: event.target.checked })}
                  className="size-3 accent-primary"
                />
                TCP
              </span>
              <Input
                value={tcpPortDraft}
                onChange={(event) => setTcpPortDraft(event.target.value)}
                onBlur={applyPorts}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') applyPorts();
                }}
                inputMode="numeric"
                className="h-6 w-[74px] text-right text-xs"
                aria-label={t('syslog.listener.tcpPort')}
              />
            </label>
            <p className="text-[10px] leading-relaxed text-muted-foreground">{t('syslog.listener.hint')}</p>
          </section>

          <section className="space-y-1.5">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {t('syslog.endpoints.title')}
            </div>
            {endpoints.length === 0 ? (
              <p className="text-[10px] text-muted-foreground">{t('syslog.endpoints.empty')}</p>
            ) : (
              endpoints.map((endpoint) => (
                <button
                  key={endpoint}
                  type="button"
                  onClick={() => void copy(endpoint, endpoint)}
                  className="flex w-full items-center justify-between gap-2 rounded border border-border/50 bg-muted/20 px-2 py-1 text-left text-[11px] font-mono transition-colors hover:bg-muted/50"
                  aria-label={t('syslog.endpoints.copy')}
                >
                  <span className="truncate">{endpoint}</span>
                  {copied === endpoint
                    ? <span className="shrink-0 text-[10px] text-emerald-600 dark:text-emerald-400">{t('syslog.copied')}</span>
                    : <Copy size={11} className="shrink-0 text-muted-foreground" />}
                </button>
              ))
            )}
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              {t('syslog.endpoints.hint', { endpoint: hintEndpoint })}
            </p>
          </section>

          <section className="min-h-0 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              <span>{t('syslog.sources.title')}</span>
              {sourceId ? (
                <button
                  type="button"
                  className="text-[10px] normal-case text-primary hover:underline"
                  onClick={() => setSourceId(null)}
                >
                  {t('syslog.sources.all')}
                </button>
              ) : null}
            </div>
            {sources.length === 0 ? (
              <p className="text-[10px] text-muted-foreground">{t('syslog.sources.empty')}</p>
            ) : (
              <div className="space-y-0.5">
                {sources.map((source) => (
                  <button
                    key={source.id}
                    type="button"
                    onClick={() => toggleSource(source.id)}
                    data-syslog-source={source.id}
                    className={cn(
                      'flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] transition-colors',
                      sourceId === source.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50',
                    )}
                  >
                    <span className={cn('size-1.5 shrink-0 rounded-full', source.lastSeverity <= 3 ? 'bg-red-500' : source.lastSeverity === 4 ? 'bg-amber-500' : 'bg-emerald-500')} />
                    <span className="min-w-0 flex-1 truncate">{source.label}</span>
                    <span className="shrink-0 tabular-nums text-[10px] opacity-70">{source.count}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </aside>

        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border/40 px-3 py-1.5">
            <div className="relative min-w-0 flex-1">
              <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={useRegex ? t('syslog.filter.regexPlaceholder') : t('syslog.filter.placeholder')}
                className={cn('h-7 pl-7 text-xs', useRegex && 'font-mono')}
                spellCheck={false}
                aria-label={t('syslog.filter.placeholder')}
              />
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setUseRegex((current) => !current)}
                  aria-pressed={useRegex}
                  data-syslog-regex={useRegex ? 'on' : 'off'}
                  className={cn(
                    'h-7 rounded px-2 font-mono text-[11px] transition-colors',
                    useRegex ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-muted/60',
                  )}
                >
                  .*
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('syslog.filter.regexHint')}</TooltipContent>
            </Tooltip>
            <div className="flex items-center gap-0.5 rounded bg-muted/30 p-0.5">
              <button
                type="button"
                onClick={() => setMaxSeverity(null)}
                className={cn(
                  'rounded px-1.5 py-0.5 text-[10px] transition-colors',
                  maxSeverity === null ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t('syslog.filter.allSeverities')}
              </button>
              {[3, 4, 5, 6].map((severity) => (
                <button
                  key={severity}
                  type="button"
                  onClick={() => setMaxSeverity((current) => (current === severity ? null : severity))}
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[10px] transition-colors',
                    maxSeverity === severity ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {severityLabel(t, severity)}
                </button>
              ))}
            </div>
            <div className="ml-auto flex items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn('h-7 w-7', follow && !paused && 'text-primary')}
                    onClick={() => setFollow((current) => !current)}
                    aria-label={t('syslog.action.follow')}
                  >
                    <ArrowDownToLine size={13} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('syslog.action.follow')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => void setSyslogPaused(!paused)}
                    aria-label={paused ? t('syslog.action.resume') : t('syslog.action.pause')}
                  >
                    {paused ? <Play size={13} /> : <Pause size={13} />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{paused ? t('syslog.action.resume') : t('syslog.action.pause')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={copyAllVisible}
                    disabled={visible.length === 0}
                    aria-label={t('syslog.action.copy')}
                  >
                    <Copy size={13} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{copied === 'all' ? t('syslog.copied') : t('syslog.action.copy')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                    onClick={() => void clearSyslogEntries()}
                    disabled={entries.length === 0}
                    aria-label={t('syslog.action.clear')}
                  >
                    <Trash2 size={13} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('syslog.action.clear')}</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 border-b border-border/30 px-3 py-1 text-[10px] text-muted-foreground">
            <span>{t('syslog.meta.entries', { count: visible.length })}</span>
            <span>·</span>
            <span>{t('syslog.meta.received', { count: status.counters.received })}</span>
            {status.counters.dropped > 0 ? (
              <>
                <span>·</span>
                <span className="text-amber-600 dark:text-amber-400">
                  {t('syslog.meta.dropped', { count: status.counters.dropped })}
                </span>
              </>
            ) : null}
            {filter.error ? (
              <span className="ml-auto truncate text-destructive" data-syslog-regex-error>
                {t('syslog.filter.invalidRegex', { message: filter.error })}
              </span>
            ) : null}
            {!filter.error && paused ? (
              <span className="ml-auto text-amber-600 dark:text-amber-400">{t('syslog.paused')}</span>
            ) : null}
          </div>

          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto font-mono text-[11px]">
            {entries.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
                <Rss size={22} className="text-muted-foreground/40" />
                <div className="text-xs font-medium">{t('syslog.empty.title')}</div>
                <p className="max-w-[420px] text-[11px] leading-relaxed text-muted-foreground">
                  {t('syslog.empty.hint', { endpoint: hintEndpoint })}
                </p>
              </div>
            ) : visible.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[11px] text-muted-foreground">
                {t('syslog.empty.filtered')}
              </div>
            ) : (
              visible.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start gap-2 border-b border-border/20 px-3 py-[3px] hover:bg-muted/30 [content-visibility:auto] [contain-intrinsic-block-size:18px]"
                  data-syslog-severity={entry.severityName}
                >
                  <span className="shrink-0 tabular-nums text-muted-foreground/80">
                    {formatEntryTime(entry, resolvedLocale)}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn('shrink-0 rounded px-1 py-0 text-[9px] font-medium uppercase', SEVERITY_TONE[entry.severity] ?? SEVERITY_TONE[6])}
                  >
                    {entry.severityName}
                  </Badge>
                  <span className="w-[150px] shrink-0 truncate text-muted-foreground" title={entry.source}>
                    {[entry.hostname, entry.appName].filter(Boolean).join(' · ') || entry.source}
                  </span>
                  <span className={cn('min-w-0 flex-1 whitespace-pre-wrap break-words', SEVERITY_ROW_TONE[entry.severity] ?? '')}>
                    {entry.message || entry.raw}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
});
