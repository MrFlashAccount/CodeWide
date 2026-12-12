import { act, renderHook } from "@testing-library/react-native";
import {
  COMPLETE_STATIC_THREAD_HISTORY,
  useThreadHistoryController,
  type ThreadHistoryViewport,
} from "../src/data/use-thread-history-controller";
import {
  useHistoryAnchorActions,
  useHistoryAnchorState,
  useTimelineCleanup,
} from "../src/features/conversation/timeline/historyAnchor";
import { useTimelineSearchState } from "../src/features/conversation/timeline/timelineSearch";
import {
  usePaginationTrim,
  useTimelineViewportActions,
  useTimelineViewportState,
} from "../src/features/conversation/timeline/timelineViewport";
import { useUnreadReceiptState } from "../src/features/conversation/timeline/unreadReceipt";
import { createFullscreenScrollOwnership } from "../src/ui/fullscreen-scroll-ownership";

const saveOffset = jest.fn(async () => undefined);
const dismissScope = jest.fn();
const loadNewer = jest.fn(async () => undefined);
const loadOlder = jest.fn(async () => undefined);
const readVisibleTurns = () => ({ firstTurnId: "first-visible", lastTurnId: "last-visible" });
const trimAfterGesture = jest.fn(async () => undefined);
const overlayOwnership = createFullscreenScrollOwnership(() => undefined);
const markThreadReadOnOpen = jest.fn();
const historyViewport = {
  ...COMPLETE_STATIC_THREAD_HISTORY,
  loadNewer,
  loadOlder,
  trimAfterGesture,
};

function useTimelineSession(
  scope: string,
  selectedHistoryViewport: ThreadHistoryViewport = historyViewport,
) {
  const anchor = useHistoryAnchorState(scope, "server", scope, saveOffset);
  const viewport = useTimelineViewportState(scope);
  const search = useTimelineSearchState(scope, null);
  const unread = useUnreadReceiptState(scope);
  const actions = useHistoryAnchorActions({
    ...anchor,
    ...viewport,
    acknowledgeUnreadReceipt: () => undefined,
    draftConnectionId: "server",
    draftThreadId: scope,
    latestUnreadReceiptKey: null,
    markThreadReadOnOpen,
    saveScrollOffset: saveOffset,
    timeline: [],
  });
  const trim = usePaginationTrim({
    composerScope: scope,
    fullscreenScrollOwnership: overlayOwnership,
    historyViewport: selectedHistoryViewport,
    paginationEdgeLockRef: viewport.paginationEdgeLockRef,
    paginationTrimTimerRef: viewport.paginationTrimTimerRef,
  });
  const pagingActions = useTimelineViewportActions({
    displayedTimeline: [],
    draftConnectionId: null,
    draftThreadId: null,
    firstVisibleHistoryAnchorRef: anchor.firstVisibleHistoryAnchorRef,
    fullscreenScrollOwnership: overlayOwnership,
    historyViewport: selectedHistoryViewport,
    lastTimelineOffsetYRef: viewport.lastTimelineOffsetYRef,
    paginationEdgeLockRef: viewport.paginationEdgeLockRef,
    scrollOffsetRef: viewport.scrollOffsetRef,
    threadSearchActive: false,
    timeline: [],
    timelineContentHeightRef: viewport.timelineContentHeightRef,
    timelineViewportHeightRef: viewport.timelineViewportHeightRef,
  });
  useTimelineCleanup({
    composerScope: scope,
    fullscreenOverlay: { dismissScope },
    latestUnreadAgentRef: unread.latestUnreadAgentRef,
    mountedConversationScopeRef: anchor.mountedConversationScopeRef,
    paginationTrimTimerRef: viewport.paginationTrimTimerRef,
    scrollOffsetRef: viewport.scrollOffsetRef,
    scrollSaveTimerRef: anchor.scrollSaveTimerRef,
    timelineIndexRetryTimerRef: search.timelineIndexRetryTimerRef,
    unreadVisibilityFrameRef: unread.unreadVisibilityFrameRef,
  });
  return { actions, anchor, pagingActions, trim, viewport };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});
afterEach(() => {
  jest.useRealTimers();
});

