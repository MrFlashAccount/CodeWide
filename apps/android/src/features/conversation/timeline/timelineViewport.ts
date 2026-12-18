import { observable } from "@legendapp/state";
import { useRef, useState } from "react";
import type { View } from "react-native";
import type { ThreadTimelineListRef } from "../../../rendering/ThreadTimelineList";
import { useEvent } from "../../../react/useEvent";
import { conversationComposerDockMinHeight } from "../../../ui/conversation-chrome-layout";
import {
  useConversationCleanup,
  useConversationRef,
  useConversationState,
} from "../../../ui/use-conversation-scope";
import { useTimelineJumpVisibility } from "./timelineJumpVisibility";

type BottomChromeMeasurement =
  | { readonly status: "pending" }
  | { readonly height: number; readonly status: "measured" };

export function useTimelineViewportState(composerScope: string) {
  const jumpVisibility = useTimelineJumpVisibility(composerScope);
  const scrollOffsetRef = useConversationRef(composerScope, () => 0);

  const timelineViewportHeightRef = useConversationRef(composerScope, () => 0);

  const timelineContentHeightRef = useConversationRef(composerScope, () => 0);

  const timelineViewportRef = useRef<View | null>(null);

  const lastTimelineOffsetYRef = useConversationRef<number | null>(composerScope, () => null);

  const scrollGestureStartedAtRef = useConversationRef<number | null>(composerScope, () => null);

  // A bounded range replacement can make LegendList briefly report the
  // opposite edge while MVCP restores the retained item. Keep the first edge
  // reached by a gesture authoritative until the next drag; the list still
  // decides when to load, but one gesture cannot page forward and immediately
  // page backward to the range it just evicted.
  const paginationEdgeLockRef = useConversationRef<"older" | "newer" | null>(
    composerScope,
    () => null,
  );

  const paginationTrimTimerRef = useConversationRef<ReturnType<typeof setTimeout> | null>(
    composerScope,
    () => null,
  );

  const timelineRef = useRef<ThreadTimelineListRef>(null);

  const [bottomChromeMeasurement, setBottomChromeMeasurement] = useState<BottomChromeMeasurement>({
    status: "pending",
  });
  const bottomChromeHeight =
    bottomChromeMeasurement.status === "measured"
      ? bottomChromeMeasurement.height
      : conversationComposerDockMinHeight;
  const bottomChromeMeasured = bottomChromeMeasurement.status === "measured";
  const reportBottomChromeHeight = useEvent((height: number) => {
    const nextHeight = Math.max(0, Math.ceil(height));
    setBottomChromeMeasurement((current) =>
      current.status === "measured" && Math.abs(current.height - nextHeight) < 1
        ? current
        : { height: nextHeight, status: "measured" },
    );
  });

  const [timelineDidLoad, setTimelineDidLoad] = useConversationState(composerScope, () => false);

  const [gestureActive$] = useConversationState(composerScope, () => observable(false));
  return {
    bottomChromeHeight,
    bottomChromeMeasured,
    gestureActive$,
    jumpVisibility,
    lastTimelineOffsetYRef,
    paginationEdgeLockRef,
    paginationTrimTimerRef,
    reportBottomChromeHeight,
    scrollGestureStartedAtRef,
    scrollOffsetRef,
    setTimelineDidLoad,
    timelineContentHeightRef,
    timelineDidLoad,
    timelineRef,
    timelineViewportHeightRef,
    timelineViewportRef,
  };
}

import type { VisibleHistoryTurns } from "../../../data/thread-pagination";
import { recordThreadHistoryTelemetry } from "../../../data/thread-history-telemetry";
import type { ThreadHistoryViewport } from "../../../data/use-thread-history-controller";
import type { createFullscreenScrollOwnership } from "../../../ui/fullscreen-scroll-ownership";
import type { TimelineItem } from "./timelineTypes";
const HISTORY_SCROLL_IDLE_MS = 750;

export function usePaginationTrim({
  composerScope,
  fullscreenScrollOwnership,
  historyViewport,
  paginationEdgeLockRef,
  paginationTrimTimerRef,
}: Pick<
  ReturnType<typeof useTimelineViewportState>,
  "paginationTrimTimerRef" | "paginationEdgeLockRef"
> & {
  composerScope: string;
  fullscreenScrollOwnership: ReturnType<typeof createFullscreenScrollOwnership>;
  historyViewport: ThreadHistoryViewport;
}) {
  const trimPendingRef = useConversationRef(composerScope, () => false);
  const trimControllerRef = useConversationRef<AbortController | null>(composerScope, () => null);
  useConversationCleanup(composerScope, () => trimControllerRef.current?.abort());
  const cancelScheduledPaginationTrim = useEvent(() => {
    trimControllerRef.current?.abort();
    trimControllerRef.current = null;
    if (paginationTrimTimerRef.current === null) {
      return;
    }
    clearTimeout(paginationTrimTimerRef.current);
    paginationTrimTimerRef.current = null;
  });

  const schedulePaginationWindowTrim = useEvent((readVisible: () => VisibleHistoryTurns | null) => {
    cancelScheduledPaginationTrim();
    if (paginationEdgeLockRef.current !== null) {
      trimPendingRef.current = true;
    }
    if (!trimPendingRef.current) {
      return;
    }
    // Consecutive flings form one reading gesture. The direction lock resets per drag,
    // but the obligation to release the pages survives until the reader settles.
    paginationTrimTimerRef.current = setTimeout(() => {
      paginationTrimTimerRef.current = null;
      if (fullscreenScrollOwnership.isCovered()) {
        return;
      }
      const visible = readVisible();
      if (visible === null) {
        return;
      }
      const controller = new AbortController();
      trimControllerRef.current = controller;
      void historyViewport
        .trimAfterGesture({ signal: controller.signal, visible })
        .then(() => {
          if (!controller.signal.aborted) {
            trimPendingRef.current = false;
          }
        })
        .catch(() => undefined);
    }, HISTORY_SCROLL_IDLE_MS);
  });
  return { cancelScheduledPaginationTrim, schedulePaginationWindowTrim };
}

