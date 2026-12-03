import React, { createContext, lazy, memo, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../application/i18n/I18nProvider';
import { ChevronLeft, ChevronRight, MessageSquare, X } from 'lucide-react';
import {
  AI_SIDEBAR_HOST_ID,
  AI_SIDEBAR_SCOPE_ID,
  setAiSidebarState,
  useAiSidebarState,
} from '../../application/state/aiSidebarStore';
import {
  rememberAiSidebarTabId,
  resolveAiSidebarContext,
} from '../../application/state/aiSidebarScope';

import { activeTabStore } from '../../application/state/activeTabStore';
import {
  applySessionPresentation,
  usePresentedSession,
} from '../../application/state/sessionPresentationStore';
import { useTerminalLayoutSuppressActive, terminalLayoutSuppressStore } from '../../application/state/terminalLayoutSuppressStore';
import type { TerminalSessionExitEvent } from '../../application/state/resolveTerminalSessionExitIntent';
import { createTerminalSelectionAttachment } from '../../application/state/terminalSelectionAttachment';
import { getTopTabInsertionTarget, isPointInsideRect, WORKSPACE_SESSION_DRAG_TYPE } from '../../application/state/terminalDragData';
import { useAIState } from '../../application/state/useAIState';
import { useAISessionsStore } from '../../application/state/aiSessionsStore';
import { useStoredBoolean } from '../../application/state/useStoredBoolean';
import { useStoredNumber } from '../../application/state/useStoredNumber';
import {
  AI_SIDEBAR_DEFAULT_WIDTH,
  AI_SIDEBAR_MAX_VIEWPORT_RATIO,
  AI_SIDEBAR_MAX_WIDTH,
  AI_SIDEBAR_MIN_WIDTH,
  clampAiSidebarWidth,
} from '../../application/state/aiSidebarWidth';
import { isSavedVaultHost } from '../../domain/ephemeralHosts';
import {
  buildAITerminalSessionInfo,
  type AIPanelContext,
  type AITerminalSessionInfo,
} from '../../domain/buildAITerminalSessionInfo';
export { buildAITerminalSessionInfo };
export type { AIPanelContext, AITerminalSessionInfo };
import { collectSessionIds, SplitDirection } from '../../domain/workspace';
import { resolveSessionTabTitle } from '../../domain/sessionTabTitle';
import { terminalPaneSessionsEqual } from '../../domain/terminalPaneSessionsEqual';
import {
  resolveTerminalHibernateEnabled,
  resolveTerminalHibernateEnabledForProtocol,
} from '../../domain/terminalHibernate';
import {
  hasCompanionRdp,
  hasCompanionVnc,
  isRemoteDesktopProtocol,
  type RemoteDesktopProtocol,
} from '../../domain/remoteDesktop';
import {
  createRemoteDesktopUploadedFile,
  subscribeAddRemoteScreenToAI,
  type RemoteDesktopScreenshotDraftPayload,
} from '../ai/remoteDesktopAiDraft';
import { canOpenCompanionRemoteDesktopSftp } from '../remoteDesktop/remoteDesktopHelpers';
import { RdpProtocolIcon, VncProtocolIcon } from '../icons/RemoteDesktopIcons';
import { KeyBinding, TerminalSettings } from '../../domain/models';
import type { TerminalCwdChangeMeta } from '../terminal/sftpCwd';
import { STORAGE_KEY_AI_SHOW_TERMINAL_SELECTION_ACTION, STORAGE_KEY_AI_SIDEBAR_WIDTH } from '../../infrastructure/config/storageKeys';
import { cn } from '../../lib/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { LazyLoadBoundary } from '../ui/lazy-load-boundary';
import type { DropEntry } from '../../lib/sftpFileUtils';
import type { GroupConfig, Host, Identity, KnownHost, ProxyProfile, SSHKey, Snippet, TerminalSession, VaultNote, Workspace } from '../../types';
import type { ExecutorContext } from '../../infrastructure/ai/cattyAgent/executor';
import type { AISession } from '../../infrastructure/ai/types';
import Terminal from '../Terminal';
import { removePaneVisible, setPaneVisible } from '../terminal/paneVisibilityStore';
import type { TerminalBroadcastInputOptions } from '../terminal/terminalHelpers';
import type { TerminalContextReader } from '../../domain/terminalContextRead';
import {
  getTerminalPaneRenderSnapshot,
  parseTerminalPaneRenderSnapshot,
  resolveTerminalPaneInputProps,
  resolveInactiveTerminalPaneStyle,
  shouldUseTerminalPaneSplitLayout,
  type TerminalPaneHiddenSize,
} from '../terminalPaneVisibility';
import type { ResolvedAppearance, TerminalAppearanceHostScope } from '../../domain/terminalAppearanceRuntime';
import type { TerminalSidePanelAutoOpenTab } from '../../domain/terminalSidePanelAutoOpen';
import type { SidePanelTool } from '../../domain/sidePanelLayout';
import {
  getWorkspacePaneOuterEdges,
  PANE_MAGNIFICATION_DURATION_MS,
  resolveNextMagnifiedSurfaceBounds,
  resolvePaneMagnificationLayoutGeometry,
  resolvePaneMagnificationStyle,
  shouldAnimatePaneMagnificationTransition,
  type MagnifiedSurfaceBounds,
  type PaneMagnificationController,
  type PaneMagnificationTarget,
} from '../../domain/paneMagnification';

export type SidePanelTab = SidePanelTool;

const LazyAIChatSidePanel = lazy(() =>
  import('../AIChatSidePanel').then((module) => ({ default: module.AIChatSidePanel })),
);
const LazyRemoteDesktopPane = lazy(() =>
  import('../remoteDesktop/RemoteDesktopPane').then((module) => ({ default: module.RemoteDesktopPane })),
);

// AIChatSidePanel (along with vendor-ai, globalAgentRuntime, and capability
// tool specs) is loaded on demand via LazyAIChatSidePanel when the user opens
// the AI side panel, avoiding ~15-20 MiB of V8 heap on terminal-only sessions.

const AIChatSidePanelFallback = memo(function AIChatSidePanelFallback() {
  return (
    <div className="netcatty-lazy-fade-in h-full min-h-0 bg-background" aria-hidden="true" />
  );
});

export type WorkspaceRect = { x: number; y: number; w: number; h: number };

export type SplitHint = {
  direction: 'horizontal' | 'vertical';
  /**
   * 'center' = swap the dragged pane with the target pane; the other values
   * split at that edge of the target. Only panes that already live in the
   * workspace produce a center hint (orphan tabs keep the edge behaviour).
   */
  position: 'left' | 'right' | 'top' | 'bottom' | 'center';
  targetSessionId?: string;
  rect?: { x: number; y: number; w: number; h: number };
} | null;

export type ResizerHandle = {
  id: string;
  splitId: string;
  index: number;
  direction: 'vertical' | 'horizontal';
  rect: { x: number; y: number; w: number; h: number };
  splitArea: { w: number; h: number };
};

export type PendingSftpUpload = {
  requestId: string;
  hostId: string;
  /** Full connection identity (id:hostname:port:protocol) for session-override awareness */
  connectionKey: string;
  /** Terminal session where the drop originated, including Mosh and ET. */
  originSessionId?: string;
  /** Terminal session whose active route must own the accepting SFTP connection. */
  sourceSessionId?: string;
  targetPath?: string;
  entries: DropEntry[];
};

export type SnippetExecutor = (
  command: string,
  noAutoRun?: boolean,
  options?: {
    broadcast?: boolean;
    multiLineRunMode?: Snippet["multiLineRunMode"];
    preferBracketedPaste?: boolean;
    /** When false, do not steal keyboard focus (multi-tab fan-out). Default true. */
    focus?: boolean;
    /**
     * Force sensitive classification on the target's own write (bypassed
     * password fan-out, #3488): the peer has not necessarily classified its
     * own prompt as sensitive, so it must keep input interceptors skipped.
     */
    sensitive?: boolean;
  },
  /**
   * Returns true when the command was written to the session. False means the
   * executor could not write and the caller may fall back to a direct backend
   * write. May be async when the pane needs to wake from hibernation first.
   */
) => boolean | Promise<boolean>;

export type PendingTerminalSelectionForAI = {
  requestId: string;
  tabId: string;
  text: string;
};

type RemoteDesktopAskAiHandler = (
  sessionId: string,
  payload: RemoteDesktopScreenshotDraftPayload | null,
) => void;

const EMPTY_SIDE_PANEL_OPEN_TABS: ReadonlyMap<string, SidePanelTab> = new Map();
let remoteDesktopSidePanelOpenTabs: ReadonlyMap<string, SidePanelTab> = EMPTY_SIDE_PANEL_OPEN_TABS;
let remoteDesktopAskAiHandler: RemoteDesktopAskAiHandler | null = null;
const remoteDesktopLayerBridgeListeners = new Set<() => void>();
const pendingRemoteScreenDraftQueue: RemoteDesktopScreenshotDraftPayload[] = [];

export function publishRemoteDesktopLayerBridge(state: {
  sidePanelOpenTabs: ReadonlyMap<string, SidePanelTab>;
  onAddRemoteScreenToAI: RemoteDesktopAskAiHandler | null;
}): void {
  const tabsChanged = remoteDesktopSidePanelOpenTabs !== state.sidePanelOpenTabs;
  const handlerChanged = remoteDesktopAskAiHandler !== state.onAddRemoteScreenToAI;
  if (!tabsChanged && !handlerChanged) return;
  remoteDesktopSidePanelOpenTabs = state.sidePanelOpenTabs;
  remoteDesktopAskAiHandler = state.onAddRemoteScreenToAI;
  for (const listener of remoteDesktopLayerBridgeListeners) {
    listener();
  }
}

export function enqueuePendingRemoteScreenForAI(
  payload: RemoteDesktopScreenshotDraftPayload,
): void {
  pendingRemoteScreenDraftQueue.push(payload);
  if (pendingRemoteScreenDraftQueue.length > 8) {
    pendingRemoteScreenDraftQueue.shift();
  }
}

function subscribeRemoteDesktopLayerBridge(listener: () => void): () => void {
  remoteDesktopLayerBridgeListeners.add(listener);
  return () => {
    remoteDesktopLayerBridgeListeners.delete(listener);
  };
}

function getRemoteDesktopSftpOpenForTab(tabId: string): boolean {
  return remoteDesktopSidePanelOpenTabs.get(tabId) === 'sftp';
}

function getHasRemoteDesktopAskAiHandler(): boolean {
  return remoteDesktopAskAiHandler !== null;
}

function invokeRemoteDesktopAskAi(
  sessionId: string,
  payload: RemoteDesktopScreenshotDraftPayload | null,
): void {
  remoteDesktopAskAiHandler?.(sessionId, payload);
}

export {
  adjustLightnessToken,
  adjustSaturationToken,
  hexToHslToken,
} from '../../domain/colorContrast';

export const clearTerminalPreviewVars = (sessionId: string | null) => {
  if (!sessionId || typeof document === 'undefined') return;
  const pane = document.querySelector<HTMLElement>(`[data-session-id="${sessionId}"]`);
  if (!pane) return;
  pane.style.removeProperty('--terminal-preview-bg');
  pane.style.removeProperty('--terminal-preview-fg');
  pane.style.removeProperty('--terminal-preview-border');
  pane.style.removeProperty('--terminal-preview-toolbar-btn');
  pane.style.removeProperty('--terminal-preview-toolbar-btn-hover');
  pane.style.removeProperty('--terminal-preview-toolbar-btn-active');
};

export const setStylePropertyIfChanged = (element: HTMLElement, property: string, value: string) => {
  if (element.style.getPropertyValue(property) === value) return;
  element.style.setProperty(property, value);
};

const removeStylePropertyIfSet = (element: HTMLElement, property: string) => {
  if (!element.style.getPropertyValue(property)) return;
  element.style.removeProperty(property);
};

const HOST_TREE_PREVIEW_PROPERTIES = [
  '--terminal-host-tree-bg',
  '--terminal-host-tree-fg',
  '--terminal-host-tree-muted',
  '--terminal-host-tree-separator',
  '--terminal-host-tree-hover-bg',
  '--terminal-host-tree-active-bg',
  '--terminal-host-tree-drop-bg',
  '--terminal-host-tree-folder-fg',
] as const;

const getHostTreePreviewRoots = (): HTMLElement[] => {
  if (typeof document === 'undefined') return [];
  return Array.from(document.querySelectorAll<HTMLElement>(
    '[data-section="app-host-tree-layer"], [data-section="terminal-host-tree-sidebar"]',
  ));
};

export const clearHostTreePreviewVars = () => {
  const roots = getHostTreePreviewRoots();
  for (const root of roots) {
    for (const property of HOST_TREE_PREVIEW_PROPERTIES) {
      removeStylePropertyIfSet(root, property);
    }
  }
};

export const clearTopTabsPreviewVars = () => {
  if (typeof document === 'undefined') return;
  const tabsRoot = document.querySelector<HTMLElement>('[data-top-tabs-root]');
  if (!tabsRoot) return;
  removeStylePropertyIfSet(tabsRoot, '--top-tabs-bg');
  removeStylePropertyIfSet(tabsRoot, '--top-tabs-fg');
  removeStylePropertyIfSet(tabsRoot, '--top-tabs-muted');
  removeStylePropertyIfSet(tabsRoot, '--top-tabs-active-bg');
  removeStylePropertyIfSet(tabsRoot, '--top-tabs-accent');
  removeStylePropertyIfSet(tabsRoot, '--background');
  removeStylePropertyIfSet(tabsRoot, '--foreground');
  removeStylePropertyIfSet(tabsRoot, '--accent');
  removeStylePropertyIfSet(tabsRoot, '--accent-foreground');
  removeStylePropertyIfSet(tabsRoot, '--primary');
  removeStylePropertyIfSet(tabsRoot, '--primary-foreground');
  removeStylePropertyIfSet(tabsRoot, '--secondary');
  removeStylePropertyIfSet(tabsRoot, '--border');
  removeStylePropertyIfSet(tabsRoot, '--muted-foreground');
};

export const filterTabsMap = <T,>(source: Map<string, T>, validIds: Set<string>): Map<string, T> => {
  let changed = false;
  const next = new Map<string, T>();
  for (const [id, value] of source) {
    if (validIds.has(id)) {
      next.set(id, value);
    } else {
      changed = true;
    }
  }
  return changed ? next : source;
};

export { ChunkedEscapeFilter, hasNotifiableTerminalOutput } from './activityEscapeFilter';

/**
 * Providers, permissions, agent config and the session mutators — everything
 * except `sessions` / `activeSessionIdMap` / `draftsByScope` /
 * `panelViewByScope`, which `useAIState` deliberately keeps out of its return
 * and publishes to `aiSessionsStore` instead. Because the hot slices are absent,
 * a landing token cannot change this Context's identity, so provider and
 * permission consumers stay put while a turn streams.
 */
export type AIConfigValue = ReturnType<typeof useAIState>;

const AIConfigContext = createContext<AIConfigValue | null>(null);

interface AIChatPanelsHostProps {
  mountedTabIds: string[];
  activeTabId: string | null;
  activeSidePanelTab: SidePanelTab | null;
  /** All live terminal+workspace target ids (for /chats dangling detection). */
  liveScopeTargetIds: Set<string>;
  contextsByTabId: Map<string, AIPanelContext>;
  /**
   * Per-session AI info for EVERY live terminal (full terminal session store,
   * all tabs) — the global session manager's rebind targets and dangling
   * detection must include terminals whose tab has no mounted AI context.
   */
  appTerminalSessions?: AITerminalSessionInfo[];
  resolveExecutorContext: (scope: {
    type: 'terminal' | 'workspace';
    targetId?: string;
    label?: string;
  }) => ExecutorContext;
  pendingTerminalSelection?: PendingTerminalSelectionForAI | null;
  onPendingTerminalSelectionConsumed?: (requestId: string) => void;
  notes: VaultNote[];
  hosts: Host[];
  snippets: Snippet[];
  onOpenVaultNoteFromChat?: (noteId: string) => void;
  onOpenVaultHostFromChat?: (hostId: string) => void;
  onOpenVaultSectionFromChat?: (section: 'notes' | 'hosts' | 'snippets') => void;
  onOpenVaultSnippetFromChat?: (snippetId: string) => void;
  /** Issue #4098 phase 2: pin the AI chat a workspace scope is anchored to. */
  onSetWorkspaceAnchorChat?: (workspaceId: string, chatId: string | null) => void;
  /** Focus an already-open terminal or workspace hosting an active AI chat. */
  onFocusAIScopeTarget?: (target: { type: 'terminal' | 'workspace'; targetId: string }) => boolean;
  /** Live workspaces, threaded to AI chats for `/chats` scope titles. */
  workspaces?: Workspace[] | null;
}

const EMPTY_WORKSPACES: Workspace[] = [];

interface AIStateMaintenanceHostProps {
  validAIScopeTargetIds: Set<string>;
  workspaces?: Workspace[] | null;
}

const AIStateProviderInner: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const aiConfig = useAIState();
  return (
    <AIConfigContext.Provider value={aiConfig}>
      {children}
    </AIConfigContext.Provider>
  );
};