it("flushes the outgoing offset to its own thread and cancels its deferred trim", () => {
  const hook = renderHook((scope: string) => useTimelineSession(scope), { initialProps: "first" });
  act(() => {
    hook.result.current.actions.persistTimelineOffset(190);
    hook.result.current.viewport.paginationEdgeLockRef.current = "older";
    hook.result.current.trim.schedulePaginationWindowTrim(readVisibleTurns);
  });
  hook.rerender("second");
  expect(saveOffset).toHaveBeenCalledWith("server", "first", 190, null, null);
  expect(dismissScope).toHaveBeenCalledWith("first");
  act(() => {
    jest.runOnlyPendingTimers();
  });
  expect(trimAfterGesture).not.toHaveBeenCalled();
  expect(saveOffset).toHaveBeenCalledTimes(1);
  expect(hook.result.current.viewport.scrollOffsetRef.current).toBe(0);
});

it("settles a slow drag once, retaining its edge until the next gesture", () => {
  const hook = renderHook(() => useTimelineSession("first"));
  act(() => {
    hook.result.current.viewport.paginationEdgeLockRef.current = "older";
    hook.result.current.trim.schedulePaginationWindowTrim(readVisibleTurns);
    jest.runOnlyPendingTimers();
  });
  expect(trimAfterGesture).toHaveBeenCalledWith(
    expect.objectContaining({ visible: readVisibleTurns() }),
  );
  expect(hook.result.current.viewport.paginationEdgeLockRef.current).toBe("older");
  act(() => {
    overlayOwnership.willOpen("overlay");
    hook.result.current.viewport.paginationEdgeLockRef.current = "newer";
    hook.result.current.trim.schedulePaginationWindowTrim(readVisibleTurns);
    jest.runOnlyPendingTimers();
  });
  expect(trimAfterGesture).toHaveBeenCalledTimes(1);
  overlayOwnership.didClose("overlay");
});

it("keeps a pending trim across flings and reads the final visible turns only at rest", () => {
  const hook = renderHook(() => useTimelineSession("return-from-history"));
  const stale = jest.fn(readVisibleTurns);
  const settled = jest.fn(() => ({ firstTurnId: "turn-32", lastTurnId: "turn-35" }));
  act(() => {
    hook.result.current.viewport.paginationEdgeLockRef.current = "older";
    hook.result.current.trim.schedulePaginationWindowTrim(stale);
    const pauseBetweenFlingsMs = 200;
    jest.advanceTimersByTime(pauseBetweenFlingsMs);
    hook.result.current.trim.cancelScheduledPaginationTrim();
    hook.result.current.viewport.paginationEdgeLockRef.current = null;
    hook.result.current.trim.schedulePaginationWindowTrim(settled);
    jest.runOnlyPendingTimers();
  });
  expect(stale).not.toHaveBeenCalled();
  expect(settled).toHaveBeenCalledTimes(1);
  expect(trimAfterGesture).toHaveBeenCalledTimes(1);
  expect(trimAfterGesture).toHaveBeenCalledWith(
    expect.objectContaining({ visible: { firstTurnId: "turn-32", lastTurnId: "turn-35" } }),
  );
});

it("ignores the transient opposite edge while a trimmed window settles", () => {
  const selectedHistoryViewport = {
    ...historyViewport,
    containsBeginning: false,
    containsLatest: false,
  };
  const hook = renderHook(() => useTimelineSession("sliding-window", selectedHistoryViewport));
  act(() => {
    hook.result.current.viewport.paginationEdgeLockRef.current = "newer";
    hook.result.current.trim.schedulePaginationWindowTrim(readVisibleTurns);
    jest.runOnlyPendingTimers();
    hook.result.current.pagingActions.loadOlderAtTimelineStart();
  });

  expect(trimAfterGesture).toHaveBeenCalledWith(
    expect.objectContaining({ visible: readVisibleTurns() }),
  );
  expect(loadOlder).not.toHaveBeenCalled();
  expect(hook.result.current.viewport.paginationEdgeLockRef.current).toBe("newer");
});

it("keeps genuine older paging authoritative for the gesture", () => {
  const selectedHistoryViewport = {
    ...historyViewport,
    containsBeginning: false,
    containsLatest: false,
  };
  const hook = renderHook(() => useTimelineSession("older-page", selectedHistoryViewport));

  act(() => {
    hook.result.current.pagingActions.loadOlderAtTimelineStart();
  });
  expect(loadOlder).toHaveBeenCalledTimes(1);
  expect(hook.result.current.viewport.paginationEdgeLockRef.current).toBe("older");

  act(() => {
    hook.result.current.pagingActions.loadNewerAtTimelineEnd();
  });
  expect(loadNewer).not.toHaveBeenCalled();
});

