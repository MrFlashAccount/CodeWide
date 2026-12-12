import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { Insets, LegendListProps, LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import {
  forwardRef,
  type ForwardedRef,
  type ReactElement,
  type RefAttributes,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import { Platform } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import { observeLegendScrollDiagnostic } from "../data/legendScrollDiagnostic";
import type { TimelineScrollSource } from "../data/timelineScrollDiagnosticContract";
import type { TimelineScrollDiagnostics } from "../data/timelineScrollDiagnostics";
import { windowLayoutStore } from "../native/window-layout-store";
import { useEvent } from "../react/useEvent";
import { TimelineKeyboardViewport } from "./TimelineKeyboardViewport";
import { timelineViewportTailProps } from "./timelineViewportTailProps";
import { timelineReadingRow } from "./timelineReadingRow";
import { measureTimelineItemViewport } from "./timelineItemViewport";
import {
  observeTimelineScrollCommand,
  useTimelineListDiagnostics,
} from "./timelineListDiagnostics";

export interface ThreadTimelineListRef {
  getDistanceFromEnd: () => number | null;
  getItemViewportOffset: (itemKey: string) => number | null;
  indexForItemKey: (itemKey: string) => number | null;
  isWithinEndThreshold: () => boolean | null;
  measureItemViewport: (itemKey: string) => ReturnType<typeof measureTimelineItemViewport>;
  readingRow?: (topInset: number) => ReturnType<typeof timelineReadingRow>;
  reportContentInset: (inset?: Partial<Insets> | null) => void;
  scrollToEnd: (options?: { animated?: boolean }, source?: TimelineScrollSource) => Promise<void>;
  scrollToIndex: (
    options: {
      animated?: boolean;
      index: number;
      viewOffset?: number;
      viewPosition?: number;
    },
    source?: TimelineScrollSource,
  ) => Promise<void>;
  scrollToOffset: (
    options: { animated?: boolean; offset: number },
    source?: TimelineScrollSource,
  ) => Promise<void>;
  subscribeEndThreshold: (listener: (withinThreshold: boolean) => void) => () => void;
  visibleIndices: () => { readonly first: number; readonly last: number } | null;
}

export type ThreadTimelineListProps<ItemT> = Omit<
  LegendListProps<ItemT>,
  | "alignItemsAtEnd"
  | "anchoredEndSpace"
  | "contentInsetEndAdjustment"
  | "dataKey"
  | "drawDistance"
  | "estimatedItemSize"
  | "getItemSizeHint"
  | "initialScrollIndex"
  | "recycleItems"
> & {
  anchoredEndSpace?: LegendListProps<ItemT>["anchoredEndSpace"] | undefined;
  contentInsetEndAdjustment?: SharedValue<number>;
  diagnostics?: TimelineScrollDiagnostics;
  initialScrollIndex?: LegendListProps<ItemT>["initialScrollIndex"];
  itemSizeEstimate: number;
  itemSizeHint?: LegendListProps<ItemT>["getItemSizeHint"] | undefined;
  keyboardLiftBehavior?: "always" | "whenAtEnd" | "persistent" | "never";
  keyboardOffset?: number;
  overscanDistance: number;
  renderRevision: string;
};

function ThreadTimelineListInner<ItemT>(
  {
    anchoredEndSpace,
    contentInsetEndAdjustment,
    diagnostics,
    initialScrollIndex,
    itemsAreEqual,
    itemSizeEstimate,
    itemSizeHint,
    keyboardLiftBehavior = "whenAtEnd",
    keyboardOffset = 0,
    overscanDistance,
    refScrollView,
    renderRevision,
    ...props
  }: ThreadTimelineListProps<ItemT>,
  ref: ForwardedRef<ThreadTimelineListRef>,
): ReactElement {
  const internalRef = useRef<LegendListRef>(null);
  const diagnosticHandlers = useTimelineListDiagnostics(diagnostics, internalRef, props);
  const onScrollDiagnostic = (input: unknown) => {
    observeLegendScrollDiagnostic(diagnostics, input);
  };
  const invalidateMeasurements = useEvent(() => {
    diagnostics?.record({ kind: "layout", sizePx: 0, source: "measurement-invalidation" });
    internalRef.current?.clearCaches({ mode: "sizes" });
  });
  useEffect(
    () => windowLayoutStore.subscribeMeasurementInvalidation(invalidateMeasurements),
    [invalidateMeasurements],
  );
  const visibleIndices = useEvent(() => {
    const state = internalRef.current?.getState();
    if (state === undefined || state.start < 0 || state.end < state.start) {
      return null;
    }
    return { first: state.start, last: state.end };
  });
  const readingRow = useEvent((inset: number) => timelineReadingRow(internalRef.current, inset));
  const getItemViewportOffset = useEvent((itemKey: string): number | null => {
    const state = internalRef.current?.getState();
    if (state === undefined) {
      return null;
    }
    const position = state.positionByKey(itemKey);
    if (position === undefined) {
      return null;
    }
    const offset = position - state.scroll;
    return Number.isFinite(offset) ? offset : null;
  });
  const getDistanceFromEnd = useEvent((): number | null => {
    const state = internalRef.current?.getState();
    if (state === undefined) {
      return null;
    }
    const distance = state.contentLength - state.scrollLength - state.scroll;
    return Number.isFinite(distance) ? Math.max(0, distance) : null;
  });
  const measureItemViewport = useEvent(async (itemKey: string) =>
    measureTimelineItemViewport(internalRef.current, itemKey),
  );
  const indexForItemKey = useEvent(
    (itemKey: string): number | null => internalRef.current?.getState().indexByKey(itemKey) ?? null,
  );
  const isWithinEndThreshold = useEvent(
    (): boolean | null =>
      internalRef.current?.getState().isWithinMaintainScrollAtEndThreshold ?? null,
  );
  const subscribeEndThreshold = useEvent(
    (listener: (withinThreshold: boolean) => void) =>
      internalRef.current?.getState().listen("isWithinMaintainScrollAtEndThreshold", listener) ??
      (() => undefined),
  );
  const scrollToEnd = useEvent(
    async (
      options?: { animated?: boolean },
      source: TimelineScrollSource = "unspecified",
    ): Promise<void> => {
      await observeTimelineScrollCommand(
        { diagnostics, ref: internalRef, source, target: { kind: "end" } },
        async () => {
          await internalRef.current?.scrollToEnd(options);
        },
      );
    },
  );
  const scrollToIndex = useEvent(
    async (
      options: Parameters<ThreadTimelineListRef["scrollToIndex"]>[0],
      source: TimelineScrollSource = "unspecified",
    ): Promise<void> => {
      await observeTimelineScrollCommand(
        {
          diagnostics,
          ref: internalRef,
          source,
          target: {
            index: options.index,
            kind: "index",
            viewOffset: options.viewOffset ?? 0,
            viewPosition: options.viewPosition ?? 0,
          },
        },
        async () => {
          await internalRef.current?.scrollToIndex(options);
        },
      );
    },
  );
  const scrollToOffset = useEvent(
    async (
      options: Parameters<ThreadTimelineListRef["scrollToOffset"]>[0],
      source: TimelineScrollSource = "unspecified",
    ): Promise<void> => {
      await observeTimelineScrollCommand(
        {
          diagnostics,
          ref: internalRef,
          source,
          target: { kind: "offset", offset: options.offset },
        },
        async () => {
          await internalRef.current?.scrollToOffset(options);
        },
      );
    },
  );
  const reportContentInset = useEvent((inset?: Partial<Insets> | null) => {
    diagnostics?.record({ kind: "layout", sizePx: inset?.bottom ?? 0, source: "content-inset" });
    internalRef.current?.reportContentInset(inset);
  });
  useImperativeHandle(
    ref,
    () => ({
      getDistanceFromEnd,
      getItemViewportOffset,
      indexForItemKey,
      isWithinEndThreshold,
      measureItemViewport,
      readingRow,
      reportContentInset,
      scrollToEnd,
      scrollToIndex,
      scrollToOffset,
      subscribeEndThreshold,
      visibleIndices,
    }),
    [
      getDistanceFromEnd,
      getItemViewportOffset,
      indexForItemKey,
      isWithinEndThreshold,
      measureItemViewport,
      readingRow,
      reportContentInset,
      scrollToEnd,
      scrollToIndex,
      scrollToOffset,
      subscribeEndThreshold,
      visibleIndices,
    ],
  );

  const listProps = {
    ...(diagnostics === undefined ? {} : { onScrollDiagnostic }),
    ref: internalRef,
    ...(anchoredEndSpace === undefined ? {} : { anchoredEndSpace }),
    ...(initialScrollIndex === undefined ? {} : { initialScrollIndex }),
    ...props,
    ...legendListItemSizeHintProps(itemSizeHint),
    ...diagnosticHandlers,
    alignItemsAtEnd: true,
    dataKey: renderRevision,
    drawDistance: overscanDistance,
    estimatedItemSize: itemSizeEstimate,
    itemsAreEqual: itemsAreEqual ?? referenceEqual,
    recycleItems: false,
    showsHorizontalScrollIndicator: false,
    showsVerticalScrollIndicator: false,
  };
  const keyboard = timelineKeyboardLayout({
    contentInsetEndAdjustment,
    keyboardLiftBehavior,
    keyboardOffset,
    refScrollView,
  });
  if (keyboard.kind === "viewport") {
    return (
      <TimelineKeyboardViewport offset={keyboard.offset}>
        <AnimatedLegendList {...listProps} {...timelineViewportTailProps(props)} />
      </TimelineKeyboardViewport>
    );
  }

  const keyboardAwareLegendList: unknown = KeyboardAwareLegendList;
  // WHY: LegendList's forwardRef declaration erases the generic item parameter. This local adapter
  // restores the same public props, keyboard wrapper props and our pinned patch's validated observer.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const KeyboardAwareTimelineList = keyboardAwareLegendList as (
    props: LegendListProps<ItemT> & {
      contentInsetEndAdjustment?: SharedValue<number>;
      keyboardLiftBehavior: "always" | "whenAtEnd" | "persistent" | "never";
      keyboardOffset: number;
      onScrollDiagnostic?: (input: unknown) => void;
      ref: ForwardedRef<LegendListRef>;
    },
  ) => ReactElement;
  return <KeyboardAwareTimelineList {...listProps} {...keyboard.props} />;
}

function timelineKeyboardLayout({
  contentInsetEndAdjustment,
  keyboardLiftBehavior,
  keyboardOffset,
  refScrollView,
}: {
  contentInsetEndAdjustment: SharedValue<number> | undefined;
  keyboardLiftBehavior: NonNullable<ThreadTimelineListProps<unknown>["keyboardLiftBehavior"]>;
  keyboardOffset: number;
  refScrollView: LegendListProps<unknown>["refScrollView"];
}) {
  if (
    Platform.OS === "android" &&
    keyboardLiftBehavior === "always" &&
    contentInsetEndAdjustment === undefined &&
    refScrollView === undefined
  ) {
    return { kind: "viewport", offset: keyboardOffset } as const;
  }
  return {
    kind: "keyboard-aware",
    props: {
      keyboardLiftBehavior,
      keyboardOffset,
      ...(contentInsetEndAdjustment === undefined ? {} : { contentInsetEndAdjustment }),
      ...(refScrollView === undefined ? {} : { refScrollView }),
    },
  } as const;
}

function legendListItemSizeHintProps<ItemT>(
  itemSizeHint: ThreadTimelineListProps<ItemT>["itemSizeHint"],
): Pick<LegendListProps<ItemT>, "getItemSizeHint"> | Record<string, never> {
  return itemSizeHint === undefined ? {} : { getItemSizeHint: itemSizeHint };
}

function referenceEqual<ItemT>(previous: ItemT, next: ItemT): boolean {
  return previous === next;
}

const ForwardedThreadTimelineList = forwardRef(ThreadTimelineListInner);

// LegendList owns timeline virtualization, but rows are deliberately not
// recycled. Stateful markdown and activity trees must unmount instead of being
// rebound to another turn after a long scroll.
// WHY: React.forwardRef cannot preserve a generic component signature, while this adapter forwards
// every ItemT-dependent prop and the ref unchanged to ThreadTimelineListInner.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
export const ThreadTimelineList = ForwardedThreadTimelineList as <ItemT>(
  props: ThreadTimelineListProps<ItemT> & RefAttributes<ThreadTimelineListRef>,
) => ReactElement;