export const AIStateProvider = memo(AIStateProviderInner);
AIStateProvider.displayName = 'AIStateProvider';

const AIStateMaintenanceHostInner: React.FC<AIStateMaintenanceHostProps> = ({
  validAIScopeTargetIds,
  workspaces: workspacesProp,
}) => {
  const aiConfig = useContext(AIConfigContext);

  if (!aiConfig) {
    throw new Error('AIStateMaintenanceHost must be rendered inside AIStateProvider');
  }

  // Guard missing prop so a wiring gap cannot crash the terminal shell.
  const workspaces = workspacesProp ?? EMPTY_WORKSPACES;

  const {
    cleanupOrphanedSessions,
    seedWorkspaceActiveSessionFromMembers,
    handoffDissolvedWorkspaceScope,
    retargetWorkspaceActiveChatForMemberLoss,
  } = aiConfig;
  const previousWorkspacesRef = useRef(workspaces);
  const previousSessionWorkspaceRef = useRef(
    new Map(workspaces.flatMap((workspace) => (
      collectSessionIds(workspace.root).map((sessionId) => [sessionId, workspace.id] as const)
    ))),
  );

  useEffect(() => {
    const previousWorkspaces = previousWorkspacesRef.current;
    const previousIds = new Set(previousWorkspaces.map((workspace) => workspace.id));
    const nextIds = new Set(workspaces.map((workspace) => workspace.id));
    const previousSessionWorkspace = previousSessionWorkspaceRef.current;

    for (const workspace of workspaces) {
      if (previousIds.has(workspace.id)) continue;
      const memberTerminalIds = collectSessionIds(workspace.root);
      seedWorkspaceActiveSessionFromMembers({
        workspaceId: workspace.id,
        memberTerminalIds,
        preferredTerminalId: workspace.focusedSessionId,
      });
    }

    for (const workspace of workspaces) {
      for (const sessionId of collectSessionIds(workspace.root)) {
        const previousWorkspaceId = previousSessionWorkspace.get(sessionId);
        if (previousWorkspaceId === workspace.id) continue;
        // Member newly joined this workspace — seed only fills an empty map.
        // Prefer the workspace focused pane so we don't pin the joiner's chat
        // ahead of the pane the user is already looking at.
        seedWorkspaceActiveSessionFromMembers({
          workspaceId: workspace.id,
          memberTerminalIds: collectSessionIds(workspace.root),
          preferredTerminalId: workspace.focusedSessionId,
        });
        break;
      }
    }

    for (const workspace of workspaces) {
      if (!previousIds.has(workspace.id)) continue;
      const previousWorkspace = previousWorkspaces.find((entry) => entry.id === workspace.id);
      if (!previousWorkspace) continue;
      const previousMemberIds = collectSessionIds(previousWorkspace.root);
      const currentMemberIds = collectSessionIds(workspace.root);
      if (previousMemberIds.every((sessionId) => currentMemberIds.includes(sessionId))) continue;
      retargetWorkspaceActiveChatForMemberLoss({
        workspaceId: workspace.id,
        previousMemberTerminalIds: previousMemberIds,
        currentMemberTerminalIds: currentMemberIds,
        preferredTerminalId: workspace.focusedSessionId,
        activeTargetIds: validAIScopeTargetIds,
      });
    }

    for (const workspace of previousWorkspaces) {
      if (nextIds.has(workspace.id)) continue;
      const memberTerminalIds = collectSessionIds(workspace.root);
      handoffDissolvedWorkspaceScope({
        workspaceId: workspace.id,
        terminalIds: memberTerminalIds.filter((sessionId) => validAIScopeTargetIds.has(sessionId)),
        preferredTerminalId: workspace.focusedSessionId,
      });
    }

    previousWorkspacesRef.current = workspaces;
    previousSessionWorkspaceRef.current = new Map(workspaces.flatMap((workspace) => (
      collectSessionIds(workspace.root).map((sessionId) => [sessionId, workspace.id] as const)
    )));
    cleanupOrphanedSessions(validAIScopeTargetIds);
  }, [
    cleanupOrphanedSessions,
    handoffDissolvedWorkspaceScope,
    retargetWorkspaceActiveChatForMemberLoss,
    seedWorkspaceActiveSessionFromMembers,
    validAIScopeTargetIds,
    workspaces,
  ]);

  return null;
};

export const AIStateMaintenanceHost = memo(AIStateMaintenanceHostInner);
AIStateMaintenanceHost.displayName = 'AIStateMaintenanceHost';

interface AISidePanelStateRootProps {
  validAIScopeTargetIds: Set<string>;
  workspaces?: Workspace[] | null;
  children: React.ReactNode;
}

const AISidePanelStateRootInner: React.FC<AISidePanelStateRootProps> = ({
  validAIScopeTargetIds,
  workspaces,
  children,
}) => (
  <AIStateProvider>
    <AIStateMaintenanceHost
      validAIScopeTargetIds={validAIScopeTargetIds}
      workspaces={workspaces}
    />
    {children}
  </AIStateProvider>
);

export const AISidePanelStateRoot = memo(AISidePanelStateRootInner);
AISidePanelStateRoot.displayName = 'AISidePanelStateRoot';

function aiChatPanelsHostAreEqual(
  prev: AIChatPanelsHostProps,
  next: AIChatPanelsHostProps,
): boolean {
  if (prev.mountedTabIds !== next.mountedTabIds) return false;
  if (prev.liveScopeTargetIds !== next.liveScopeTargetIds) return false;
  if (prev.contextsByTabId !== next.contextsByTabId) return false;
  if (prev.appTerminalSessions !== next.appTerminalSessions) return false;
  if (prev.activeSidePanelTab !== next.activeSidePanelTab) return false;
  if (prev.pendingTerminalSelection !== next.pendingTerminalSelection) return false;
  if (prev.onPendingTerminalSelectionConsumed !== next.onPendingTerminalSelectionConsumed) return false;
  if (prev.resolveExecutorContext !== next.resolveExecutorContext) return false;
  if (prev.notes !== next.notes) return false;
  if (prev.hosts !== next.hosts) return false;
  if (prev.snippets !== next.snippets) return false;
  if (prev.onOpenVaultNoteFromChat !== next.onOpenVaultNoteFromChat) return false;
  if (prev.onOpenVaultHostFromChat !== next.onOpenVaultHostFromChat) return false;
  if (prev.onOpenVaultSectionFromChat !== next.onOpenVaultSectionFromChat) return false;
  if (prev.onOpenVaultSnippetFromChat !== next.onOpenVaultSnippetFromChat) return false;
  if (prev.onSetWorkspaceAnchorChat !== next.onSetWorkspaceAnchorChat) return false;
  if (prev.onFocusAIScopeTarget !== next.onFocusAIScopeTarget) return false;
  if (prev.workspaces !== next.workspaces) return false;
  if (prev.activeTabId === next.activeTabId) return true;

  for (let i = 0; i < prev.mountedTabIds.length; i += 1) {
    const tabId = prev.mountedTabIds[i];
    const prevAiVisible = prev.activeTabId === tabId && prev.activeSidePanelTab === 'ai';
    const nextAiVisible = next.activeTabId === tabId && next.activeSidePanelTab === 'ai';
    if (prevAiVisible !== nextAiVisible) return false;
  }
  return true;
}

const consumedTerminalSelectionRequestIds = new Set<string>();
const CONSUMED_TERMINAL_SELECTION_REQUEST_ID_LIMIT = 64;

function markTerminalSelectionRequestConsumed(requestId: string): void {
  consumedTerminalSelectionRequestIds.add(requestId);
  if (consumedTerminalSelectionRequestIds.size <= CONSUMED_TERMINAL_SELECTION_REQUEST_ID_LIMIT) {
    return;
  }
  const oldest = consumedTerminalSelectionRequestIds.values().next().value;
  if (oldest !== undefined) consumedTerminalSelectionRequestIds.delete(oldest);
}

const AIChatPanelsHostInner: React.FC<AIChatPanelsHostProps> = ({
  mountedTabIds,
  activeTabId,
  activeSidePanelTab,
  liveScopeTargetIds,
  contextsByTabId,
  appTerminalSessions,
  resolveExecutorContext,
  pendingTerminalSelection,
  onPendingTerminalSelectionConsumed,
  notes,
  hosts,
  snippets,
  onOpenVaultNoteFromChat,
  onOpenVaultHostFromChat,
  onOpenVaultSectionFromChat,
  onOpenVaultSnippetFromChat,
  onSetWorkspaceAnchorChat,
  onFocusAIScopeTarget,
  workspaces,
}) => {
  const aiConfig = useContext(AIConfigContext);

  if (!aiConfig) {
    throw new Error('AIChatPanelsHost must be rendered inside AIStateProvider');
  }
  // Panel state lives in the instance component; the host only needs the pieces
  // it uses itself (pending terminal selections + the sidebar guard).
  const { activeSessionIdMap, panelViewByScope } = useAISessionsStore();
  const sidebarOpen = useAiSidebarState().open;
  const {
    defaultAgentId,
    showDraftView,
    updateDraft,
  } = aiConfig;
  const previousAiPanelWorkspacesRef = useRef<Array<{ id: string; title: string; anchorChatId?: string; hostIds?: string[] }> | null>(null);
  const aiPanelWorkspaces = useMemo(() => {
    const hostIdBySessionId = new Map<string, string>();
    for (const info of appTerminalSessions ?? []) {
      if (info.sessionId && info.hostId) {
        hostIdBySessionId.set(info.sessionId, info.hostId);
      }
    }
    const next = (workspaces ?? []).map((workspace) => {
      const hostIds = Array.from(
        new Set(
          collectSessionIds(workspace.root)
            .map((sessionId) => hostIdBySessionId.get(sessionId))
            .filter((hostId): hostId is string => !!hostId),
        ),
      );
      return hostIds.length > 0
        ? { id: workspace.id, title: workspace.title, anchorChatId: workspace.anchorChatId, hostIds }
        : { id: workspace.id, title: workspace.title, anchorChatId: workspace.anchorChatId };
    });
    const prev = previousAiPanelWorkspacesRef.current;
    if (
      prev
      && prev.length === next.length
      && prev.every((entry, idx) => {
        const candidate = next[idx];
        if (
          entry.id !== candidate.id
          || entry.title !== candidate.title
          || entry.anchorChatId !== candidate.anchorChatId
        ) {
          return false;
        }
        const a = entry.hostIds ?? [];
        const b = candidate.hostIds ?? [];
        return a.length === b.length && a.every((id, i) => id === b[i]);
      })
    ) {
      return prev;
    }
    previousAiPanelWorkspacesRef.current = next;
    return next;
  }, [workspaces, appTerminalSessions]);

  useEffect(() => {
    if (!pendingTerminalSelection) return;
    if (consumedTerminalSelectionRequestIds.has(pendingTerminalSelection.requestId)) {
      return;
    }

    const context = contextsByTabId.get(pendingTerminalSelection.tabId);
    if (!context) return;

    const attachment = createTerminalSelectionAttachment(pendingTerminalSelection.text);
    markTerminalSelectionRequestConsumed(pendingTerminalSelection.requestId);
    onPendingTerminalSelectionConsumed?.(pendingTerminalSelection.requestId);
    if (!attachment) return;

    const scopeKey = `${context.scopeType}:${context.scopeTargetId ?? ''}`;
    const isSessionView =
      panelViewByScope[scopeKey]?.mode === 'session'
      || activeSessionIdMap[scopeKey] != null;
    if (!isSessionView) {
      showDraftView(scopeKey);
    }
    updateDraft(scopeKey, defaultAgentId, (draft) => ({
      ...draft,
      attachments: [...draft.attachments, attachment],
    }));
  }, [
    activeSessionIdMap,
    contextsByTabId,
    defaultAgentId,
    onPendingTerminalSelectionConsumed,
    panelViewByScope,
    pendingTerminalSelection,
    showDraftView,
    updateDraft,
  ]);

  // P2-AI: Attach full-screen or region-snip remote desktop screenshots to the tab's AI draft.
  useEffect(() => {
    const attachRemoteScreen = (payload: RemoteDesktopScreenshotDraftPayload): boolean => {
      const targetTabId = payload.workspaceId || payload.sessionId;
      const context = contextsByTabId.get(targetTabId) ?? contextsByTabId.get(payload.sessionId);
      if (!context) return false;
      const scopeKey = `${context.scopeType}:${context.scopeTargetId ?? ''}`;
      const isSessionView =
        panelViewByScope[scopeKey]?.mode === 'session'
        || activeSessionIdMap[scopeKey] != null;
      if (!isSessionView) {
        showDraftView(scopeKey);
      }
      const uploaded = createRemoteDesktopUploadedFile(payload);
      updateDraft(scopeKey, defaultAgentId, (draft) => ({
        ...draft,
        attachments: [...draft.attachments, uploaded],
      }));
      return true;
    };

    // Drain any screenshot queued right before the AI panel mounted on a fresh remote desktop tab.
    if (pendingRemoteScreenDraftQueue.length > 0) {
      const remaining: RemoteDesktopScreenshotDraftPayload[] = [];
      for (const queued of pendingRemoteScreenDraftQueue) {
        if (!attachRemoteScreen(queued)) {
          remaining.push(queued);
        }
      }
      pendingRemoteScreenDraftQueue.length = 0;
      pendingRemoteScreenDraftQueue.push(...remaining);
    }

    return subscribeAddRemoteScreenToAI((payload) => {
      if (attachRemoteScreen(payload)) {
        const idx = pendingRemoteScreenDraftQueue.indexOf(payload);
        if (idx >= 0) pendingRemoteScreenDraftQueue.splice(idx, 1);
      }
    });
  }, [
    activeSessionIdMap,
    contextsByTabId,
    defaultAgentId,
    panelViewByScope,
    showDraftView,
    updateDraft,
  ]);

  return (
    <>
      {mountedTabIds.map((tabId) => {
        const context = contextsByTabId.get(tabId);
        if (!context) return null;

        // The global sidebar owns the AI panel while it is open, so the per-tab
        // instance stands down instead of rendering a second copy. A pending
        // terminal selection is the exception: its picker lives in this instance.
        const isVisible = activeTabId === tabId
          && activeSidePanelTab === 'ai'
          && (!sidebarOpen || Boolean(pendingTerminalSelection));

        return (
          <div
            key={tabId}
            className={cn("absolute inset-0 z-10", !isVisible && "hidden")}
          >
            <AIChatPanelInstance
              context={context}
              panelKey={tabId}
              isVisible={isVisible}
              resolveExecutorContext={resolveExecutorContext}
              notes={notes}
              hosts={hosts}
              snippets={snippets}
              workspaces={aiPanelWorkspaces}
              onSetWorkspaceAnchorChat={onSetWorkspaceAnchorChat}
              liveScopeTargetIds={liveScopeTargetIds}
              onOpenVaultNote={onOpenVaultNoteFromChat}
              onOpenVaultHost={onOpenVaultHostFromChat}
              onOpenVaultSection={onOpenVaultSectionFromChat}
              onOpenVaultSnippet={onOpenVaultSnippetFromChat}
              onFocusAIScopeTarget={onFocusAIScopeTarget}
              appTerminalSessions={appTerminalSessions}
            />
          </div>
        );
      })}
    </>
  );
};

