import type { RenderBlock } from "@codewide/renderers";
import { projectedTurnMetadata } from "@codewide/sync-client";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { LegendListRenderItemProps } from "@legendapp/list/react-native";
import type { ReactElement } from "react";
import { StyleSheet, View } from "react-native";
import { useEvent } from "../../../react/useEvent";
import { MarkdownLocalLinkProvider } from "../../../rendering/MarkdownLinkHandler";
import { SearchMessageFocus } from "../../../rendering/SearchMessageFocus";
import { TimelineDateSeparator } from "../../../rendering/TimelineDateSeparator";
import { PrivateImageAccessProvider } from "../../../rendering/use-private-image-uri";
import { colors, iconSize, spacing, typeScale } from "../../../theme";
import { RecoverableRenderBoundary } from "../../../ui/RecoverableRenderBoundary";
import { AppText as Text } from "../../../ui/Typography";
import { ThreadNavigationRowCommitBoundary } from "../../diagnostics/ThreadNavigationCommit";
import { OptimisticTurn } from "../turns/OptimisticTurn";
import { projectTurnPresentation } from "../turns/turnProjection";
import { formatTurnMeta } from "../turns/turnPresentation";
import { TurnTimelineItem } from "../turns/TurnTimelineItem";
import { TurnTargetContext } from "../turns/turnContexts";
import {
  VirtualizedTurnLeadItem,
  VirtualizedTurnTimelineItem,
} from "../turns/VirtualizedTurnTimelineItem";
import type { UseThreadTimelineProps } from "./ThreadTimeline.types";
import { timelineRowItem, type TimelineRow } from "./timelineRows";

