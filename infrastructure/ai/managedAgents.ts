import type { DiscoveredAgent, ExternalAgentConfig } from './types';
import { getCommandBasename, isPathLikeCommand } from './shared/pathLikeCommand';

export { isPathLikeCommand, getCommandBasename };

/**
 * Agent a new chat starts with. This build drives external CLI agents only —
 * the built-in "Catty" agent is no longer offered anywhere in the UI — so the
 * default is an external agent id and callers must resolve it like any other.
 */
export const DEFAULT_EXTERNAL_AGENT_ID = 'dsh';

/**
 * Map a persisted agent selection onto a selectable agent id. An empty value
 * falls back to the default external agent; any explicit id — including the
 * built-in `catty` — is kept as-is (Catty is selectable again).
 */
export function migrateLegacyAgentSelection(agentId: string | null | undefined): string {
  const value = String(agentId ?? '').trim();
  return value || DEFAULT_EXTERNAL_AGENT_ID;
}

export type ManagedAgentKey = 'codex' | 'claude' | 'copilot' | 'agy' | 'cursor' | 'codebuddy' | 'opencode' | 'grok' | 'mimo' | 'dsh' | 'hermes';

/** Every managed agent key, in the order the settings UI renders them. */
export const MANAGED_AGENT_KEYS = [
  'codex',
  'claude',
  'copilot',
  'agy',
  'cursor',
  'codebuddy',
  'opencode',
  'grok',
  'mimo',
  'dsh',
  'hermes',
] as const satisfies readonly ManagedAgentKey[];

const MANAGED_AGENT_META: Record<ManagedAgentKey, { commandNames: string[]; sdkBackend: string }> = {
  codex: { commandNames: ['codex'], sdkBackend: 'codex' },
  claude: { commandNames: ['claude'], sdkBackend: 'claude' },
  copilot: { commandNames: ['copilot'], sdkBackend: 'copilot' },
  agy: { commandNames: ['agy'], sdkBackend: 'agy' },
  cursor: { commandNames: ['cursor'], sdkBackend: 'cursor' },
  opencode: { commandNames: ['opencode'], sdkBackend: 'opencode' },
  grok: { commandNames: ['grok'], sdkBackend: 'grok' },
  codebuddy: { commandNames: ['codebuddy'], sdkBackend: 'codebuddy' },
  mimo: { commandNames: ['mimo'], sdkBackend: 'mimo' },
  dsh: { commandNames: ['dsh'], sdkBackend: 'dsh' },
  hermes: { commandNames: ['hermes'], sdkBackend: 'hermes' },
};

export function isSettingsManagedDiscoveredAgent(
  agent: Pick<DiscoveredAgent, 'command'>,
): agent is Pick<DiscoveredAgent, 'command'> & { command: ManagedAgentKey } {
  return agent.command === 'codex'
    || agent.command === 'claude'
    || agent.command === 'copilot'
    || agent.command === 'agy'
    || agent.command === 'cursor'
    || agent.command === 'codebuddy'
    || agent.command === 'opencode'
    || agent.command === 'grok'
    || agent.command === 'mimo'
    || agent.command === 'dsh'
    || agent.command === 'hermes';
}

export function matchesManagedAgentConfig(
  agent: Pick<ExternalAgentConfig, 'id' | 'command' | 'sdkBackend' | 'acpCommand'>,
  agentKey: ManagedAgentKey,
): boolean {
  const meta = MANAGED_AGENT_META[agentKey];
  const basename = getCommandBasename(agent.command);
  if (agentKey === 'claude') {
    return (
      agent.id === 'discovered_claude' ||
      basename === 'claude' ||
      basename.startsWith('claude.')
    );
  }
  return (
    agent.id === `discovered_${agentKey}` ||
    getExternalAgentSdkBackend(agent) === meta.sdkBackend ||
    meta.commandNames.some((commandName) => basename === commandName || basename.startsWith(`${commandName}.`))
  );
}

export function getExternalAgentSdkBackend(
  agent: Pick<ExternalAgentConfig, 'sdkBackend' | 'acpCommand'> | undefined,
): string | undefined {
  return agent?.sdkBackend || agent?.acpCommand || undefined;
}

export function getManualAgentCommand(
  config: Pick<ExternalAgentConfig, 'command' | 'commandSource'> | null | undefined,
): string | undefined {
  const command = String(config?.command || '').trim();
  return config?.commandSource === 'manual' && command ? command : undefined;
}