export const AIChatPanelsHost = memo(AIChatPanelsHostInner, aiChatPanelsHostAreEqual);


/**
 * One AI chat panel instance. Rendered per mount site (per terminal tab, or once
 * for the global sidebar) — the prop list is shared so both stay in sync.
 */
/**
 * Global AI sidebar props. Deliberately smaller than AIChatPanelsHostProps: the
 * sidebar is mounted by the app-wide tab bridge, which has the AI contexts but
 * not every terminal-layer callback.
 */
/** Vault catalogs are optional for the global sidebar (artifact nav only). */
const EMPTY_VAULT_CATALOG: never[] = [];

interface AiGlobalSidebarProps {
  activeTabId?: string | null;
  contextsByTabId: Map<string, AIPanelContext>;
  resolveExecutorContext: AIChatPanelsHostProps['resolveExecutorContext'];
  pendingTerminalSelection?: AIChatPanelsHostProps['pendingTerminalSelection'];
  notes?: AIChatPanelsHostProps['notes'];
  hosts?: AIChatPanelsHostProps['hosts'];
  snippets?: AIChatPanelsHostProps['snippets'];
  onOpenVaultNote?: AIChatPanelsHostProps['onOpenVaultNoteFromChat'];
  onOpenVaultHost?: AIChatPanelsHostProps['onOpenVaultHostFromChat'];
  onOpenVaultSection?: AIChatPanelsHostProps['onOpenVaultSectionFromChat'];
  onOpenVaultSnippet?: AIChatPanelsHostProps['onOpenVaultSnippetFromChat'];
}

const AIChatPanelInstance: React.FC<{
  context: AIPanelContext;
  panelKey: string;
  isVisible: boolean;
  resolveExecutorContext: AIChatPanelsHostProps['resolveExecutorContext'];
  notes: AIChatPanelsHostProps['notes'];
  hosts: AIChatPanelsHostProps['hosts'];
  snippets: AIChatPanelsHostProps['snippets'];
  workspaces?: Array<{ id: string; title: string; anchorChatId?: string | null }>;
  onSetWorkspaceAnchorChat?: AIChatPanelsHostProps['onSetWorkspaceAnchorChat'];
  liveScopeTargetIds?: AIChatPanelsHostProps['liveScopeTargetIds'];
  onOpenVaultNote?: AIChatPanelsHostProps['onOpenVaultNoteFromChat'];
  onOpenVaultHost?: AIChatPanelsHostProps['onOpenVaultHostFromChat'];
  onOpenVaultSection?: AIChatPanelsHostProps['onOpenVaultSectionFromChat'];
  onOpenVaultSnippet?: AIChatPanelsHostProps['onOpenVaultSnippetFromChat'];
  onFocusAIScopeTarget?: (target: { type: 'terminal' | 'workspace'; targetId: string }) => boolean;
  appTerminalSessions?: Array<{ sessionId?: string; hostId?: string }>;
}> = ({
  context,
  panelKey,
  isVisible,
  resolveExecutorContext,
  notes,
  hosts,
  snippets,
  workspaces,
  onSetWorkspaceAnchorChat,
  liveScopeTargetIds,
  onOpenVaultNote,
  onOpenVaultHost,
  onOpenVaultSection,
  onOpenVaultSnippet,
  onFocusAIScopeTarget,
  appTerminalSessions,
}) => {
  const aiConfig = useContext(AIConfigContext);
  if (!aiConfig) {
    throw new Error('AIChatPanelInstance must be rendered inside AIStateProvider');
  }
  const {
    sessions,
    activeSessionIdMap,
    draftsByScope,
    panelViewByScope,
  } = useAISessionsStore();

  // Rebind resolves the destination workspace title from live state so the
  // chat's name snapshot always reflects its actual binding.
  const rebindSessionScopeWithSnapshot = useCallback((
    sessionId: string,
    scope: { type: 'terminal' | 'workspace'; targetId: string; hostIds?: string[] },
  ) => aiConfig.rebindSessionScope(
    sessionId,
    scope,
    scope.type === 'workspace'
      ? (workspaces ?? []).find((workspace) => workspace.id === scope.targetId)?.title
      : undefined,
  ), [aiConfig, workspaces]);

  return (
    <LazyLoadBoundary name="AI side panel" resetKey={panelKey}>
      <Suspense fallback={<AIChatSidePanelFallback />}>
            <LazyLoadBoundary name="AI side panel" resetKey={panelKey}>
              <Suspense fallback={<AIChatSidePanelFallback />}>
                <LazyAIChatSidePanel
                    // Full list keeps fuzzy history ranking; panel areEqual only
                    // compares exact-scope session object refs for stream isolation.
                    sessions={sessions as AISession[]}
                    activeSessionIdMap={activeSessionIdMap as Record<string, string | null>}
                    draftsByScope={draftsByScope}
                    panelViewByScope={panelViewByScope}
                    setActiveSessionId={aiConfig.setActiveSessionId}
                    ensureDraftForScope={aiConfig.ensureDraftForScope}
                    updateDraft={aiConfig.updateDraft}
                    showDraftView={aiConfig.showDraftView}
                    showSessionView={aiConfig.showSessionView}
                    clearDraftForScope={aiConfig.clearDraftForScope}
                    addDraftFiles={aiConfig.addDraftFiles}
                    removeDraftFile={aiConfig.removeDraftFile}
                    createSession={aiConfig.createSession}
                    undoLastTurnInSession={aiConfig.undoLastTurnInSession}
                    deleteSession={aiConfig.deleteSession}
                    updateSessionTitle={aiConfig.updateSessionTitle}
                    autoTitleSession={aiConfig.autoTitleSession}
                    regenerateSessionTitle={aiConfig.regenerateSessionTitle}
                    rebindSessionScope={rebindSessionScopeWithSnapshot}
                    exportSessionsBackup={aiConfig.exportSessionsBackup}
                    importSessionsBackup={aiConfig.importSessionsBackup}
                    updateSessionExternalSessionId={aiConfig.updateSessionExternalSessionId}
                    addMessageToSession={aiConfig.addMessageToSession}
                    updateLastMessage={aiConfig.updateLastMessage}
                    updateMessageById={aiConfig.updateMessageById}
                    persistContextCompaction={aiConfig.persistContextCompaction}
                    forkSessionFromMessage={aiConfig.forkSessionFromMessage}
                    providers={aiConfig.providers}
                    activeProviderId={aiConfig.activeProviderId}
                    activeModelId={aiConfig.activeModelId}
                    defaultAgentId={aiConfig.defaultAgentId}
                    toolIntegrationMode={aiConfig.toolIntegrationMode}
                    externalAgents={aiConfig.externalAgents}
                    setExternalAgents={aiConfig.setExternalAgents}
                    agentModelMap={aiConfig.agentModelMap}
                    setAgentModel={aiConfig.setAgentModel}
                    agentProviderMap={aiConfig.agentProviderMap}
                    setAgentProvider={aiConfig.setAgentProvider}
                    agentThinkingMap={aiConfig.agentThinkingMap}
                    setAgentThinking={aiConfig.setAgentThinking}
                    updateProvider={aiConfig.updateProvider}
                    globalPermissionMode={aiConfig.globalPermissionMode}
                    setGlobalPermissionMode={aiConfig.setGlobalPermissionMode}
                    commandBlocklist={aiConfig.commandBlocklist}
                    commandTimeout={aiConfig.commandTimeout}
                    responseIdleTimeout={aiConfig.responseIdleTimeout}
                    maxIterations={aiConfig.maxIterations}
                    toolOutputMaxChars={aiConfig.toolOutputMaxChars}
                    webSearchConfig={aiConfig.webSearchConfig}
                    quickMessages={aiConfig.quickMessages}
                    scopeType={context.scopeType}
                    scopeTargetId={context.scopeTargetId}
                    scopeHostIds={context.scopeHostIds}
                    scopeLabel={context.scopeLabel}
                    focusedSessionId={context.focusedSessionId}
                    workspaces={workspaces}
                    onSetWorkspaceAnchorChat={onSetWorkspaceAnchorChat}
                    onFocusAIScopeTarget={onFocusAIScopeTarget}
                    terminalSessions={context.terminalSessions}
                    appTerminalSessions={appTerminalSessions}
                    liveScopeTargetIds={liveScopeTargetIds}
                    resolveExecutorContext={resolveExecutorContext}
                    isVisible={isVisible}
                    notes={notes}
                    hosts={hosts}
                    snippets={snippets}
                    onOpenVaultNote={onOpenVaultNote}
                    onOpenVaultHost={onOpenVaultHost}
                    onOpenVaultSection={onOpenVaultSection}
                    onOpenVaultSnippet={onOpenVaultSnippet}
                  />
              </Suspense>
            </LazyLoadBoundary>
      </Suspense>
    </LazyLoadBoundary>
  );
};

/**
 * Global AI side panel (VS Code style). It portals into the app shell host so the
 * panel is available on every view — Vaults, SFTP, notes — instead of only inside
 * the terminal layer, and it can collapse to an icon rail or hide completely.
 * The scope follows the active tab when that tab has an AI context, otherwise the
 * most recent terminal/workspace context keeps the conversation continuous.
 */
const AiGlobalSidebarInner: React.FC<AiGlobalSidebarProps> = ({
  activeTabId,
  contextsByTabId,
  pendingTerminalSelection,
  resolveExecutorContext,
  notes,
  hosts,
  snippets,
  onOpenVaultNote,
  onOpenVaultHost,
  onOpenVaultSection,
  onOpenVaultSnippet,
}) => {
  const { t } = useI18n();
  const { open, collapsed } = useAiSidebarState();
  const [hostEl, setHostEl] = useState<HTMLElement | null>(null);
  const [sidebarWidth, setSidebarWidth, persistSidebarWidth] = useStoredNumber(
    STORAGE_KEY_AI_SIDEBAR_WIDTH,
    AI_SIDEBAR_DEFAULT_WIDTH,
    { min: AI_SIDEBAR_MIN_WIDTH, max: AI_SIDEBAR_MAX_WIDTH },
  );
  const [resizePreviewWidth, setResizePreviewWidth] = useState<number | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setHostEl(document.getElementById(AI_SIDEBAR_HOST_ID));
  }, []);

  useLayoutEffect(() => () => {
    resizeCleanupRef.current?.();
  }, []);

  const displayWidth = resizePreviewWidth ?? sidebarWidth;

  // The panel is docked right, so dragging its left edge leftwards grows it.
  // Terminal layout updates stay suppressed during the drag (as the side panel
  // and host tree do) so xterm does not re-fit on every frame.
  const handleResizeStart = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    resizeCleanupRef.current?.();
    terminalLayoutSuppressStore.begin();
    const startX = event.clientX;
    const startWidth = shellRef.current?.getBoundingClientRect().width ?? sidebarWidth;
    let lastWidth = startWidth;
    let rafId: number | null = null;

    const onMouseMove = (moveEvent: MouseEvent) => {
      lastWidth = clampAiSidebarWidth(startWidth + (startX - moveEvent.clientX), window.innerWidth);
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        setResizePreviewWidth(lastWidth);
      });
    };
    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      terminalLayoutSuppressStore.end();
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', finish);
      window.removeEventListener('blur', finish);
      if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null;
    };
    const finish = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      const next = clampAiSidebarWidth(lastWidth, window.innerWidth);
      setResizePreviewWidth(null);
      if (next !== startWidth) {
        setSidebarWidth(next);
        persistSidebarWidth(next);
      }
      cleanup();
    };
    resizeCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', finish);
    window.addEventListener('blur', finish);
  }, [persistSidebarWidth, setSidebarWidth, sidebarWidth]);

  const pageScopeContext = useMemo(() => ({
    scopeType: 'workspace' as const,
    scopeTargetId: AI_SIDEBAR_SCOPE_ID,
    scopeHostIds: [],
    scopeLabel: t('ai.sidebar.scopeLabel'),
    terminalSessions: [],
  }), [t]);

  // Last tab that could host the panel. Without it, leaving a terminal for
  // Vaults/SFTP/the dashboard dropped the sidebar onto the host-less page scope,
  // so the agent lost sight of every open terminal (the injected Netcatty MCP
  // scope is the chat's scope).
  const hostableTabIdRef = useRef<string | null>(null);
  const context = useMemo(() => resolveAiSidebarContext({
    activeTabId,
    contextsByTabId,
    rememberedTabId: hostableTabIdRef.current,
    fallback: pageScopeContext,
  }), [activeTabId, contextsByTabId, pageScopeContext]);

  useEffect(() => {
    hostableTabIdRef.current = rememberAiSidebarTabId({
      previous: hostableTabIdRef.current,
      activeTabId,
      contextsByTabId,
    });
  }, [activeTabId, contextsByTabId]);

  // A pending terminal selection renders its picker in the per-tab instance.
  if (!hostEl || !open || pendingTerminalSelection) return null;

  const iconButton = 'flex h-6 w-6 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/30';

  return createPortal(
    <div className="pointer-events-auto flex h-full items-stretch" data-ai-sidebar-root>
      {collapsed ? (
        <div className="flex w-11 flex-col items-center gap-2 border-l border-border/60 bg-background py-3">
          <button
            type="button"
            className={iconButton}
            aria-label={t('ai.sidebar.expand')}
            title={t('ai.sidebar.expand')}
            onClick={() => setAiSidebarState({ collapsed: false })}
          >
            <ChevronLeft size={14} />
          </button>
          <MessageSquare size={14} className="text-muted-foreground/50" />
          <button
            type="button"
            className={iconButton}
            aria-label={t('ai.sidebar.close')}
            title={t('ai.sidebar.close')}
            onClick={() => setAiSidebarState({ open: false })}
          >
            <X size={14} />
          </button>
        </div>
      ) : (
        <div className="flex h-full min-h-0 items-stretch">
          <div className="flex w-7 flex-col items-center gap-2 border-l border-border/60 bg-background py-3">
            <button
              type="button"
              className={iconButton}
              aria-label={t('ai.sidebar.collapse')}
              title={t('ai.sidebar.collapse')}
              onClick={() => setAiSidebarState({ collapsed: true })}
            >
              <ChevronRight size={14} />
            </button>
            <button
              type="button"
              className={iconButton}
              aria-label={t('ai.sidebar.close')}
              title={t('ai.sidebar.close')}
              onClick={() => setAiSidebarState({ open: false })}
            >
              <X size={14} />
            </button>
          </div>
          <div
            ref={shellRef}
            className="relative h-full min-h-0 border-l border-border/60 bg-background"
            style={{
              width: displayWidth,
              maxWidth: `${Math.round(AI_SIDEBAR_MAX_VIEWPORT_RATIO * 100)}vw`,
            }}
            data-section="ai-sidebar-panel"
          >
            {/* A short hover delay instead of a native title bubble, and Radix
                hides it on pointerdown so nothing floats over the drag. */}
            <TooltipProvider delayDuration={300} skipDelayDuration={100}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={t('ai.sidebar.resizeWidth')}
                    className="group absolute top-0 left-[-5px] z-30 h-full w-2.5 cursor-ew-resize"
                    data-section="ai-sidebar-resizer"
                    onMouseDown={handleResizeStart}
                  >
                    <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-primary/60 group-active:bg-primary" />
                  </div>
                </TooltipTrigger>
                <TooltipContent side="left">{t('ai.sidebar.resizeWidth')}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <AIChatPanelInstance
              context={context}
              panelKey="ai-global-sidebar"
              isVisible
              resolveExecutorContext={resolveExecutorContext}
              notes={notes ?? EMPTY_VAULT_CATALOG}
              hosts={hosts ?? EMPTY_VAULT_CATALOG}
              snippets={snippets ?? EMPTY_VAULT_CATALOG}
              onOpenVaultNote={onOpenVaultNote}
              onOpenVaultHost={onOpenVaultHost}
              onOpenVaultSection={onOpenVaultSection}
              onOpenVaultSnippet={onOpenVaultSnippet}
              onFocusAIScopeTarget={onFocusAIScopeTarget}
            />
          </div>
        </div>
      )}
    </div>,
    hostEl,
  );
};