export function useThreadTimeline(props: UseThreadTimelineProps) {
  const requestPrompt = props.requestPrompt?.node ?? null;
  const renderTimelineItem = ({ item: timelineRow }: LegendListRenderItemProps<TimelineRow>) => {
    if (timelineRow.kind === "historyBeginning") {
      return (
        <Text
          nativeID="codewide-reading-row:history-start"
          style={styles.historyBeginning}
          testID="history-beginning"
        >
          You’re at the beginning of this conversation
        </Text>
      );
    }
    const item = timelineRowItem(timelineRow);
    const boundaryKey =
      timelineRow.kind === "turnSlice" || timelineRow.kind === "turnLead"
        ? timelineRow.key
        : item.kind === "turn" || item.kind === "meta"
          ? item.key
          : `${item.scope}\u0000${item.id}`;
    const boundaryContext =
      item.kind === "turn"
        ? `Thread: ${item.threadId}\nTurn: ${item.id}`
        : `Timeline item: ${boundaryKey}`;
    const usage = item.kind === "turn" ? (projectedTurnMetadata(item.turn)?.usage ?? null) : null;
    const dateLabels = props.timelineDateLabels.get(item);
    const startsTurn =
      timelineRow.kind === "turnLead" ||
      (timelineRow.kind === "turnSlice" &&
        !timelineRow.followsLead &&
        (timelineRow.placement === "start" || timelineRow.placement === "single"));
    const dateLabel = startsTurn ? (dateLabels?.before ?? null) : null;
    const virtualizedSearchFocus =
      timelineRow.kind === "turnSlice" &&
      props.searchWindow !== null &&
      timelineRow.item.id === props.searchWindow.target.hit.turnId
        ? { itemId: props.searchWindow.messageItemId }
        : null;
    const virtualizedPresentation =
      timelineRow.kind === "turnSlice" || timelineRow.kind === "turnLead"
        ? projectTurnPresentation(
            timelineRow.item,
            virtualizedSearchFocus,
            props.onFork !== undefined,
            timelineRow.item.turn.status === "inProgress" && props.requestPrompt !== null,
          )
        : null;
    const ownsUnreadVisibility =
      timelineRow.kind === "turnSlice" &&
      timelineRow.item.id === props.latestUnreadAgentTurnId &&
      (timelineRow.placement === "start" || timelineRow.placement === "single");
    const row = (
      // The virtualized row owns one stable document identity. Recycling is off,
      // so leaving the render window unmounts this subtree instead of rebinding
      // its markdown/activity state to a different turn.
      <SearchMessageFocus.Provider
        key={boundaryKey}
        value={
          props.searchWindow !== null &&
          item.kind === "turn" &&
          item.id === props.searchWindow.target.hit.turnId
            ? {
                itemId: props.searchWindow.messageItemId,
                onLayout: props.focusSearchMessage,
                query: props.searchWindow.query,
              }
            : null
        }
      >
        <View nativeID={`codewide-reading-row:${boundaryKey}`} style={styles.timelineRow}>
          {dateLabel === null ? null : <TimelineDateSeparator label={dateLabel} />}
          <RecoverableRenderBoundary
            context={boundaryContext}
            key={boundaryKey}
            label="Conversation item"
            resetKey={boundaryKey}
            scope="bubble"
          >
            <View style={[styles.timelineItem, !props.timelineCompact && styles.timelineItemWide]}>
              {item.kind === "turn" && timelineRow.kind === "item" && (
                <TurnTimelineItem
                  agentDateLabel={dateLabels?.agent ?? null}
                  animateLiveUpdates={props.animateLiveUpdates}
                  compact={props.timelineCompact}
                  forceExpanded={props.threadSearchActive}
                  requestPrompt={item.turn.status === "inProgress" ? requestPrompt : null}
                  turn={item}
                  usage={usage}
                  {...(props.getTransferAccess === undefined
                    ? {}
                    : { getTransferAccess: props.getStableTransferAccess })}
                  {...(props.onFixUnsupportedBlock === undefined
                    ? {}
                    : { onFixUnsupportedBlock: props.fixUnsupportedBlock })}
                  {...(props.onFork === undefined
                    ? {}
                    : { onForkThroughTurn: props.forkThroughTurn })}
                  {...(props.onLoadTurnItems === undefined
                    ? {}
                    : { onLoadItems: props.loadStableTurnItems })}
                  {...(item.id === props.latestUnreadAgentTurnId
                    ? {
                        latestAgentRef: props.setLatestUnreadAgentNode,
                        onLatestAgentLayout: props.scheduleUnreadAgentVisibilityCheck,
                      }
                    : {})}
                />
              )}
              {timelineRow.kind === "turnLead" && virtualizedPresentation !== null && (
                <VirtualizedTurnLeadItem
                  notifications={timelineRow.notifications}
                  presentation={virtualizedPresentation}
                  turn={timelineRow.item}
                  {...(props.getTransferAccess === undefined
                    ? {}
                    : { getTransferAccess: props.getStableTransferAccess })}
                  {...(props.onFixUnsupportedBlock === undefined
                    ? {}
                    : { onFixUnsupportedBlock: props.fixUnsupportedBlock })}
                />
              )}
              {timelineRow.kind === "turnSlice" && virtualizedPresentation !== null && (
                <VirtualizedTurnTimelineItem
                  agentDateLabel={dateLabels?.agent ?? null}
                  animateLiveUpdates={props.animateLiveUpdates}
                  compact={props.timelineCompact}
                  followsLead={timelineRow.followsLead}
                  forceExpanded={props.threadSearchActive}
                  parts={timelineRow.parts}
                  placement={timelineRow.placement}
                  presentation={virtualizedPresentation}
                  requestPrompt={
                    timelineRow.item.turn.status === "inProgress" ? requestPrompt : null
                  }
                  trailingTasks={timelineRow.trailingTasks}
                  turn={timelineRow.item}
                  usage={usage}
                  {...(props.getTransferAccess === undefined
                    ? {}
                    : { getTransferAccess: props.getStableTransferAccess })}
                  {...(props.onFixUnsupportedBlock === undefined
                    ? {}
                    : { onFixUnsupportedBlock: props.fixUnsupportedBlock })}
                  {...(props.onFork === undefined
                    ? {}
                    : { onForkThroughTurn: props.forkThroughTurn })}
                  {...(props.onLoadTurnItems === undefined
                    ? {}
                    : { onLoadItems: props.loadStableTurnItems })}
                  {...(ownsUnreadVisibility
                    ? {
                        latestAgentRef: props.setLatestUnreadAgentNode,
                        onLatestAgentLayout: props.scheduleUnreadAgentVisibilityCheck,
                      }
                    : {})}
                />
              )}
              {item.kind === "optimistic" && (
                <OptimisticTurn
                  item={item}
                  {...(props.onRetryFailedMessage === undefined
                    ? {}
                    : { onRetry: props.onRetryFailedMessage })}
                  {...(props.getTransferAccess === undefined
                    ? {}
                    : { getTransferAccess: props.getTransferAccess })}
                />
              )}
              {item.kind === "meta" && (
                <View style={styles.turnMeta}>
                  <Ionicons
                    color={
                      item.status === "failed"
                        ? colors.red
                        : item.status === "inProgress"
                          ? colors.amber
                          : colors.green
                    }
                    name={
                      item.status === "failed"
                        ? "close"
                        : item.status === "interrupted"
                          ? "stop"
                          : item.status === "inProgress"
                            ? // WHY: in-progress turn status glyph, not a menu trigger.
                              // oxlint-disable-next-line codewide-v1/overflow-menu-trigger
                              "ellipsis-horizontal"
                            : "checkmark"
                    }
                    size={iconSize.inline}
                  />
                  <Text style={styles.turnMetaText}>
                    {formatTurnMeta(item.status, item.durationMs, item.completedAt)}
                  </Text>
                </View>
              )}
            </View>
          </RecoverableRenderBoundary>
        </View>
      </SearchMessageFocus.Provider>
    );
    const targetedRow =
      item.kind === "turn" ? (
        <TurnTargetContext.Provider
          value={{
            connectionId: item.connectionId,
            threadId: item.threadId,
            turnId: item.id,
          }}
        >
          {row}
        </TurnTargetContext.Provider>
      ) : (
        row
      );
    const ownsNavigationCommit =
      item.kind === "turn" &&
      (timelineRow.kind === "item" ||
        timelineRow.kind === "turnLead" ||
        (!timelineRow.followsLead &&
          (timelineRow.placement === "start" || timelineRow.placement === "single")));
    return ownsNavigationCommit ? (
      <ThreadNavigationRowCommitBoundary
        connectionId={item.connectionId}
        rowKey={item.key}
        threadId={item.threadId}
      >
        {targetedRow}
      </ThreadNavigationRowCommitBoundary>
    ) : (
      targetedRow
    );
  };
  // Inputs of `renderTimelineItem` that no row object carries; the list re-renders rows when it changes.
  const renderTimelineItemRevision = props.requestPrompt?.revision ?? "";
  function withTimelineResources(list: ReactElement): ReactElement {
    return (
      <MarkdownLocalLinkProvider onOpen={props.openThreadDocumentLink}>
        <PrivateImageAccessProvider
          scope={props.composerScope}
          {...(props.getTransferAccess === undefined
            ? {}
            : { getAccess: props.getStableTransferAccess })}
        >
          {list}
        </PrivateImageAccessProvider>
      </MarkdownLocalLinkProvider>
    );
  }
  return { renderTimelineItem, renderTimelineItemRevision, withTimelineResources };
}