export function useTimelineViewportActions({
  displayedTimeline,
  draftConnectionId,
  draftThreadId,
  firstVisibleHistoryAnchorRef,
  fullscreenScrollOwnership,
  historyViewport,
  lastTimelineOffsetYRef,
  paginationEdgeLockRef,
  scrollOffsetRef,
  threadSearchActive,
  timeline,
  timelineContentHeightRef,
  timelineViewportHeightRef,
}: Pick<
  ReturnType<typeof useTimelineViewportState>,
  | "scrollOffsetRef"
  | "lastTimelineOffsetYRef"
  | "paginationEdgeLockRef"
  | "timelineViewportHeightRef"
  | "timelineContentHeightRef"
> & {
  firstVisibleHistoryAnchorRef: import("react").RefObject<string | null>;
} & {
  displayedTimeline: TimelineItem[];
  draftConnectionId: string | null;
  draftThreadId: string | null;
  fullscreenScrollOwnership: ReturnType<typeof createFullscreenScrollOwnership>;
  historyViewport: ThreadHistoryViewport;
  threadSearchActive: boolean;
  timeline: TimelineItem[];
}) {
  const reportHistoryViewport = useEvent(() => {
    if (threadSearchActive || fullscreenScrollOwnership.isCovered()) {
      return;
    }
    void historyViewport
      .reportViewport(timelineViewportHeightRef.current, timelineContentHeightRef.current)
      .catch(() => undefined);
  });
  const onTimelineFirstVisibleItemChanged = useEvent(
    ({ index, item }: { index: number; item: TimelineItem; key: string }) => {
      if (fullscreenScrollOwnership.isCovered()) {
        return;
      }
      let anchor = item.kind === "turn" ? item : null;
      for (let next = index + 1; anchor === null && next < timeline.length; next += 1) {
        const candidate = timeline[next];
        if (candidate?.kind === "turn") {
          anchor = candidate;
        }
      }
      firstVisibleHistoryAnchorRef.current = anchor?.id ?? null;
      reportHistoryViewport();
    },
  );

  const loadOlderAtTimelineStart = useEvent(() => {
    if (fullscreenScrollOwnership.isCovered() || historyViewport.containsBeginning) {
      return;
    }
    const oppositeEdge = paginationEdgeLockRef.current === "newer";
    if (!oppositeEdge) {
      paginationEdgeLockRef.current = "older";
    }
    if (draftConnectionId !== null && draftThreadId !== null) {
      recordThreadHistoryTelemetry(draftConnectionId, draftThreadId, "chat.scroll.edge_reached", {
        ...(firstVisibleHistoryAnchorRef.current === null
          ? {}
          : { turnId: firstVisibleHistoryAnchorRef.current }),
        tags: {
          direction: "older",
          outcome: threadSearchActive
            ? "ignored_search"
            : oppositeEdge
              ? "ignored_opposite_edge"
              : "requested",
          status: historyViewport.readStatus(),
        },
        values: {
          distanceFromEndPx: scrollOffsetRef.current,
          itemCount: displayedTimeline.length,
          offsetY: lastTimelineOffsetYRef.current ?? 0,
        },
      });
    }
    if (threadSearchActive || oppositeEdge) {
      return;
    }
    void historyViewport.loadOlder().catch(() => undefined);
  });

  const loadNewerAtTimelineEnd = useEvent(() => {
    if (fullscreenScrollOwnership.isCovered() || historyViewport.containsLatest) {
      return;
    }
    const oppositeEdge = paginationEdgeLockRef.current === "older";
    if (!oppositeEdge) {
      paginationEdgeLockRef.current = "newer";
    }
    if (draftConnectionId !== null && draftThreadId !== null) {
      recordThreadHistoryTelemetry(draftConnectionId, draftThreadId, "chat.scroll.edge_reached", {
        ...(firstVisibleHistoryAnchorRef.current === null
          ? {}
          : { turnId: firstVisibleHistoryAnchorRef.current }),
        tags: {
          direction: "newer",
          outcome: threadSearchActive
            ? "ignored_search"
            : oppositeEdge
              ? "ignored_opposite_edge"
              : "requested",
          status: historyViewport.readStatus(),
        },
        values: {
          distanceFromEndPx: scrollOffsetRef.current,
          itemCount: displayedTimeline.length,
          offsetY: lastTimelineOffsetYRef.current ?? 0,
        },
      });
    }
    if (threadSearchActive || oppositeEdge) {
      return;
    }
    void historyViewport.loadNewer().catch(() => undefined);
  });
  return {
    loadNewerAtTimelineEnd,
    loadOlderAtTimelineStart,
    onTimelineFirstVisibleItemChanged,
    reportHistoryViewport,
  };
}

export function useConversationPaneGeometry() {
  const [narrowConversationPane, setNarrowConversationPane] = useState(false);

  const [conversationPaneHeight, setConversationPaneHeight] = useState(0);
  return {
    conversationPaneHeight,
    narrowConversationPane,
    setConversationPaneHeight,
    setNarrowConversationPane,
  };
}