export const AiGlobalSidebar = memo(AiGlobalSidebarInner);
AiGlobalSidebar.displayName = 'AiGlobalSidebar';

AIChatPanelsHost.displayName = 'AIChatPanelsHost';

export interface TerminalLayerProps {
  isVaultInitialized?: boolean;
  hosts: Host[];
  portForwardingRules?: import('../../domain/models').PortForwardingRule[];
  customGroups: string[];
  groupConfigs: GroupConfig[];
  proxyProfiles: ProxyProfile[];
  keys: SSHKey[];
  identities: Identity[];
  snippets: Snippet[];
  snippetPackages: string[];
  openNoteRequest?: { tabId: string; noteId: string; requestId: number } | null;
  onOpenVaultNoteFromChat?: (noteId: string) => void;
  onOpenVaultHostFromChat?: (hostId: string) => void;
  onOpenVaultSectionFromChat?: (section: 'notes' | 'hosts' | 'snippets') => void;
  onOpenVaultSnippetFromChat?: (snippetId: string) => void;
  sessions: TerminalSession[];
  workspaces: Workspace[];
  knownHosts?: KnownHost[];
  draggingSessionId: string | null;
  terminalTheme: TerminalTheme;
  terminalThemeId?: string;
  followAppTerminalTheme?: boolean;
  pickTerminalTheme?: (themeId: string) => void;
  clearThemeIntent?: () => void;
  settleManualThemeIntent?: () => void;
  resolveSessionAppearance?: (hostScope: TerminalAppearanceHostScope) => ResolvedAppearance;
  accentMode?: 'theme' | 'custom';
  customAccent?: string;
  terminalSettings?: TerminalSettings;
  terminalFontFamilyId: string;
  fontSize?: number;
  hotkeyScheme?: 'disabled' | 'mac' | 'pc';
  disableTerminalFontZoom?: boolean;
  restoreTerminalCwd?: boolean;
  keyBindings?: KeyBinding[];
  onHotkeyAction?: (action: string, event: KeyboardEvent) => void;
  onUpdateTerminalThemeId?: (themeId: string) => void;
  onUpdateTerminalFontFamilyId?: (fontFamilyId: string) => void;
  onUpdateTerminalFontSize?: (fontSize: number) => void;
  onUpdateTerminalFontWeight?: (fontWeight: number) => void;
  onUpdateSessionFontSize?: (sessionId: string, fontSize: number) => void;
  onUpdateSessionRestoreCwd?: (sessionId: string, cwd: string | null) => void;
  onUpdateSessionDynamicTitle?: (sessionId: string, title: string | null) => void;
  onUpdateSessionPromptHost?: (
    sessionId: string,
    hostname: string | null,
    options?: { fromJumpServer?: boolean },
  ) => void;
  onUpdateSessionCodingCliProvider?: (sessionId: string, providerId: import('../../domain/codingCliProviders').CodingCliProviderId | null) => void;
  onClearSessionFontSizeOverride?: (sessionId: string) => void;
  onCloseSession: (sessionId: string, e?: React.MouseEvent) => void;
  onUpdateSessionStatus: (sessionId: string, status: TerminalSession['status']) => void;
  onUpdateHostDistro: (hostId: string, distro: string) => void;
  onUpdateHost: (host: Host) => void;
  onAddKnownHost?: (knownHost: KnownHost) => void;
  onCommandExecuted?: (command: string, hostId: string, hostLabel: string, sessionId: string) => void;
  onDeleteShellHistoryEntry?: (entryId: string) => void;
  onClearCommandHistory?: () => void;
  onTerminalDataCapture?: (sessionId: string, data: string) => void | Promise<void>;
  onCreateWorkspaceFromSessions: (baseSessionId: string, joiningSessionId: string, hint: Exclude<SplitHint, null>) => void;
  onAddSessionToWorkspace: (workspaceId: string, sessionId: string, hint: Exclude<SplitHint, null>) => void;
  /** Rearrange a pane that is already in `workspaceId` (center = swap). */
  onMoveSessionInWorkspace?: (workspaceId: string, sessionId: string, hint: Exclude<SplitHint, null>) => void;
  onMoveWorkspacePane: (workspaceId: string, sessionId: string, hint: Exclude<SplitHint, null>) => void;
  onRequestAddToWorkspace?: (workspaceId: string) => void;
  onAppendHostToWorkspace?: (workspaceId: string, hostId: string) => void;
  onUpdateSplitSizes: (workspaceId: string, splitId: string, sizes: number[]) => void;
  onSetDraggingSessionId: (id: string | null) => void;
  onToggleWorkspaceViewMode?: (workspaceId: string) => void;
  onSetWorkspaceFocusedSession?: (workspaceId: string, sessionId: string) => void;
  /** Issue #4098 phase 2: pin the AI chat a workspace scope is anchored to. */
  onSetWorkspaceAnchorChat?: (workspaceId: string, chatId: string | null) => void;
  onReorderWorkspaceSessions?: (workspaceId: string, draggedSessionId: string, targetSessionId: string, position: 'before' | 'after') => void;
  onReorderTabs?: (draggedId: string, targetId: string, position: 'before' | 'after', additionalTabIds?: readonly string[]) => void;
  onCopySession?: (sessionId: string) => void;
  onDuplicateSession?: (sessionId: string) => void;
  onCopySessionToNewWindow?: (sessionId: string) => void;
  onRemoveSessionFromWorkspace?: (
    sessionId: string,
    tabInsertionTarget?: { tabId: string; position: 'before' | 'after'; additionalTabIds?: readonly string[] },
  ) => void;
  onSplitSession?: (sessionId: string, direction: SplitDirection) => void;
  onConnectToHost: (host: Host) => string | void;
  onConnectRemoteDesktop?: (
    host: Host,
    protocol: RemoteDesktopProtocol,
    options?: { splitFromSessionId?: string },
  ) => string | null | void;
  onOpenSystemRemoteDesktop?: (host: Host, protocol: RemoteDesktopProtocol) => void;
  onCreateLocalTerminal?: () => void;
  // Broadcast mode
  isBroadcastEnabled?: (workspaceId: string) => boolean;
  isComposeSendToAll?: (workspaceId: string) => boolean;
  onToggleComposeSendTarget?: (workspaceId: string) => void;
  isGlobalBroadcastEnabled?: boolean;
  isGlobalComposeSendToAll?: boolean;
  canUseGlobalBroadcast?: boolean;
  onToggleBroadcast?: (workspaceId: string) => void;
  onToggleGlobalBroadcast?: () => void;
  onToggleGlobalComposeSendTarget?: () => void;
  // SFTP side panel
  updateHosts: (hosts: Host[]) => void;
  updateSnippets?: (snippets: Snippet[]) => void;
  updateSnippetPackages?: (packages: string[]) => void;
  sftpDefaultViewMode: 'list' | 'tree';
  sftpDoubleClickBehavior: 'open' | 'transfer';
  sftpAutoSync: boolean;
  sftpShowHiddenFiles: boolean;
  sftpUseCompressedUpload: boolean;
  sftpAutoOpenSidebar: boolean;
  terminalSidePanelAutoOpen?: boolean;
  terminalSidePanelAutoOpenTab?: TerminalSidePanelAutoOpenTab;
  localShellSidePanelAutoOpen?: boolean;
  localShellSidePanelAutoOpenTab?: TerminalSidePanelAutoOpenTab;
  sftpFollowTerminalCwd: boolean;
  setSftpFollowTerminalCwd: (enabled: boolean) => void;
  editorWordWrap: boolean;
  setEditorWordWrap: (value: boolean) => void;
  // Session log settings for real-time streaming
  sessionLogsEnabled?: boolean;
  sessionLogsDir?: string;
  sessionLogsFormat?: "txt" | "raw" | "html";
  sessionLogsTimestampsEnabled?: boolean;
  sshDebugLogsEnabled?: boolean;
  showHostTreeSidebar?: boolean;
  toggleScriptsSidePanelRef?: React.MutableRefObject<(() => void) | null>;
  toggleSidePanelRef?: React.MutableRefObject<(() => void) | null>;
  paneMagnificationRef?: React.MutableRefObject<PaneMagnificationController | null>;
  // Session rename
  onStartSessionRename?: (sessionId: string) => void;
  onSubmitSessionRename?: (sessionId?: string, name?: string) => void;
}

interface TerminalPaneProps {
  session: TerminalSession;
  host: Host;
  sessionHostResolved: boolean;
  chainHosts?: Host[];
  sudoAutofillPassword?: string;
  sudoAutofillCandidates?: import("../terminal/runtime/terminalSudoAutofill").SudoPasswordAutofillCandidate[];
  workspaceById: Map<string, Workspace>;
  workspaceRectsById: Map<string, Record<string, WorkspaceRect>>;
  isTerminalLayerVisible: boolean;
  magnifiedPane: { tabId: string; target: PaneMagnificationTarget } | null;
  onMagnifyTerminalPane: (tabId: string, sessionId: string) => void;
  onTerminalPaneInteraction: (tabId: string, sessionId: string) => void;
  workspaceFocusHandlersRef: React.MutableRefObject<Map<string, () => void>>;
  workspaceBroadcastHandlersRef: React.MutableRefObject<Map<string, () => void>>;
  splitHorizontalHandlersRef: React.MutableRefObject<Map<string, () => void>>;
  splitVerticalHandlersRef: React.MutableRefObject<Map<string, () => void>>;
  resolveSessionAppearance: (hostScope: TerminalAppearanceHostScope) => ResolvedAppearance;
  hostMap: Map<string, Host>;
  isVaultInitialized?: boolean;
  keys: SSHKey[];
  identities: Identity[];
  snippets: Snippet[];
  knownHosts: KnownHost[];
  terminalFontFamilyId: string;
  fontSize: number;
  terminalTheme: TerminalTheme;
  followAppTerminalTheme?: boolean;
  accentMode?: 'theme' | 'custom';
  customAccent?: string;
  terminalSettings?: TerminalSettings;
  hotkeyScheme?: 'disabled' | 'mac' | 'pc';
  disableTerminalFontZoom?: boolean;
  restoreTerminalCwd?: boolean;
  keyBindings?: KeyBinding[];
  isResizing: boolean;
  isComposeBarOpen: boolean;
  sessionLog?: { enabled: boolean; directory: string; format: "txt" | "raw" | "html"; timestampsEnabled?: boolean };
  sshDebugLogEnabled?: boolean;
  onHotkeyAction?: (action: string, event: KeyboardEvent) => void;
  onTerminalFontSizeChange?: (sessionId: string, fontSize: number) => void;
  onOpenSftp: (
    host: Host,
    initialPath?: string,
    pendingUploadEntries?: DropEntry[],
    originSessionId?: string,
    sourceSessionId?: string,
  ) => void;
  onTerminalCwdChange: (sessionId: string, cwd: string | null, meta?: TerminalCwdChangeMeta) => void;
  onTerminalTitleChange?: (sessionId: string, title: string | null) => void;
  onTerminalBell?: (sessionId: string) => void;
  onTerminalOutput?: (sessionId: string, chunk: string) => void;
  onTerminalContextReaderChange?: (sessionId: string, reader: TerminalContextReader | null) => void;
  onOpenScripts: () => void;
  onOpenHistory?: () => void;
  onOpenTheme: () => void;
  onOpenSystem?: () => void;
  onCloseSession: (sessionId: string) => void;
  onStatusChange: (sessionId: string, status: TerminalSession['status'], sftpHost?: Host) => void;
  onSessionExit: (sessionId: string, evt: TerminalSessionExitEvent) => void;
  onTerminalDataCapture?: (sessionId: string, data: string) => void | Promise<void>;
  onOsDetected: (hostId: string, distro: string) => void;
  onUpdateHost: (host: Host) => void;
  onAddKnownHost?: (knownHost: KnownHost) => void;
  onCommandExecuted?: (command: string, hostId: string, hostLabel: string, sessionId: string) => void;
  onCommandSubmitted?: (command: string, hostId: string, hostLabel: string, sessionId: string) => void;
  onSetWorkspaceFocusedSession?: (workspaceId: string, sessionId: string) => void;
  onSplitSession?: (sessionId: string, direction: SplitDirection) => void;
  onConnectRemoteDesktop?: (
    host: Host,
    protocol: RemoteDesktopProtocol,
    options?: { splitFromSessionId?: string },
  ) => string | null | void;
  onCopySessionToNewWindow?: (sessionId: string) => void;
  isBroadcastEnabled?: (workspaceId: string) => boolean;
  isComposeSendToAll?: (workspaceId: string) => boolean;
  isGlobalBroadcastEnabled?: boolean;
  isGlobalComposeSendToAll?: boolean;
  canUseGlobalBroadcast?: boolean;
  onToggleGlobalBroadcast?: () => void;
  onToggleGlobalComposeSendTarget?: () => void;
  onBroadcastInput: (
    data: string,
    sourceSessionId: string,
    options?: TerminalBroadcastInputOptions,
  ) => string[] | void;
  onToggleWorkspaceComposeBar: () => void;
  onBroadcastInterruptPriorityChange: (
    sessionId: string,
    prioritize: (() => void) | null,
  ) => void;
  onSnippetExecutorChange: (
    sessionId: string,
    executor: SnippetExecutor | null,
  ) => void;
  onProgrammaticCommandLogRewriteChange: (
    sessionId: string,
    queueRewrite: ((rewrite: ProgrammaticCommandLogRewrite) => void) | null,
  ) => void;
  onAddSelectionToAI?: (sessionId: string, selection: string) => void;
  showSelectionAIAction: boolean;
  onStartSessionRename?: (sessionId: string) => void;
  onRemoveSessionFromWorkspace?: (
    sessionId: string,
    tabInsertionTarget?: { tabId: string; position: 'before' | 'after'; additionalTabIds?: readonly string[] },
  ) => void;
  onReorderTabs?: (draggedId: string, targetId: string, position: 'before' | 'after', additionalTabIds?: readonly string[]) => void;
  onStartSessionDrag?: (sessionId: string) => void;
  onEndSessionDrag?: () => void;
  /** Maps a pointer position to the workspace split/swap drop hint. */
  resolveWorkspaceDropHint?: (point: { clientX: number; clientY: number }) => SplitHint;
  /** Drives the shared workspace drop preview while a pointer drag is live. */
  onWorkspaceDropHint?: (hint: SplitHint) => void;
  /** Applies the rearrange for a pane that already lives in its workspace. */
  onMoveSessionInWorkspace?: TerminalLayerProps['onMoveSessionInWorkspace'];
  onDropWorkspacePane?: (sessionId: string, point: { clientX: number; clientY: number }) => void;
}