const styles = StyleSheet.create({
  historyBeginning: {
    color: colors.textDim,
    ...typeScale.caption,
    paddingVertical: spacing.md,
    textAlign: "center",
  },
  timelineItem: {
    alignSelf: "center",
    maxWidth: 880,
    width: "100%",
  },
  timelineItemWide: { alignSelf: "flex-start" },
  timelineRow: { width: "100%" },
  turnMeta: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.xxs,
    paddingHorizontal: spacing.xxs,
    paddingVertical: spacing.optical,
  },
  turnMetaText: {
    color: colors.textMuted,
    ...typeScale.caption,
  },
});

export function useThreadTimelineActions(
  onFixUnsupportedBlock: ((block: RenderBlock) => Promise<void>) | undefined,
  /** Opens the conversation's "Fork" sheet for a fork through `turnId`; absent without a fork. */
  openForkThroughTurn: ((turnId: string) => void) | undefined,
  onLoadTurnItems: ((turnId: string) => Promise<void>) | undefined,
) {
  const fixUnsupportedBlock = useEvent(async (block: RenderBlock) => {
    if (onFixUnsupportedBlock === undefined) {
      throw new Error("Renderer repair is unavailable");
    }
    await onFixUnsupportedBlock(block);
  });
  const forkThroughTurn = useEvent((turnId: string) => {
    if (openForkThroughTurn === undefined) {
      throw new Error("Thread fork is unavailable");
    }
    openForkThroughTurn(turnId);
  });
  const loadStableTurnItems = useEvent(async (turnId: string) => {
    if (onLoadTurnItems === undefined) {
      throw new Error("Turn activity is unavailable");
    }
    await onLoadTurnItems(turnId);
  });

  return { fixUnsupportedBlock, forkThroughTurn, loadStableTurnItems };
}
