import type { RenderBlock } from "@codewide/renderers";
import type { GetTransferAccess } from "../../data/private-transfer";
import type { ThreadDetailDatabase } from "../../data/thread-detail-database-contract";
import type { ThreadSummaryDatabase } from "../../data/thread-summary-database";
import type { LoadTurnControls } from "../../data/turn-controls-types";
import { COMPLETE_STATIC_THREAD_HISTORY } from "../../data/use-thread-history-controller";
import type { WorkspaceResourceDatabase } from "../../data/workspace-resource-database";
import { ContentReviewComposer } from "../../rendering/ContentReviewHost";
import type { TurnChangedFile } from "../../rendering/turn-changes";
import type { TurnChangesTarget } from "../../rendering/TurnChangesContext";
import { useEvent } from "../../react/useEvent";
import { useAppVoiceInputRuntime, type AppVoiceInputRuntime } from "../../ui/VoiceInputRuntime";
import { subagentThreadListItem } from "../agents/agentSelection";
import { ComposerSubagentContextChip } from "../agents/ComposerSubagentContextChip";
import type { SubagentThreadView } from "../agents/subagentConversationContract";
import {
  useDocumentNavigation,
  useDocumentTransferAccess,
} from "../attachments/documentNavigation";
import {
  useChangeResourcePresentation,
  useChangesPreferences,
} from "../changes/changePresentation";
import { useChangesFeature } from "../changes/ChangesFeature";
import { ReadOnlyComposerContext } from "../composer/ReadOnlyComposerContext";
import type { ThreadListServer } from "../connections/connectionPresentation";
import { useReviewFeature } from "../review/ReviewFeature";
import { ComposerTerminalContextChip } from "../terminal/ComposerTerminalContextChip";
import { useTerminalActions } from "../terminal/terminalActions";
import { ConversationReadSurface } from "./ConversationReadSurface";
import { useConversationRouteNavigation } from "./conversationRouteNavigation";
import {
  useOverlayScrollOwnership,
  useOverlayScrollState,
} from "./timeline/overlayScrollOwnership";
import { usePaginationTrim, useTimelineViewportState } from "./timeline/timelineViewport";

/** Binds only the navigation, preview and terminal capabilities exposed by a read-only child. */
export type SubagentConversationProps = {
  details: ThreadDetailDatabase | null;
  fixUnsupportedBlock: ((block: RenderBlock) => Promise<void>) | undefined;
  getTransferAccess: GetTransferAccess | undefined;
  loadControls: LoadTurnControls | undefined;
  loadTurnChanges: ((target: TurnChangesTarget) => Promise<readonly TurnChangedFile[]>) | undefined;
  refresh: ((rootThreadId: string) => Promise<void>) | undefined;
  server: ThreadListServer | undefined;
  summaries: ThreadSummaryDatabase | null;
  view: SubagentThreadView;
  workspaceResources: WorkspaceResourceDatabase | null;
};