const getPaneAppearanceThemeId = (props: TerminalPaneProps): string => {
  const isEphemeral = !isSavedVaultHost(props.hostMap.get(props.host.id));
  return props.resolveSessionAppearance({ host: props.host, isEphemeral }).themeId;
};

const getPaneWorkspaceRect = (props: Pick<TerminalPaneProps, 'session' | 'workspaceRectsById'>): WorkspaceRect | null => {
  const workspaceId = props.session.workspaceId;
  if (!workspaceId) return null;
  return props.workspaceRectsById.get(workspaceId)?.[props.session.id] ?? null;
};

const getPaneRenderedWorkspaceRect = (props: Pick<TerminalPaneProps, 'session' | 'host' | 'workspaceById' | 'workspaceRectsById' | 'terminalSettings'>): WorkspaceRect | null => {
  const workspaceId = props.session.workspaceId;
  if (!workspaceId) return null;
  const workspace = props.workspaceById.get(workspaceId);
  if (!workspace) return null;
  if (
    !isRemoteDesktopProtocol(props.session.protocol)
    && resolveTerminalHibernateEnabledForProtocol(props.terminalSettings, props.host.protocol)
    && activeTabStore.getActiveTabId() !== workspaceId
  ) {
    return null;
  }
  if (workspace.viewMode === 'focus' && workspace.focusedSessionId === props.session.id) {
    return null;
  }
  return props.workspaceRectsById.get(workspaceId)?.[props.session.id] ?? null;
};

const workspaceRectsEqual = (a: WorkspaceRect | null, b: WorkspaceRect | null): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
};

const terminalPanePropsAreEqual = (
  prev: TerminalPaneProps,
  next: TerminalPaneProps,
): boolean => (
  prev.session === next.session &&
  prev.host === next.host &&
  prev.sessionHostResolved === next.sessionHostResolved &&
  prev.chainHosts === next.chainHosts &&
  prev.sudoAutofillPassword === next.sudoAutofillPassword &&
  prev.sudoAutofillCandidates === next.sudoAutofillCandidates &&
  prev.workspaceById === next.workspaceById &&
  workspaceRectsEqual(getPaneRenderedWorkspaceRect(prev), getPaneRenderedWorkspaceRect(next)) &&
  prev.isTerminalLayerVisible === next.isTerminalLayerVisible &&
  prev.magnifiedPane === next.magnifiedPane &&
  prev.onMagnifyTerminalPane === next.onMagnifyTerminalPane &&
  prev.onTerminalPaneInteraction === next.onTerminalPaneInteraction &&
  prev.workspaceFocusHandlersRef === next.workspaceFocusHandlersRef &&
  prev.workspaceBroadcastHandlersRef === next.workspaceBroadcastHandlersRef &&
  prev.splitHorizontalHandlersRef === next.splitHorizontalHandlersRef &&
  prev.splitVerticalHandlersRef === next.splitVerticalHandlersRef &&
  getPaneAppearanceThemeId(prev) === getPaneAppearanceThemeId(next) &&
  prev.isVaultInitialized === next.isVaultInitialized &&
  prev.keys === next.keys &&
  prev.identities === next.identities &&
  prev.snippets === next.snippets &&
  prev.knownHosts === next.knownHosts &&
  prev.terminalFontFamilyId === next.terminalFontFamilyId &&
  prev.fontSize === next.fontSize &&
  prev.terminalTheme === next.terminalTheme &&
  prev.followAppTerminalTheme === next.followAppTerminalTheme &&
  // accentMode / customAccent intentionally omitted — Terminal reads appearanceChromeStore.
  prev.terminalSettings === next.terminalSettings &&
  prev.hotkeyScheme === next.hotkeyScheme &&
  prev.disableTerminalFontZoom === next.disableTerminalFontZoom &&
  prev.restoreTerminalCwd === next.restoreTerminalCwd &&
  prev.keyBindings === next.keyBindings &&
  prev.isResizing === next.isResizing &&
  prev.isComposeBarOpen === next.isComposeBarOpen &&
  prev.sessionLog === next.sessionLog &&
  prev.sshDebugLogEnabled === next.sshDebugLogEnabled &&
  prev.onHotkeyAction === next.onHotkeyAction &&
  prev.onTerminalFontSizeChange === next.onTerminalFontSizeChange &&
  prev.onOpenSftp === next.onOpenSftp &&
  prev.onTerminalCwdChange === next.onTerminalCwdChange &&
  prev.onTerminalTitleChange === next.onTerminalTitleChange &&
  prev.onTerminalBell === next.onTerminalBell &&
  prev.onTerminalOutput === next.onTerminalOutput &&
  prev.onTerminalContextReaderChange === next.onTerminalContextReaderChange &&
  prev.onOpenScripts === next.onOpenScripts &&
  prev.onOpenHistory === next.onOpenHistory &&
  prev.onOpenTheme === next.onOpenTheme &&
  prev.onOpenSystem === next.onOpenSystem &&
  prev.onCloseSession === next.onCloseSession &&
  prev.onStatusChange === next.onStatusChange &&
  prev.onSessionExit === next.onSessionExit &&
  prev.onTerminalDataCapture === next.onTerminalDataCapture &&
  prev.onOsDetected === next.onOsDetected &&
  prev.onUpdateHost === next.onUpdateHost &&
  prev.onAddKnownHost === next.onAddKnownHost &&
  prev.onCommandExecuted === next.onCommandExecuted &&
  prev.onCommandSubmitted === next.onCommandSubmitted &&
  prev.onSetWorkspaceFocusedSession === next.onSetWorkspaceFocusedSession &&
  prev.onSplitSession === next.onSplitSession &&
  prev.onConnectRemoteDesktop === next.onConnectRemoteDesktop &&
  prev.onCopySessionToNewWindow === next.onCopySessionToNewWindow &&
  prev.isBroadcastEnabled === next.isBroadcastEnabled &&
  prev.isComposeSendToAll === next.isComposeSendToAll &&
  prev.isGlobalBroadcastEnabled === next.isGlobalBroadcastEnabled &&
  prev.isGlobalComposeSendToAll === next.isGlobalComposeSendToAll &&
  prev.canUseGlobalBroadcast === next.canUseGlobalBroadcast &&
  prev.onToggleGlobalBroadcast === next.onToggleGlobalBroadcast &&
  prev.onToggleGlobalComposeSendTarget === next.onToggleGlobalComposeSendTarget &&
  prev.onBroadcastInput === next.onBroadcastInput &&
  prev.onBroadcastInterruptPriorityChange === next.onBroadcastInterruptPriorityChange &&
  prev.onToggleWorkspaceComposeBar === next.onToggleWorkspaceComposeBar &&
  prev.onSnippetExecutorChange === next.onSnippetExecutorChange &&
  prev.onAddSelectionToAI === next.onAddSelectionToAI &&
  prev.showSelectionAIAction === next.showSelectionAIAction &&
  prev.onStartSessionRename === next.onStartSessionRename &&
  prev.onRemoveSessionFromWorkspace === next.onRemoveSessionFromWorkspace &&
  prev.onReorderTabs === next.onReorderTabs &&
  prev.onStartSessionDrag === next.onStartSessionDrag &&
  prev.onEndSessionDrag === next.onEndSessionDrag &&
  prev.resolveWorkspaceDropHint === next.resolveWorkspaceDropHint &&
  prev.onWorkspaceDropHint === next.onWorkspaceDropHint &&
  prev.onMoveSessionInWorkspace === next.onMoveSessionInWorkspace &&
  prev.onDropWorkspacePane === next.onDropWorkspacePane
);

type WorkspaceDetachPointerDragOptions = {
  inActiveWorkspace: boolean;
  session: TerminalSession;
  terminalSettings?: TerminalSettings;
  onStartSessionDrag?: (sessionId: string) => void;
  onEndSessionDrag?: () => void;
  onDropWorkspacePane?: (sessionId: string, point: { clientX: number; clientY: number }) => void;
  onRemoveSessionFromWorkspace?: TerminalPaneProps['onRemoveSessionFromWorkspace'];
  onReorderTabs?: TerminalPaneProps['onReorderTabs'];
  /** Maps a pointer position to the workspace split/swap hint (pointer drags). */
  resolveWorkspaceDropHint?: (point: { clientX: number; clientY: number }) => SplitHint;
  /** Mirrors the resolved hint into the shared workspace drop preview. */
  onWorkspaceDropHint?: (hint: SplitHint) => void;
  /** Applies a drop that rearranges panes inside the active workspace. */
  onMoveSessionInWorkspace?: (workspaceId: string, sessionId: string, hint: Exclude<SplitHint, null>) => void;
};

/** Cheap identity for the drop preview so pointermove does not spam state. */
const workspaceHintKey = (hint: SplitHint): string => {
  if (!hint) return '';
  const rect = hint.rect ? `${hint.rect.x}:${hint.rect.y}:${hint.rect.w}:${hint.rect.h}` : '';
  return `${hint.position}|${hint.direction}|${hint.targetSessionId ?? ''}|${rect}`;
};

export function useWorkspaceDetachPointerDrag({
  inActiveWorkspace,
  session,
  terminalSettings,
  onStartSessionDrag,
  onEndSessionDrag,
  onDropWorkspacePane,
  onRemoveSessionFromWorkspace,
  onReorderTabs,
  resolveWorkspaceDropHint,
  onWorkspaceDropHint,
}: WorkspaceDetachPointerDragOptions): (event: React.PointerEvent<HTMLElement>) => void {
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const cleanupActiveDrag = useCallback(() => {
    const cleanup = activeDragCleanupRef.current;
    activeDragCleanupRef.current = null;
    cleanup?.();
  }, []);

  useEffect(() => cleanupActiveDrag, [cleanupActiveDrag, session.id]);

  return useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (!inActiveWorkspace || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    cleanupActiveDrag();

    const ownerDocument = event.currentTarget.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    const startPoint = { clientX: event.clientX, clientY: event.clientY };
    const dragLabel = resolveSessionTabTitle(
    applySessionPresentation(session),
    terminalSettings?.dynamicTabTitleMode,
  );
    let dragStarted = false;
    let cleanupFinished = false;
    let ghostEl: HTMLDivElement | null = null;
    let insertEl: HTMLDivElement | null = null;
    let lastWorkspaceHintKey: string | null = null;

    const publishWorkspaceHint = (hint: SplitHint) => {
      const key = workspaceHintKey(hint);
      if (key === lastWorkspaceHintKey) return;
      lastWorkspaceHintKey = key;
      onWorkspaceDropHint?.(hint);
    };

    /**
     * A pointer drop can only rearrange when it lands on a *different* pane of
     * this workspace; dropping on the dragged pane itself is a no-op.
     */
    const resolvePointerWorkspaceHint = (
      pointerEvent: { clientX: number; clientY: number },
    ): Exclude<SplitHint, null> | null => {
      const hint = resolveWorkspaceDropHint?.(pointerEvent) ?? null;
      if (!hint || !hint.targetSessionId || hint.targetSessionId === session.id) return null;
      return hint;
    };

    const ensureDragElements = () => {
      if (!ghostEl) {
        ghostEl = ownerDocument.createElement('div');
        ghostEl.textContent = dragLabel;
        ghostEl.style.position = 'fixed';
        ghostEl.style.left = '0';
        ghostEl.style.top = '0';
        ghostEl.style.zIndex = '2147483647';
        ghostEl.style.pointerEvents = 'none';
        ghostEl.style.maxWidth = '220px';
        ghostEl.style.padding = '5px 10px';
        ghostEl.style.borderRadius = '7px';
        ghostEl.style.border = '1px solid color-mix(in srgb, var(--top-tabs-accent, hsl(var(--accent))) 60%, transparent)';
        ghostEl.style.background = 'color-mix(in srgb, var(--top-tabs-active-bg, hsl(var(--background))) 90%, transparent)';
        ghostEl.style.color = 'var(--top-tabs-fg, hsl(var(--foreground)))';
        ghostEl.style.boxShadow = '0 12px 28px rgba(0, 0, 0, 0.28)';
        ghostEl.style.fontSize = '12px';
        ghostEl.style.fontWeight = '600';
        ghostEl.style.whiteSpace = 'nowrap';
        ghostEl.style.overflow = 'hidden';
        ghostEl.style.textOverflow = 'ellipsis';
        ownerDocument.body.appendChild(ghostEl);
      }

      if (!insertEl) {
        insertEl = ownerDocument.createElement('div');
        insertEl.style.position = 'fixed';
        insertEl.style.zIndex = '2147483646';
        insertEl.style.pointerEvents = 'none';
        insertEl.style.width = '2px';
        insertEl.style.borderRadius = '999px';
        insertEl.style.background = 'var(--top-tabs-accent, hsl(var(--accent)))';
        insertEl.style.boxShadow = '0 0 10px color-mix(in srgb, var(--top-tabs-accent, hsl(var(--accent))) 70%, transparent)';
        insertEl.style.display = 'none';
        ownerDocument.body.appendChild(insertEl);
      }
    };

    const removeDragElements = () => {
      ghostEl?.remove();
      insertEl?.remove();
      ghostEl = null;
      insertEl = null;
    };

    const updateDragElements = (pointerEvent: PointerEvent) => {
      ensureDragElements();
      if (ghostEl) {
        ghostEl.style.transform = `translate(${pointerEvent.clientX + 12}px, ${pointerEvent.clientY + 10}px)`;
      }

      const topTabsRoot = ownerDocument.querySelector<HTMLElement>('[data-top-tabs-root]');
      const insertionTarget = getTopTabInsertionTarget(pointerEvent, topTabsRoot);
      const overTopTabs = !!topTabsRoot && isPointInsideRect(pointerEvent, topTabsRoot.getBoundingClientRect());
      publishWorkspaceHint(overTopTabs ? null : resolvePointerWorkspaceHint(pointerEvent));
      if (!topTabsRoot || !insertionTarget || !insertEl) {
        if (insertEl) insertEl.style.display = 'none';
        return insertionTarget;
      }

      const targetTab = Array.from(topTabsRoot.querySelectorAll<HTMLElement>('[data-tab-id]'))
        .find((tab) => tab.dataset.tabId === insertionTarget.tabId);
      if (!targetTab) {
        insertEl.style.display = 'none';
        return insertionTarget;
      }

      const targetRect = targetTab.getBoundingClientRect();
      const rootRect = topTabsRoot.getBoundingClientRect();
      const lineX = insertionTarget.position === 'before' ? targetRect.left : targetRect.right;
      insertEl.style.display = 'block';
      insertEl.style.left = `${lineX - 1}px`;
      insertEl.style.top = `${Math.max(rootRect.top + 5, targetRect.top + 3)}px`;
      insertEl.style.height = `${Math.max(18, Math.min(rootRect.bottom - rootRect.top - 8, targetRect.height - 4))}px`;
      return insertionTarget;
    };

    const startDragIfNeeded = (pointerEvent: PointerEvent) => {
      if (cleanupFinished || dragStarted) return;
      const dx = pointerEvent.clientX - startPoint.clientX;
      const dy = pointerEvent.clientY - startPoint.clientY;
      if (Math.hypot(dx, dy) < 4) return;
      dragStarted = true;
      onStartSessionDrag?.(session.id);
      updateDragElements(pointerEvent);
    };

    const cleanup = () => {
      if (cleanupFinished) return;
      cleanupFinished = true;
      ownerDocument.removeEventListener('pointermove', handlePointerMove, true);
      ownerDocument.removeEventListener('pointerup', handlePointerUp, true);
      ownerDocument.removeEventListener('pointercancel', handlePointerCancel, true);
      ownerWindow?.removeEventListener('blur', handleWindowBlur);
      publishWorkspaceHint(null);
      removeDragElements();
      const shouldEndDrag = dragStarted;
      dragStarted = false;
      if (activeDragCleanupRef.current === cleanup) {
        activeDragCleanupRef.current = null;
      }
      if (shouldEndDrag) onEndSessionDrag?.();
    };

    const handlePointerMove = (pointerEvent: PointerEvent) => {
      startDragIfNeeded(pointerEvent);
      if (dragStarted) updateDragElements(pointerEvent);
    };

    const handlePointerCancel = () => {
      cleanup();
    };

    const handleWindowBlur = () => {
      cleanup();
    };

    const handlePointerUp = (pointerEvent: PointerEvent) => {
      startDragIfNeeded(pointerEvent);
      const topTabsRoot = ownerDocument.querySelector<HTMLElement>('[data-top-tabs-root]');
      const insertionTarget = dragStarted ? updateDragElements(pointerEvent) : null;
      const shouldDetach = dragStarted
        && !!topTabsRoot
        && isPointInsideRect(pointerEvent, topTabsRoot.getBoundingClientRect());
      // Tab bar keeps priority (detach / reorder); anywhere else inside the
      // workspace the layout hook rearranges the split layout instead of doing
      // nothing. The hint preview is published from pointermove above.
      if (dragStarted && !shouldDetach) onDropWorkspacePane?.(session.id, pointerEvent);
      cleanup();
      if (shouldDetach) {
        const stableInsertionTarget = insertionTarget;
        if (onRemoveSessionFromWorkspace) {
          onRemoveSessionFromWorkspace(
            session.id,
            stableInsertionTarget
              ? {
                  tabId: stableInsertionTarget.tabId,
                  position: stableInsertionTarget.position,
                  additionalTabIds: [session.id, stableInsertionTarget.tabId],
                }
              : undefined,
          );
        } else if (stableInsertionTarget) {
          onReorderTabs?.(session.id, stableInsertionTarget.tabId, stableInsertionTarget.position, [
            session.id,
            stableInsertionTarget.tabId,
          ]);
        }
        return;
      }
    };

    activeDragCleanupRef.current = cleanup;
    ownerDocument.addEventListener('pointermove', handlePointerMove, true);
    ownerDocument.addEventListener('pointerup', handlePointerUp, true);
    ownerDocument.addEventListener('pointercancel', handlePointerCancel, true);
    ownerWindow?.addEventListener('blur', handleWindowBlur);
  }, [
    cleanupActiveDrag,
    inActiveWorkspace,
    onEndSessionDrag,
    onDropWorkspacePane,
    onRemoveSessionFromWorkspace,
    onReorderTabs,
    onStartSessionDrag,
    onWorkspaceDropHint,
    resolveWorkspaceDropHint,
    session,
    terminalSettings?.dynamicTabTitleMode,
    ]);
}