it("does not let a reached beginning block newer history in the same gesture", () => {
  const selectedHistoryViewport = {
    ...historyViewport,
    containsBeginning: true,
    containsLatest: false,
  };
  const hook = renderHook(() => useTimelineSession("at-beginning", selectedHistoryViewport));

  act(() => {
    hook.result.current.pagingActions.loadOlderAtTimelineStart();
  });
  expect(loadOlder).not.toHaveBeenCalled();
  expect(hook.result.current.viewport.paginationEdgeLockRef.current).toBeNull();

  act(() => {
    hook.result.current.pagingActions.loadNewerAtTimelineEnd();
  });
  expect(loadNewer).toHaveBeenCalledTimes(1);
  expect(hook.result.current.viewport.paginationEdgeLockRef.current).toBe("newer");

  act(() => {
    hook.result.current.trim.schedulePaginationWindowTrim(readVisibleTurns);
    jest.runOnlyPendingTimers();
  });
  expect(trimAfterGesture).toHaveBeenCalledWith(
    expect.objectContaining({ visible: readVisibleTurns() }),
  );
});

it("keeps the window intact when a drag pushes past the latest message", () => {
  const hook = renderHook(() =>
    useTimelineSession("at-end", { ...historyViewport, containsBeginning: false }),
  );
  act(() => {
    hook.result.current.pagingActions.loadNewerAtTimelineEnd();
    hook.result.current.trim.schedulePaginationWindowTrim(readVisibleTurns);
    jest.runOnlyPendingTimers();
    hook.result.current.trim.schedulePaginationWindowTrim(readVisibleTurns);
    jest.runOnlyPendingTimers();
  });
  expect(loadNewer).not.toHaveBeenCalled();
  expect(trimAfterGesture).not.toHaveBeenCalled();

  act(() => {
    hook.result.current.pagingActions.loadOlderAtTimelineStart();
  });
  expect(loadOlder).toHaveBeenCalledTimes(1);
});

it("publishes the LegendList initial load without overwriting a user scroll", () => {
  const hook = renderHook(() => useTimelineSession("initial-load"));
  act(() => {
    hook.result.current.anchor.awayFromLatestRef.current = true;
    hook.result.current.anchor.setAwayFromLatest(true);
  });

  act(() => {
    hook.result.current.actions.commitInitialTimelineLoad();
  });

  expect(hook.result.current.viewport.timelineDidLoad).toBe(true);
  expect(hook.result.current.anchor.awayFromLatest).toBe(true);
  expect(hook.result.current.anchor.awayFromLatestRef.current).toBe(true);
  expect(markThreadReadOnOpen).toHaveBeenCalledTimes(1);
});

it("marks each opened thread read once after its initial list draw", () => {
  const hook = renderHook((scope: string) => useTimelineSession(scope), { initialProps: "first" });

  expect(markThreadReadOnOpen).not.toHaveBeenCalled();
  act(() => {
    hook.result.current.actions.commitInitialTimelineLoad();
    hook.result.current.actions.commitInitialTimelineLoad();
  });
  expect(markThreadReadOnOpen).toHaveBeenCalledTimes(1);

  hook.rerender("second");
  act(() => {
    hook.result.current.actions.commitInitialTimelineLoad();
  });
  expect(markThreadReadOnOpen).toHaveBeenCalledTimes(2);
});

it("does not load or publish a loading state beyond either known history boundary", async () => {
  const pullRange = jest.fn(async () => false);
  const putState = jest.fn();
  const hook = renderHook(() =>
    useThreadHistoryController({
      bounds: { completeTurnHeaders: true, containsBeginning: true, containsLatest: true },
      connectionId: "server",
      enabled: true,
      historyEpoch: 0,
      pullRange,
      putState,
      readHistoryCursor: () => null,
      readRangeRevision: () => 1,
      readState: () => ({ error: null, historyEpoch: 0, nextCursor: null, status: "ready" }),
      threadId: "short-thread",
      trimRange: async () => false,
    }),
  );
  await act(async () => {
    await hook.result.current.reportViewport(600, 120);
    await hook.result.current.loadOlder();
    await hook.result.current.loadNewer();
  });
  expect(pullRange).not.toHaveBeenCalled();
  expect(putState).not.toHaveBeenCalled();
});