export function SubagentConversation({
  details,
  fixUnsupportedBlock,
  getTransferAccess,
  loadControls,
  loadTurnChanges,
  refresh,
  server,
  summaries,
  view,
  workspaceResources,
}: SubagentConversationProps) {
  const { compact, connectionId, onBack, onOpenSubagent, thread } = view;
  const threadListItem = subagentThreadListItem(view.summary, thread, connectionId);
  const routeNavigation = useConversationRouteNavigation();
  const scope = `${connectionId}\u0000${thread.id}`;
  const viewport = useTimelineViewportState(scope);
  const overlayState = useOverlayScrollState();
  const historyViewport = { ...COMPLETE_STATIC_THREAD_HISTORY, ...view.historyBounds };
  const pagination = usePaginationTrim({
    composerScope: scope,
    fullscreenScrollOwnership: overlayState.fullscreenScrollOwnership,
    historyViewport,
    paginationEdgeLockRef: viewport.paginationEdgeLockRef,
    paginationTrimTimerRef: viewport.paginationTrimTimerRef,
  });
  const overlay = useOverlayScrollOwnership(
    scope,
    overlayState.fullscreenScrollOwnership,
    pagination.cancelScheduledPaginationTrim,
  );
  const parentVoice = useAppVoiceInputRuntime();
  const appVoiceInputRuntime: AppVoiceInputRuntime = {
    controller: parentVoice?.controller ?? null,
    resources: parentVoice?.resources ?? null,
    scopePrefix: scope,
    thread,
  };
  const { changesPreferences, setChangesPreferences } = useChangesPreferences(scope);
  const { currentChangePresentation, currentThreadResources } = useChangeResourcePresentation(
    null,
    null,
    changesPreferences,
  );
  const getStableTransferAccess = useDocumentTransferAccess(getTransferAccess);
  // Read-only children have never admitted review uploads into a draft.
  const { openCodeDocument, presentTurnChanges } = useChangesFeature({
    appVoiceInputRuntime,
    attachCodeReview: async () => {
      await Promise.resolve();
      return false;
    },
    changesPreferences,
    currentChangePresentation,
    currentThreadResources,
    cwd: thread.cwd,
    getStableTransferAccess,
    onLoadThreadChangeDiff: undefined,
    onLoadThreadResources: undefined,
    onLoadTurnChanges: loadTurnChanges,
    remoteThread: thread,
    setChangesPreferences,
  });
  useReviewFeature({
    appVoiceInputRuntime,
    attachContentReview: async () => {
      await Promise.resolve();
      return null;
    },
    composerScope: scope,
    contentReviewAttachmentId: null,
    onStartVoiceTranscription: undefined,
    remoteThread: thread,
    voiceController: null,
  });
  const openTimelineDocument = useEvent(
    (request: Parameters<typeof routeNavigation.openDocument>[0]) => {
      if (request.kind === "text") {
        openCodeDocument(request);
        return;
      }
      routeNavigation.openDocument(request);
    },
  );
  const { openThreadDocumentLink } = useDocumentNavigation(
    connectionId,
    thread.cwd,
    getTransferAccess,
    getStableTransferAccess,
    undefined,
    openTimelineDocument,
  );
  const openChildren = useEvent(
    (
      children: Parameters<typeof routeNavigation.openAgents>[0]["summaries"],
      initialThreadId: string | null = null,
    ) => {
      // A nested workspace keeps the captured V1 catalog usable when its background refresh fails.
      void refresh?.(thread.id).catch(() => undefined);
      routeNavigation.openAgents({
        initialThreadId,
        parentLabel: threadListItem.title,
        parentThreadId: thread.id,
        summaries: children,
      });
    },
  );
  const presentTerminal = useEvent(() => {
    routeNavigation.openTerminal({ connectionId, cwd: thread.cwd, threadId: thread.id });
  });
  const { openTerminal } = useTerminalActions(connectionId, thread.id, thread.cwd, presentTerminal);
  return (
    <ConversationReadSurface
      appVoiceInputRuntime={appVoiceInputRuntime}
      compact={compact}
      footerContent={
        <ReadOnlyComposerContext
          connectionId={connectionId}
          loadControls={loadControls}
          notice="Subagent chats are read-only"
          thread={thread}
          workspaceResources={workspaceResources}
        >
          <ComposerTerminalContextChip
            connectionId={connectionId}
            onOpen={openTerminal}
            threadId={thread.id}
          />
          {details === null ? null : (
            <ComposerSubagentContextChip
              connectionId={connectionId}
              database={summaries}
              onOpen={(children) => {
                openChildren(children);
              }}
              parentThreadId={thread.id}
            />
          )}
        </ReadOnlyComposerContext>
      }
      getStableTransferAccess={getStableTransferAccess}
      getTransferAccess={getTransferAccess}
      headerSubtitle={view.parentBreadcrumb}
      historyViewport={historyViewport}
      onBack={onBack}
      onFixUnsupportedBlock={fixUnsupportedBlock}
      onOpenSubagentThread={onOpenSubagent}
      openCodeDocument={openTimelineDocument}
      openThreadDocumentLink={openThreadDocumentLink}
      overlay={overlay}
      overlayState={overlayState}
      pagination={pagination}
      presentTurnChanges={presentTurnChanges}
      remoteThread={thread}
      reviewContent={<ContentReviewComposer targetPrefix="agent-response:" />}
      server={server}
      thread={threadListItem}
      viewport={viewport}
    />
  );
}