const TerminalPane: React.FC<TerminalPaneProps> = memo(({
  session,
  host,
  sessionHostResolved,
  chainHosts,
  sudoAutofillPassword,
  sudoAutofillCandidates,
  workspaceById,
  workspaceRectsById,
  isTerminalLayerVisible,
  magnifiedPane,
  onMagnifyTerminalPane,
  onTerminalPaneInteraction,
  workspaceFocusHandlersRef,
  workspaceBroadcastHandlersRef,
  splitHorizontalHandlersRef,
  splitVerticalHandlersRef,
  resolveSessionAppearance,
  hostMap,
  isVaultInitialized,
  keys,
  identities,
  snippets,
  knownHosts,
  terminalFontFamilyId,
  fontSize,
  terminalTheme,
  followAppTerminalTheme,
  accentMode,
  customAccent,
  terminalSettings,
  hotkeyScheme,
  disableTerminalFontZoom,
  restoreTerminalCwd,
  keyBindings,
  isResizing,
  isComposeBarOpen,
  sessionLog,
  sshDebugLogEnabled,
  onHotkeyAction,
  onTerminalFontSizeChange,
  onOpenSftp,
  onTerminalCwdChange,
  onTerminalTitleChange,
  onTerminalBell,
  onTerminalOutput,
  onTerminalContextReaderChange,
  onOpenScripts,
  onOpenHistory,
  onOpenTheme,
  onOpenSystem,
  onCloseSession,
  onStatusChange,
  onSessionExit,
  onTerminalDataCapture,
  onOsDetected,
  onUpdateHost,
  onAddKnownHost,
  onCommandExecuted,
  onCommandSubmitted,
  onSetWorkspaceFocusedSession,
  onSplitSession,
  onConnectRemoteDesktop,
  onCopySessionToNewWindow,
  isBroadcastEnabled,
  isComposeSendToAll,
  isGlobalBroadcastEnabled,
  isGlobalComposeSendToAll,
  canUseGlobalBroadcast,
  onToggleGlobalBroadcast,
  onToggleGlobalComposeSendTarget,
  onBroadcastInput,
  onBroadcastInterruptPriorityChange,
  onToggleWorkspaceComposeBar,
  onSnippetExecutorChange,
  onProgrammaticCommandLogRewriteChange,
  onAddSelectionToAI,
  showSelectionAIAction,
  onStartSessionRename,
  onRemoveSessionFromWorkspace,
  onReorderTabs,
  onStartSessionDrag,
  onEndSessionDrag,
  resolveWorkspaceDropHint,
  onWorkspaceDropHint,
  onDropWorkspacePane,
}) => {
  const layoutSuppressActive = useTerminalLayoutSuppressActive();
  const deferPaneLayoutUpdate = isResizing || layoutSuppressActive;

  const getRenderSnapshot = useCallback(
    () => getTerminalPaneRenderSnapshot({
      activeTabId: activeTabStore.getActiveTabId(),
      sessionId: session.id,
      sessionWorkspaceId: session.workspaceId,
      workspaceById,
      isTerminalLayerVisible,
    }),
    [isTerminalLayerVisible, session.id, session.workspaceId, workspaceById],
  );
  const renderSnapshot = useSyncExternalStore(activeTabStore.subscribe, getRenderSnapshot, getRenderSnapshot);
  const parsedPane = parseTerminalPaneRenderSnapshot(renderSnapshot);
  const { paneState, isFocusedPane } = parsedPane;
  const terminalInputProps = resolveTerminalPaneInputProps(parsedPane);
  // Live titles/icons are store-driven; per-session snapshot so other panes do
  // not re-render when only a sibling title changes.
  const presentedSession = usePresentedSession(session);
  const sessionDisplayName = resolveSessionTabTitle(
    presentedSession,
    terminalSettings?.dynamicTabTitleMode,
  );
  const activeWorkspaceId = paneState.workspaceId;
  const isVisible = paneState.isVisible;
  const paneElementRef = useRef<HTMLDivElement | null>(null);
  const lastVisiblePaneSizeRef = useRef<TerminalPaneHiddenSize | null>(null);
  const [, bumpHiddenPaneSizeVersion] = useState(0);

  // Publish visibility before paint so hibernate / write-path readers see the
  // new value in the same frame as the CSS hide/show (#1985).
  useLayoutEffect(() => {
    setPaneVisible(session.id, isVisible);
  }, [session.id, isVisible]);
  useEffect(() => () => removePaneVisible(session.id), [session.id]);
  const isRemoteDesktop = isRemoteDesktopProtocol(session.protocol);
  const inActiveWorkspace = !!activeWorkspaceId;
  const isFocusMode = paneState.mode === 'focus';
  const isSplitViewVisible = paneState.mode === 'split';
  const hibernateHiddenTabs = !isRemoteDesktop
    && resolveTerminalHibernateEnabledForProtocol(terminalSettings, host.protocol);
  const layoutWorkspaceId = activeWorkspaceId ?? (!hibernateHiddenTabs ? session.workspaceId : undefined);
  const layoutWorkspace = layoutWorkspaceId ? workspaceById.get(layoutWorkspaceId) : undefined;
  const keepsWorkspacePresentation = !!layoutWorkspace;
  const usesSplitLayout = shouldUseTerminalPaneSplitLayout({
    workspace: layoutWorkspace,
    sessionId: session.id,
    isVisible,
    hibernateHiddenTabs,
  });
  const rect = layoutWorkspaceId && usesSplitLayout
    ? workspaceRectsById.get(layoutWorkspaceId)?.[session.id] ?? null
    : null;
  const layoutStyle = rect
    ? {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.w}px`,
      height: `${rect.h}px`,
    }
    : { left: 0, top: 0, width: '100%', height: '100%' };
  const livePaneLayoutKey = usesSplitLayout && rect
    ? `${Math.round(rect.w)}x${Math.round(rect.h)}`
    : 'full';
  const paneLayoutKeyRef = useRef(livePaneLayoutKey);
  const [, bumpPaneLayoutKeyVersion] = useState(0);
  const shouldCommitLayoutImmediately =
    !deferPaneLayoutUpdate && (!isSplitViewVisible || isFocusMode || isFocusedPane);
  if (shouldCommitLayoutImmediately && paneLayoutKeyRef.current !== livePaneLayoutKey) {
    paneLayoutKeyRef.current = livePaneLayoutKey;
  }
  useEffect(() => {
    if (deferPaneLayoutUpdate || !isVisible || !isSplitViewVisible || isFocusMode || isFocusedPane) return;
    if (paneLayoutKeyRef.current === livePaneLayoutKey) return;

    let cancelled = false;
    const commitDeferredLayout = () => {
      if (cancelled || !isVisible) return;
      if (paneLayoutKeyRef.current === livePaneLayoutKey) return;
      paneLayoutKeyRef.current = livePaneLayoutKey;
      bumpPaneLayoutKeyVersion((version) => version + 1);
    };

    if (typeof requestIdleCallback === 'function') {
      const idleId = requestIdleCallback(commitDeferredLayout, { timeout: 500 });
      return () => {
        cancelled = true;
        cancelIdleCallback(idleId);
      };
    }

    const timerId = setTimeout(commitDeferredLayout, 350);
    return () => {
      cancelled = true;
      clearTimeout(timerId);
    };
  }, [deferPaneLayoutUpdate, isFocusedPane, isFocusMode, isSplitViewVisible, isVisible, livePaneLayoutKey]);

  const paneLayoutKey = paneLayoutKeyRef.current;
  const workspacePaneCount = layoutWorkspace ? collectSessionIds(layoutWorkspace.root).length : 0;
  const hasMultipleWorkspacePanes = inActiveWorkspace && !isFocusMode && workspacePaneCount > 1;
  const paneOuterEdges = useMemo(
    () => (hasMultipleWorkspacePanes
      ? getWorkspacePaneOuterEdges(layoutWorkspace?.root, session.id)
      : { left: false, right: false, top: false, bottom: false }),
    [hasMultipleWorkspacePanes, layoutWorkspace?.root, session.id],
  );
  const isMagnified = isVisible
    && magnifiedPane?.target.kind === 'terminal'
    && magnifiedPane.target.sessionId === session.id
    && magnifiedPane.tabId === (activeWorkspaceId ?? session.id);
  const isCoveredByMagnification = isVisible
    && magnifiedPane?.tabId === (activeWorkspaceId ?? session.id)
    && !isMagnified;
  const [magnifiedSurfaceBounds, setMagnifiedSurfaceBounds] = useState<MagnifiedSurfaceBounds | null>(null);
  const prevMagnificationTransitionRef = useRef({
    isVisible,
    isMagnified,
  });
  useLayoutEffect(() => {
    const prev = prevMagnificationTransitionRef.current;
    prevMagnificationTransitionRef.current = { isVisible, isMagnified };
    const shouldAnimate = shouldAnimatePaneMagnificationTransition({
      wasVisible: prev.isVisible,
      isVisible,
      wasMagnified: prev.isMagnified,
      isMagnified,
    });
    if (!isMagnified) {
      if (!isVisible || !shouldAnimate) {
        setMagnifiedSurfaceBounds(null);
        return undefined;
      }
      // Keep the geometry transition and stacking level through restore.
      const timerId = window.setTimeout(
        () => setMagnifiedSurfaceBounds(null),
        PANE_MAGNIFICATION_DURATION_MS + 50,
      );
      return () => window.clearTimeout(timerId);
    }
    const pane = paneElementRef.current;
    const surface = pane?.closest<HTMLElement>('[data-section="terminal-workspace"]');
    // The direct parent is the relative split layout container, even while
    // the pane is fixed (offsetParent would be null during a quick re-zoom).
    const layoutParent = pane?.parentElement;
    if (!surface || !layoutParent) return undefined;
    const update = (animate: boolean) => {
      const bounds = surface.getBoundingClientRect();
      const origin = layoutParent.getBoundingClientRect();
      if (animate && pane && pane.style.position !== 'fixed') {
        const geometry = {
          left: pane.style.left,
          top: pane.style.top,
          width: pane.style.width,
          height: pane.style.height,
        };
        if (Object.values(geometry).some((value) => value.endsWith('%'))) {
          // Commit parent-resolved pixels while still absolute. Flush layout
          // before switching to fixed so the transition starts from these px,
          // rather than re-resolving the old percentages against the viewport.
          Object.assign(pane.style, resolvePaneMagnificationLayoutGeometry(geometry, origin));
          pane.getBoundingClientRect();
        }
      }
      setMagnifiedSurfaceBounds((current) => resolveNextMagnifiedSurfaceBounds(current, {
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height,
        layoutOrigin: { left: origin.left, top: origin.top, width: origin.width, height: origin.height },
        animate,
      }));
    };
    update(shouldAnimate);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => update(false));
    observer.observe(surface);
    return () => observer.disconnect();
  }, [isMagnified, isVisible]);
  const magnifiedDevicePixelRatio = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1);
  const animateMagnification = !isMagnified || (magnifiedSurfaceBounds?.animate ?? true);
  const style: React.CSSProperties = resolvePaneMagnificationStyle(
    layoutStyle,
    isMagnified && !!magnifiedSurfaceBounds,
    magnifiedSurfaceBounds,
    magnifiedDevicePixelRatio,
    magnifiedSurfaceBounds?.layoutOrigin,
    animateMagnification,
  );

  useLayoutEffect(() => {
    const element = paneElementRef.current;
    if (!element) return;

    const capturePaneSize = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width <= 0 || height <= 0) return false;
      lastVisiblePaneSizeRef.current = { width, height };
      return true;
    };

    // Only full-size layouts may feed the hidden-pane pinned size. Split rects
    // must never be cached: after a split -> focus viewMode switch the cached
    // fragment size would pin the hidden pane (and its PTY) narrow again,
    // recreating the \r progress-refresh scrollback spam (#3046).
    if (isVisible && !rect) {
      capturePaneSize();
      const observer = new ResizeObserver(() => {
        capturePaneSize();
      });
      observer.observe(element);
      return () => observer.disconnect();
    }
    if (isVisible) {
      // A split-visible pane invalidates the cached full-size measurement:
      // after an intervening viewport resize the stale pixels would pin later
      // hidden full-size layouts at the wrong width (#3046). The hidden
      // initialization below re-measures the current area instead.
      lastVisiblePaneSizeRef.current = null;
      return;
    }

    const initializeHiddenFullSize = !hibernateHiddenTabs
      && !rect
      && !lastVisiblePaneSizeRef.current;
    if (!initializeHiddenFullSize) return;
    if (capturePaneSize()) {
      bumpHiddenPaneSizeVersion((version) => version + 1);
      return;
    }

    const observer = new ResizeObserver(() => {
      if (!capturePaneSize()) return;
      observer.disconnect();
      bumpHiddenPaneSizeVersion((version) => version + 1);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [
    hibernateHiddenTabs,
    isVisible,
    layoutStyle.height,
    layoutStyle.width,
    activeWorkspaceId,
    rect,
  ]);

  if (!isVisible) {
    Object.assign(style, resolveInactiveTerminalPaneStyle(
      style,
      lastVisiblePaneSizeRef.current,
      hibernateHiddenTabs,
      !rect,
    ));
  }

  const workspaceBroadcastHandler = activeWorkspaceId
    ? workspaceBroadcastHandlersRef.current.get(activeWorkspaceId)
    : undefined;
  const workspaceFocusHandler = activeWorkspaceId
    ? workspaceFocusHandlersRef.current.get(activeWorkspaceId)
    : undefined;
  const splitHorizontalHandler = splitHorizontalHandlersRef.current.get(session.id);
  const splitVerticalHandler = splitVerticalHandlersRef.current.get(session.id);
  const broadcastEnabled = activeWorkspaceId
    ? !!isBroadcastEnabled?.(activeWorkspaceId)
    : (isGlobalBroadcastEnabled ?? false);
  const composeSendToAll = activeWorkspaceId
    ? !!isComposeSendToAll?.(activeWorkspaceId)
    : !!isGlobalComposeSendToAll;
  const toggleComposeSendTarget = !activeWorkspaceId && canUseGlobalBroadcast
    ? onToggleGlobalComposeSendTarget
    : undefined;
  const isHostEphemeral = !isSavedVaultHost(hostMap.get(host.id));
  const sessionAppearance = useMemo(
    () => resolveSessionAppearance({ host, isEphemeral: isHostEphemeral }),
    [resolveSessionAppearance, host, isHostEphemeral],
  );
  const sessionAppearanceTheme = sessionAppearance.theme;

  const handlePaneClick = useCallback(() => {
    const tabId = activeWorkspaceId ?? session.id;
    onTerminalPaneInteraction(tabId, session.id);
    if (activeWorkspaceId && !isFocusMode) {
      onSetWorkspaceFocusedSession?.(activeWorkspaceId, session.id);
    }
  }, [activeWorkspaceId, isFocusMode, onSetWorkspaceFocusedSession, onTerminalPaneInteraction, session.id]);
  const handleTogglePaneMagnification = useCallback(() => {
    onMagnifyTerminalPane(activeWorkspaceId ?? session.id, session.id);
  }, [activeWorkspaceId, onMagnifyTerminalPane, session.id]);
  const handleExpandToFocus = useCallback(() => {
    if (isMagnified) {
      handleTogglePaneMagnification();
    }
    workspaceFocusHandler?.();
  }, [handleTogglePaneMagnification, isMagnified, workspaceFocusHandler]);
  const handleOpenSystemForPane = useCallback(() => {
    if (activeWorkspaceId && !isFocusMode) {
      onSetWorkspaceFocusedSession?.(activeWorkspaceId, session.id);
    }
    onOpenSystem?.();
  }, [activeWorkspaceId, isFocusMode, onOpenSystem, onSetWorkspaceFocusedSession, session.id]);
  const handleRename = useCallback(() => {
    onStartSessionRename?.(session.id);
  }, [onStartSessionRename, session.id]);
  const handleDetach = useCallback(() => {
    onRemoveSessionFromWorkspace?.(session.id);
  }, [onRemoveSessionFromWorkspace, session.id]);
  const handleDetachDragStart = useCallback((e: React.DragEvent) => {
    if (!inActiveWorkspace) return;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(WORKSPACE_SESSION_DRAG_TYPE, session.id);
    e.dataTransfer.setData('session-id', session.id);
    e.dataTransfer.setData('text/plain', session.id);
    onStartSessionDrag?.(session.id);
  }, [inActiveWorkspace, onStartSessionDrag, session.id]);
  const handleDetachDragEnd = useCallback(() => {
    onEndSessionDrag?.();
  }, [onEndSessionDrag]);
  const handleDetachPointerDown = useWorkspaceDetachPointerDrag({
    inActiveWorkspace,
    session,
    terminalSettings,
    onStartSessionDrag,
    onEndSessionDrag,
    onDropWorkspacePane,
    onRemoveSessionFromWorkspace,
    onReorderTabs,
    resolveWorkspaceDropHint,
    onWorkspaceDropHint,
  });
  const handleTerminalFontSizeChange = useCallback((nextFontSize: number) => {
    onTerminalFontSizeChange?.(session.id, nextFontSize);
  }, [onTerminalFontSizeChange, session.id]);

  const companionVnc = !isRemoteDesktop && hasCompanionVnc(host);
  const companionRdp = !isRemoteDesktop && hasCompanionRdp(host);
  const showCompanionQuickActions = Boolean(
    onConnectRemoteDesktop && (companionVnc || companionRdp) && isVisible && session.status === 'connected',
  );
  const remoteDesktopTabId = activeWorkspaceId ?? session.id;
  const subscribeRemoteDesktopBridge = useCallback(
    (listener: () => void) => (isRemoteDesktop ? subscribeRemoteDesktopLayerBridge(listener) : () => {}),
    [isRemoteDesktop],
  );
  const isRemoteDesktopSftpOpen = useSyncExternalStore(
    subscribeRemoteDesktopBridge,
    () => (isRemoteDesktop ? getRemoteDesktopSftpOpenForTab(remoteDesktopTabId) : false),
    () => false,
  );
  const hasRemoteDesktopAskAi = useSyncExternalStore(
    subscribeRemoteDesktopBridge,
    () => (isRemoteDesktop ? getHasRemoteDesktopAskAiHandler() : false),
    () => false,
  );
  const canOpenCompanionSftp = isRemoteDesktop && canOpenCompanionRemoteDesktopSftp(session, host);
  const handleOpenCompanionSftp = useCallback(() => {
    onOpenSftp(host, undefined, undefined, session.id);
  }, [host, onOpenSftp, session.id]);
  const handleRemoteDesktopAskAi = useCallback(
    (payload: RemoteDesktopScreenshotDraftPayload | null) => {
      invokeRemoteDesktopAskAi(session.id, payload);
    },
    [session.id],
  );
  const handleRemoteDesktopStatusChange = useCallback(
    (sid: string, nextStatus: 'connecting' | 'connected' | 'disconnected') => {
      onStatusChange(sid, nextStatus);
    },
    [onStatusChange],
  );

  return (
    <div
      ref={paneElementRef}
      data-session-id={session.id}
      data-section="terminal-split-pane"
      data-focused={isFocusedPane ? 'true' : undefined}
      data-multi-pane={hasMultipleWorkspacePanes ? 'true' : undefined}
      data-magnified={magnifiedSurfaceBounds ? 'true' : undefined}
      data-workspace-corner-bl={paneOuterEdges.left && paneOuterEdges.bottom ? 'true' : undefined}
      data-workspace-corner-br={paneOuterEdges.right && paneOuterEdges.bottom ? 'true' : undefined}
      inert={isVisible && !isCoveredByMagnification ? undefined : true}
      className={cn(
        "absolute bg-background",
        inActiveWorkspace && "workspace-pane",
        isVisible && "z-10",
        magnifiedSurfaceBounds && "overflow-hidden rounded-md shadow-2xl [clip-path:inset(0_round_0.375rem)]",
      )}
      style={style}
      tabIndex={-1}
      onClick={handlePaneClick}
      onFocusCapture={handlePaneClick}
    >
      {isRemoteDesktop && isRemoteDesktopProtocol(session.protocol) ? (
        <LazyLoadBoundary name="Remote desktop" resetKey={session.id}>
          <Suspense fallback={<div className="h-full w-full bg-black" aria-hidden="true" />}>
            <LazyRemoteDesktopPane
              sessionId={session.id}
              workspaceId={session.workspaceId}
              protocol={session.protocol}
              host={host}
              chainHosts={chainHosts}
              keys={keys}
              identities={identities}
              knownHosts={knownHosts}
              isVisible={isVisible}
              isFocused={paneState.mode === 'split' ? isFocusedPane : true}
              inWorkspace={keepsWorkspacePresentation}
              onStatusChange={handleRemoteDesktopStatusChange}
              onCloseSession={onCloseSession}
              onPopOut={onCopySessionToNewWindow}
              onOpenSftp={canOpenCompanionSftp ? handleOpenCompanionSftp : undefined}
              isSftpOpen={canOpenCompanionSftp ? isRemoteDesktopSftpOpen : false}
              onAskAi={hasRemoteDesktopAskAi ? handleRemoteDesktopAskAi : undefined}
              onTerminalDataCapture={onTerminalDataCapture}
            />
          </Suspense>
        </LazyLoadBoundary>
      ) : (
        <>
          {showCompanionQuickActions && (
            <div
              className="pointer-events-auto absolute right-2 top-1.5 z-20 flex items-center gap-1 opacity-45 transition-opacity hover:opacity-100"
              data-section="ssh-companion-desktop-actions"
              onMouseDown={(e) => e.stopPropagation()}
            >
              {companionRdp && (
                <button
                  type="button"
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-blue-500/30 bg-background/90 px-1.5 text-[10px] font-semibold text-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-blue-500/15 hover:border-blue-500/50"
                  title="Open RDP in split pane"
                  onClick={(e) => {
                    e.stopPropagation();
                    onConnectRemoteDesktop?.(host, 'rdp', { splitFromSessionId: session.id });
                  }}
                >
                  <RdpProtocolIcon size={12} className="text-blue-500" />
                  <span>RDP</span>
                </button>
              )}
              {companionVnc && (
                <button
                  type="button"
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-teal-500/30 bg-background/90 px-1.5 text-[10px] font-semibold text-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-teal-500/15 hover:border-teal-500/50"
                  title="Open VNC in split pane"
                  onClick={(e) => {
                    e.stopPropagation();
                    onConnectRemoteDesktop?.(host, 'vnc', { splitFromSessionId: session.id });
                  }}
                >
                  <VncProtocolIcon size={12} className="text-teal-500" />
                  <span>VNC</span>
                </button>
              )}
            </div>
          )}
          <Terminal
        host={host}
        keys={keys}
        identities={identities}
        snippets={snippets}
        chainHosts={chainHosts}
        appearanceTheme={sessionAppearanceTheme}
        knownHosts={knownHosts}
        {...terminalInputProps}
        paneLayoutKey={paneLayoutKey}
        inWorkspace={keepsWorkspacePresentation}
        isResizing={isResizing}
        isFocusMode={layoutWorkspace?.viewMode === 'focus'}
        isPaneMagnified={isMagnified}
        fontFamilyId={terminalFontFamilyId}
        fontSize={fontSize}
        terminalTheme={terminalTheme}
        followAppTerminalTheme={followAppTerminalTheme}
        accentMode={accentMode}
        customAccent={customAccent}
        terminalSettings={terminalSettings}
        sessionId={session.id}
        workspaceId={session.workspaceId}
        restoreState={session.restoreState}
        vaultInitializedOverride={isVaultInitialized}
        pendingInitialCwd={session.pendingInitialCwd}
        shellType={session.shellType}
        lastCwd={session.lastCwd}
        restoreTerminalCwd={restoreTerminalCwd && sessionHostResolved}
        startupCommand={session.startupCommand}
        noAutoRun={session.noAutoRun}
        multiLineRunMode={session.multiLineRunMode}
        pendingScriptId={session.pendingScriptId}
        pendingScript={session.pendingScript}
        reuseConnectionFromSessionId={session.reuseConnectionFromSessionId}
        requireFreshConnection={session.requireFreshConnection}
        serialConfig={session.serialConfig}
        hotkeyScheme={hotkeyScheme}
        disableTerminalFontZoom={disableTerminalFontZoom}
        keyBindings={keyBindings}
        onHotkeyAction={onHotkeyAction}
        onTerminalFontSizeChange={handleTerminalFontSizeChange}
        onOpenSftp={onOpenSftp}
        onTerminalCwdChange={onTerminalCwdChange}
        onTerminalTitleChange={onTerminalTitleChange}
        onTerminalBell={onTerminalBell}
        onTerminalOutput={onTerminalOutput}
        onTerminalContextReaderChange={onTerminalContextReaderChange}
        onOpenScripts={onOpenScripts}
        onOpenHistory={onOpenHistory}
        onOpenTheme={onOpenTheme}
        onOpenSystem={handleOpenSystemForPane}
        onCloseSession={onCloseSession}
        onStatusChange={onStatusChange}
        onSessionExit={onSessionExit}
        onTerminalDataCapture={onTerminalDataCapture}
        onOsDetected={onOsDetected}
        onUpdateHost={onUpdateHost}
        onAddKnownHost={onAddKnownHost}
        onCommandExecuted={onCommandExecuted}
        onCommandSubmitted={onCommandSubmitted}
        onExpandToFocus={inActiveWorkspace && !isFocusMode ? handleExpandToFocus : undefined}
        onTogglePaneMagnification={inActiveWorkspace && (!isFocusMode || isMagnified) ? handleTogglePaneMagnification : undefined}
        onSplitHorizontal={onSplitSession ? splitHorizontalHandler : undefined}
        onSplitVertical={onSplitSession ? splitVerticalHandler : undefined}
        isBroadcastEnabled={broadcastEnabled}
        composeSendToAll={inActiveWorkspace ? undefined : composeSendToAll}
        onToggleComposeSendTarget={toggleComposeSendTarget}
        onToggleBroadcast={
          inActiveWorkspace
            ? workspaceBroadcastHandler
            : (canUseGlobalBroadcast ? onToggleGlobalBroadcast : undefined)
        }
        onToggleComposeBar={inActiveWorkspace ? onToggleWorkspaceComposeBar : undefined}
        isWorkspaceComposeBarOpen={inActiveWorkspace ? isComposeBarOpen : undefined}
        onBroadcastInput={onBroadcastInput}
        onBroadcastInterruptPriorityChange={onBroadcastInterruptPriorityChange}
        onSnippetExecutorChange={onSnippetExecutorChange}
        onProgrammaticCommandLogRewriteChange={onProgrammaticCommandLogRewriteChange}
        sessionLog={sessionLog}
        sshDebugLogEnabled={sshDebugLogEnabled}
        sudoAutofillPassword={sudoAutofillPassword}
        sudoAutofillCandidates={sudoAutofillCandidates}
        sessionDisplayName={sessionDisplayName}
        showSelectionAIAction={showSelectionAIAction}
        onAddSelectionToAI={onAddSelectionToAI}
        onRename={handleRename}
        onDetach={inActiveWorkspace ? handleDetach : undefined}
        onStartSessionDrag={inActiveWorkspace ? onStartSessionDrag : undefined}
        onEndSessionDrag={inActiveWorkspace ? onEndSessionDrag : undefined}
        onDetachPointerDown={inActiveWorkspace ? handleDetachPointerDown : undefined}
        onDetachDragStart={inActiveWorkspace ? handleDetachDragStart : undefined}
        onDetachDragEnd={inActiveWorkspace ? handleDetachDragEnd : undefined}
      />
        </>
      )}
      {magnifiedSurfaceBounds && (
        <div
          aria-hidden="true"
          data-section="pane-magnification-stroke"
          className="pointer-events-none absolute inset-0 z-50"
          style={{
            boxSizing: 'border-box',
            border: '1px solid hsl(var(--primary))',
            borderRadius: 'inherit',
          }}
        />
      )}
    </div>
  );
}, terminalPanePropsAreEqual);
TerminalPane.displayName = 'TerminalPane';

interface TerminalPanesHostProps {
  sessions: TerminalSession[];
  sessionHostsMap: Map<string, Host>;
  sessionChainHostsMap: Map<string, Host[]>;
  sessionSudoAutofillPasswordsMap: Map<string, string | undefined>;
  sessionSudoAutofillCandidatesMap: Map<
    string,
    import("../terminal/runtime/terminalSudoAutofill").SudoPasswordAutofillCandidate[] | undefined
  >;
  resolvedSessionHostIds: Set<string>;
  workspaceById: Map<string, Workspace>;
  workspaceRectsById: Map<string, Record<string, WorkspaceRect>>;
  isTerminalLayerVisible: boolean;
  magnifiedPane: { tabId: string; target: PaneMagnificationTarget } | null;
  onMagnifyTerminalPane: (tabId: string, sessionId: string) => void;
  onTerminalPaneInteraction: (tabId: string, sessionId: string) => void;
  workspaceFocusHandlersRef: React.MutableRefObject<Map<string, () => void>>;
  workspaceBroadcastHandlersRef: React.MutableRefObject<Map<string, () => void>>;
  splitHorizontalHandlersRef: React.MutableRefObject<Map<string, () => void>>;
  splitVerticalHandlersRef: React.MutableRefObject<Map<string, () => void>>;
  resolveSessionAppearance: (hostScope: TerminalAppearanceHostScope) => ResolvedAppearance;
  hostMap: Map<string, Host>;
  isVaultInitialized?: boolean;
  keys: SSHKey[];
  identities: Identity[];
  snippets: Snippet[];
  knownHosts: KnownHost[];
  terminalFontFamilyId: string;
  fontSize: number;
  terminalTheme: TerminalTheme;
  followAppTerminalTheme?: boolean;
  accentMode?: 'theme' | 'custom';
  customAccent?: string;
  terminalSettings?: TerminalSettings;
  hotkeyScheme?: 'disabled' | 'mac' | 'pc';
  disableTerminalFontZoom?: boolean;
  restoreTerminalCwd?: boolean;
  keyBindings?: KeyBinding[];
  isResizing: boolean;
  isComposeBarOpen: boolean;
  sessionLog?: { enabled: boolean; directory: string; format: "txt" | "raw" | "html"; timestampsEnabled?: boolean };
  sshDebugLogEnabled?: boolean;
  onHotkeyAction?: (action: string, event: KeyboardEvent) => void;
  onTerminalFontSizeChange?: TerminalPaneProps['onTerminalFontSizeChange'];
  onOpenSftp: TerminalPaneProps['onOpenSftp'];
  onTerminalCwdChange: TerminalPaneProps['onTerminalCwdChange'];
  onTerminalTitleChange?: TerminalPaneProps['onTerminalTitleChange'];
  onTerminalBell?: TerminalPaneProps['onTerminalBell'];
  onTerminalOutput?: TerminalPaneProps['onTerminalOutput'];
  onTerminalContextReaderChange?: TerminalPaneProps['onTerminalContextReaderChange'];
  onOpenScripts: () => void;
  onOpenHistory?: () => void;
  onOpenTheme: () => void;
  onOpenSystem?: () => void;
  onCloseSession: (sessionId: string) => void;
  onStatusChange: (sessionId: string, status: TerminalSession['status'], sftpHost?: Host) => void;
  onSessionExit: (sessionId: string, evt: TerminalSessionExitEvent) => void;
  onTerminalDataCapture?: (sessionId: string, data: string) => void | Promise<void>;
  onOsDetected: (hostId: string, distro: string) => void;
  onUpdateHost: (host: Host) => void;
  onAddKnownHost?: (knownHost: KnownHost) => void;
  onCommandExecuted?: (command: string, hostId: string, hostLabel: string, sessionId: string) => void;
  onCommandSubmitted?: (command: string, hostId: string, hostLabel: string, sessionId: string) => void;
  onSetWorkspaceFocusedSession?: (workspaceId: string, sessionId: string) => void;
  onSplitSession?: (sessionId: string, direction: SplitDirection) => void;
  onConnectRemoteDesktop?: (
    host: Host,
    protocol: RemoteDesktopProtocol,
    options?: { splitFromSessionId?: string },
  ) => string | null | void;
  onCopySessionToNewWindow?: (sessionId: string) => void;
  isBroadcastEnabled?: (workspaceId: string) => boolean;
  isComposeSendToAll?: (workspaceId: string) => boolean;
  isGlobalBroadcastEnabled?: boolean;
  isGlobalComposeSendToAll?: boolean;
  canUseGlobalBroadcast?: boolean;
  onToggleGlobalBroadcast?: () => void;
  onToggleGlobalComposeSendTarget?: () => void;
  onBroadcastInput: (
    data: string,
    sourceSessionId: string,
    options?: TerminalBroadcastInputOptions,
  ) => string[] | void;
  onToggleWorkspaceComposeBar: () => void;
  onBroadcastInterruptPriorityChange: (
    sessionId: string,
    prioritize: (() => void) | null,
  ) => void;
  onSnippetExecutorChange: (
    sessionId: string,
    executor: SnippetExecutor | null,
  ) => void;
  onProgrammaticCommandLogRewriteChange: TerminalPaneProps['onProgrammaticCommandLogRewriteChange'];
  onAddSelectionToAI?: (sessionId: string, selection: string) => void;
  onStartSessionRename?: (sessionId: string) => void;
  onRemoveSessionFromWorkspace?: TerminalPaneProps['onRemoveSessionFromWorkspace'];
  onReorderTabs?: (draggedId: string, targetId: string, position: 'before' | 'after', additionalTabIds?: readonly string[]) => void;
  onStartSessionDrag?: (sessionId: string) => void;
  onEndSessionDrag?: () => void;
  resolveWorkspaceDropHint?: TerminalPaneProps['resolveWorkspaceDropHint'];
  onWorkspaceDropHint?: TerminalPaneProps['onWorkspaceDropHint'];
  onMoveSessionInWorkspace?: TerminalPaneProps['onMoveSessionInWorkspace'];
  onDropWorkspacePane?: (sessionId: string, point: { clientX: number; clientY: number }) => void;
}

const terminalPanesHostPropsAreEqual = (
  prev: TerminalPanesHostProps,
  next: TerminalPanesHostProps,
): boolean => {
  // Ignore TopTabs-only presentation fields on sessions (dynamicTitle, coding CLI).
  if (!terminalPaneSessionsEqual(prev.sessions, next.sessions)) return false;
  if (prev.sessionHostsMap !== next.sessionHostsMap) return false;
  if (prev.sessionChainHostsMap !== next.sessionChainHostsMap) return false;
  if (prev.sessionSudoAutofillPasswordsMap !== next.sessionSudoAutofillPasswordsMap) return false;
  if (prev.sessionSudoAutofillCandidatesMap !== next.sessionSudoAutofillCandidatesMap) return false;
  if (prev.resolvedSessionHostIds !== next.resolvedSessionHostIds) return false;
  if (prev.workspaceById !== next.workspaceById) return false;
  if (prev.isTerminalLayerVisible !== next.isTerminalLayerVisible) return false;
  if (prev.magnifiedPane !== next.magnifiedPane) return false;
  if (prev.onMagnifyTerminalPane !== next.onMagnifyTerminalPane) return false;
  if (prev.onTerminalPaneInteraction !== next.onTerminalPaneInteraction) return false;
  if (prev.workspaceFocusHandlersRef !== next.workspaceFocusHandlersRef) return false;
  if (prev.workspaceBroadcastHandlersRef !== next.workspaceBroadcastHandlersRef) return false;
  if (prev.splitHorizontalHandlersRef !== next.splitHorizontalHandlersRef) return false;
  if (prev.splitVerticalHandlersRef !== next.splitVerticalHandlersRef) return false;
  if (prev.resolveSessionAppearance !== next.resolveSessionAppearance) return false;
  if (prev.hostMap !== next.hostMap) return false;
  if (prev.isVaultInitialized !== next.isVaultInitialized) return false;
  if (prev.keys !== next.keys) return false;
  if (prev.identities !== next.identities) return false;
  if (prev.snippets !== next.snippets) return false;
  if (prev.knownHosts !== next.knownHosts) return false;
  if (prev.terminalFontFamilyId !== next.terminalFontFamilyId) return false;
  if (prev.fontSize !== next.fontSize) return false;
  if (prev.terminalTheme !== next.terminalTheme) return false;
  if (prev.followAppTerminalTheme !== next.followAppTerminalTheme) return false;
  // accentMode / customAccent intentionally omitted — Terminal reads appearanceChromeStore.
  if (prev.terminalSettings !== next.terminalSettings) return false;
  if (prev.hotkeyScheme !== next.hotkeyScheme) return false;
  if (prev.disableTerminalFontZoom !== next.disableTerminalFontZoom) return false;
  if (prev.restoreTerminalCwd !== next.restoreTerminalCwd) return false;
  if (prev.keyBindings !== next.keyBindings) return false;
  if (prev.isResizing !== next.isResizing) return false;
  if (prev.isComposeBarOpen !== next.isComposeBarOpen) return false;
  if (prev.sessionLog !== next.sessionLog) return false;
  if (prev.sshDebugLogEnabled !== next.sshDebugLogEnabled) return false;
  if (prev.onHotkeyAction !== next.onHotkeyAction) return false;
  if (prev.onTerminalFontSizeChange !== next.onTerminalFontSizeChange) return false;
  if (prev.onOpenSftp !== next.onOpenSftp) return false;
  if (prev.onTerminalCwdChange !== next.onTerminalCwdChange) return false;
  if (prev.onTerminalTitleChange !== next.onTerminalTitleChange) return false;
  if (prev.onTerminalBell !== next.onTerminalBell) return false;
  if (prev.onTerminalOutput !== next.onTerminalOutput) return false;
  if (prev.onTerminalContextReaderChange !== next.onTerminalContextReaderChange) return false;
  if (prev.onOpenScripts !== next.onOpenScripts) return false;
  if (prev.onOpenHistory !== next.onOpenHistory) return false;
  if (prev.onOpenTheme !== next.onOpenTheme) return false;
  if (prev.onOpenSystem !== next.onOpenSystem) return false;
  if (prev.onCloseSession !== next.onCloseSession) return false;
  if (prev.onStatusChange !== next.onStatusChange) return false;
  if (prev.onSessionExit !== next.onSessionExit) return false;
  if (prev.onTerminalDataCapture !== next.onTerminalDataCapture) return false;
  if (prev.onOsDetected !== next.onOsDetected) return false;
  if (prev.onUpdateHost !== next.onUpdateHost) return false;
  if (prev.onAddKnownHost !== next.onAddKnownHost) return false;
  if (prev.onCommandExecuted !== next.onCommandExecuted) return false;
  if (prev.onCommandSubmitted !== next.onCommandSubmitted) return false;
  if (prev.onSetWorkspaceFocusedSession !== next.onSetWorkspaceFocusedSession) return false;
  if (prev.onSplitSession !== next.onSplitSession) return false;
  if (prev.onConnectRemoteDesktop !== next.onConnectRemoteDesktop) return false;
  if (prev.onCopySessionToNewWindow !== next.onCopySessionToNewWindow) return false;
  if (prev.isBroadcastEnabled !== next.isBroadcastEnabled) return false;
  if (prev.isComposeSendToAll !== next.isComposeSendToAll) return false;
  if (prev.isGlobalBroadcastEnabled !== next.isGlobalBroadcastEnabled) return false;
  if (prev.isGlobalComposeSendToAll !== next.isGlobalComposeSendToAll) return false;
  if (prev.canUseGlobalBroadcast !== next.canUseGlobalBroadcast) return false;
  if (prev.onToggleGlobalBroadcast !== next.onToggleGlobalBroadcast) return false;
  if (prev.onToggleGlobalComposeSendTarget !== next.onToggleGlobalComposeSendTarget) return false;
  if (prev.onBroadcastInput !== next.onBroadcastInput) return false;
  if (prev.onBroadcastInterruptPriorityChange !== next.onBroadcastInterruptPriorityChange) return false;
  if (prev.onToggleWorkspaceComposeBar !== next.onToggleWorkspaceComposeBar) return false;
  if (prev.onSnippetExecutorChange !== next.onSnippetExecutorChange) return false;
  if (prev.onProgrammaticCommandLogRewriteChange !== next.onProgrammaticCommandLogRewriteChange) return false;
  if (prev.onAddSelectionToAI !== next.onAddSelectionToAI) return false;
  if (prev.onStartSessionRename !== next.onStartSessionRename) return false;
  if (prev.onRemoveSessionFromWorkspace !== next.onRemoveSessionFromWorkspace) return false;
  if (prev.onReorderTabs !== next.onReorderTabs) return false;
  if (prev.onStartSessionDrag !== next.onStartSessionDrag) return false;
  if (prev.onEndSessionDrag !== next.onEndSessionDrag) return false;
  if (prev.resolveWorkspaceDropHint !== next.resolveWorkspaceDropHint) return false;
  if (prev.onWorkspaceDropHint !== next.onWorkspaceDropHint) return false;
  if (prev.onMoveSessionInWorkspace !== next.onMoveSessionInWorkspace) return false;
  if (prev.onDropWorkspacePane !== next.onDropWorkspacePane) return false;

  if (prev.workspaceRectsById === next.workspaceRectsById) return true;

  if (!resolveTerminalHibernateEnabled(next.terminalSettings)) {
    return prev.sessions.every((session) => workspaceRectsEqual(
      getPaneWorkspaceRect({ session, workspaceRectsById: prev.workspaceRectsById }),
      getPaneWorkspaceRect({ session, workspaceRectsById: next.workspaceRectsById }),
    ));
  }

  const activeTabId = activeTabStore.getActiveTabId();
  const activeWorkspace = activeTabId ? next.workspaceById.get(activeTabId) : undefined;

  return prev.sessions.every((session) => {
    const isLocalOrRemoteDesktop =
      next.sessionHostsMap.get(session.id)?.protocol === 'local'
      || isRemoteDesktopProtocol(session.protocol);
    const isInVisibleSplitWorkspace = activeWorkspace?.viewMode !== 'focus'
      && session.workspaceId === activeWorkspace?.id;
    if (!isLocalOrRemoteDesktop && !isInVisibleSplitWorkspace) return true;
    return workspaceRectsEqual(
      getPaneWorkspaceRect({ session, workspaceRectsById: prev.workspaceRectsById }),
      getPaneWorkspaceRect({ session, workspaceRectsById: next.workspaceRectsById }),
    );
  });
};

export const TerminalPanesHost: React.FC<TerminalPanesHostProps> = memo(({
  sessions,
  sessionHostsMap,
  sessionChainHostsMap,
  sessionSudoAutofillPasswordsMap,
  sessionSudoAutofillCandidatesMap,
  resolvedSessionHostIds,
  ...sharedProps
}) => {
  const [showSelectionAIAction] = useStoredBoolean(
    STORAGE_KEY_AI_SHOW_TERMINAL_SELECTION_ACTION,
    true,
  );

  return (
    <>
      {sessions.map((session) => {
        const host = sessionHostsMap.get(session.id);
        if (!host) return null;
        return (
          <TerminalPane
            key={session.id}
            session={session}
            host={host}
            sessionHostResolved={resolvedSessionHostIds.has(session.id)}
            chainHosts={sessionChainHostsMap.get(session.id)}
            sudoAutofillPassword={sessionSudoAutofillPasswordsMap.get(session.id)}
            sudoAutofillCandidates={sessionSudoAutofillCandidatesMap.get(session.id)}
            showSelectionAIAction={showSelectionAIAction}
            {...sharedProps}
          />
        );
      })}
    </>
  );
}, terminalPanesHostPropsAreEqual);
TerminalPanesHost.displayName = 'TerminalPanesHost';
