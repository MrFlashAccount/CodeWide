import Ionicons from "@expo/vector-icons/Ionicons";
import { type ReactNode, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { clamp, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useConstant } from "../react/useConstant";
import { useEvent } from "../react/useEvent";
import {
  colors,
  controlSize,
  iconSize,
  layoutSize,
  radii,
  spacing,
  typeScale,
  typeWeight,
} from "../theme";
import { AppText } from "./Typography";

const PANEL_WIDTH = 264;
const CHIP_WIDTH = 148;
const OVERLAY_Z_INDEX = 20_000;
const WINDOW_ELEVATION = 4;
const DRAG_DISTANCE = 5;
const DIMENSIONS = { height: 0, width: 0 };
const expanded = { expanded: true } as const;
const collapsed = { expanded: false } as const;

export type PerformanceHudMode = "closed" | "monitor" | "tools";

type Props = {
  readonly children: ReactNode;
  readonly fps: string;
  readonly mode: PerformanceHudMode;
  readonly onSave: () => void;
  readonly onToggleMonitor: () => void;
  readonly onToggleTools: () => void;
  readonly profiling: boolean;
  readonly savedLocation: string | null;
};

function useHudWindowMotion() {
  const host = useSharedValue(DIMENSIONS);
  const card = useSharedValue(DIMENSIONS);
  const x = useSharedValue(0);
  const y = useSharedValue<number>(layoutSize.header);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const measureHost = useEvent((event: LayoutChangeEvent) => {
    const { height, width } = event.nativeEvent.layout;
    host.set({ height, width });
  });
  const measureCard = useEvent((event: LayoutChangeEvent) => {
    const { height, width } = event.nativeEvent.layout;
    card.set({ height, width });
  });
  const placement = useAnimatedStyle(() => ({
    transform: [
      { translateX: clamp(x.get(), Math.min(0, card.get().width - host.get().width), 0) },
      {
        translateY:
          host.get().height === 0
            ? y.get()
            : clamp(y.get(), 0, Math.max(0, host.get().height - card.get().height)),
      },
    ],
  }));
  const drag = Gesture.Pan()
    .minDistance(DRAG_DISTANCE)
    .onStart(() => {
      startX.set(clamp(x.get(), Math.min(0, card.get().width - host.get().width), 0));
      startY.set(clamp(y.get(), 0, Math.max(0, host.get().height - card.get().height)));
    })
    .onUpdate((event) => {
      x.set(
        clamp(
          startX.get() + event.translationX,
          Math.min(0, card.get().width - host.get().width),
          0,
        ),
      );
      y.set(
        clamp(
          startY.get() + event.translationY,
          0,
          Math.max(0, host.get().height - card.get().height),
        ),
      );
    });
  return { drag, measureCard, measureHost, placement };
}

type HeaderProps = Pick<
  Props,
  "fps" | "mode" | "onSave" | "onToggleMonitor" | "onToggleTools" | "profiling"
>;

function HudHeader(props: HeaderProps): React.JSX.Element {
  const compact = props.mode === "closed";
  return (
    <View collapsable={false} style={styles.header}>
      <Pressable
        accessibilityLabel="Live performance monitor"
        accessibilityRole="button"
        accessibilityState={compact ? collapsed : expanded}
        onLongPress={props.onSave}
        onPress={props.onToggleMonitor}
        style={styles.toggle}
        testID="navigation-performance-hud"
      >
        <Ionicons
          color={props.profiling ? colors.amber : colors.textMuted}
          name={compact ? "pulse" : "reorder-two-outline"}
          size={iconSize.inline}
        />
        <AppText numberOfLines={1} style={styles.title}>
          {compact ? `${props.fps} fps` : "Performance"}
        </AppText>
        <Ionicons
          color={colors.textMuted}
          name={compact ? "chevron-down" : "remove"}
          size={iconSize.inline}
        />
      </Pressable>
      <Pressable
        accessibilityLabel="Open navigation performance tools"
        accessibilityRole="button"
        accessibilityState={props.mode === "tools" ? expanded : collapsed}
        onPress={props.onToggleTools}
        style={styles.tools}
      >
        <Ionicons
          color={props.mode === "tools" ? colors.text : colors.textMuted}
          name="options-outline"
          size={iconSize.inline}
        />
      </Pressable>
    </View>
  );
}

type DraggableHeaderProps = HeaderProps & { readonly drag: ReturnType<typeof Gesture.Pan> };

function DraggableHeader(props: DraggableHeaderProps): React.JSX.Element {
  return (
    <GestureDetector gesture={props.drag}>
      <HudHeader {...props} />
    </GestureDetector>
  );
}

type BodyProps = Pick<Props, "children" | "mode">;

function HudBody(props: BodyProps): React.JSX.Element {
  const [bodyHeight, setBodyHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const measureBody = useEvent((event: LayoutChangeEvent) => {
    setBodyHeight(event.nativeEvent.layout.height);
  });
  const measureContent = useEvent((_width: number, height: number) => {
    setContentHeight(height);
  });
  const bodyScrolls = contentHeight > Math.ceil(bodyHeight);
  return (
    <View
      onLayout={measureBody}
      pointerEvents={props.mode === "tools" || bodyScrolls ? "auto" : "none"}
      style={styles.body}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={measureContent}
        scrollEnabled={bodyScrolls}
        style={styles.body}
      >
        {props.children}
      </ScrollView>
    </View>
  );
}

type HudSafeAreaProps = {
  readonly children: ReactNode;
  readonly onLayout: (event: LayoutChangeEvent) => void;
};

function HudSafeArea(props: HudSafeAreaProps): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const hostStyle = StyleSheet.compose<ViewStyle, ViewStyle, ViewStyle>(styles.host, {
    bottom: insets.bottom + spacing.xs,
    left: insets.left + spacing.xs,
    right: insets.right + spacing.xs,
    top: insets.top + spacing.xs,
  });
  return (
    <View onLayout={props.onLayout} pointerEvents="box-none" style={hostStyle}>
      {props.children}
    </View>
  );
}

/** Floating diagnostics window. Only its header drags; a fitting chart passes touches to the workspace. */
export function PerformanceHudWindow(props: Props): React.JSX.Element {
  const { drag, measureCard, measureHost, placement } = useHudWindowMotion();
  // The Reanimated handle stays with this window for its entire lifetime.
  const windowStyles = useConstant(() => ({
    compact: [compactWindowStyle, placement],
    wide: [wideWindowStyle, placement],
  }));
  const compact = props.mode === "closed";
  return (
    <HudSafeArea onLayout={measureHost}>
      <Animated.View
        onLayout={measureCard}
        pointerEvents="box-none"
        style={compact ? windowStyles.compact : windowStyles.wide}
      >
        <DraggableHeader
          drag={drag}
          fps={props.fps}
          mode={props.mode}
          onSave={props.onSave}
          onToggleMonitor={props.onToggleMonitor}
          onToggleTools={props.onToggleTools}
          profiling={props.profiling}
        />
        {props.savedLocation !== null && (
          <AppText numberOfLines={2} style={styles.saved}>
            Full profile saved · {props.savedLocation}
          </AppText>
        )}
        {!compact && <HudBody mode={props.mode}>{props.children}</HudBody>}
      </Animated.View>
    </HudSafeArea>
  );
}

const styles = StyleSheet.create({
  body: {
    flexGrow: 0,
    flexShrink: 1,
  },
  chip: { width: CHIP_WIDTH },
  header: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: controlSize.compact,
  },
  host: {
    alignItems: "flex-end",
    position: "absolute",
    zIndex: OVERLAY_Z_INDEX,
  },
  saved: {
    ...typeScale.caption,
    color: colors.text,
    padding: spacing.xs,
  },
  title: {
    ...typeScale.label,
    color: colors.text,
    flexGrow: 1,
    flexShrink: 1,
    fontFamily: "monospace",
    fontWeight: typeWeight.semibold,
  },
  toggle: {
    alignItems: "center",
    flexDirection: "row",
    flexGrow: 1,
    flexShrink: 1,
    gap: spacing.xs,
    minHeight: controlSize.compact,
    paddingLeft: spacing.inputInset,
  },
  tools: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: controlSize.compact,
    width: controlSize.compact,
  },
  wide: { width: PANEL_WIDTH },
  window: {
    backgroundColor: colors.surface,
    borderColor: colors.menuHighlight,
    borderRadius: radii.medium,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: WINDOW_ELEVATION,
    flexShrink: 1,
    maxHeight: "100%",
    maxWidth: "100%",
    overflow: "hidden",
  },
});

const compactWindowStyle = { ...styles.window, ...styles.chip };
const wideWindowStyle = { ...styles.window, ...styles.wide };
