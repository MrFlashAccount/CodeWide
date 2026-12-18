import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState, type ReactElement } from "react";
import { type LayoutChangeEvent, Pressable, StyleSheet, View } from "react-native";
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg from "react-native-svg";
import { scheduleOnUI } from "react-native-worklets";

import { useEvent } from "../react/useEvent";
import { colors, iconSize, radii, spacing, typeScale, typeWeight } from "../theme";
import { AppText } from "../ui/Typography";
import { useAsyncResource, type AsyncResourceSnapshot } from "./async-resource-store";
import type { ContentReviewPoint } from "./ContentReviewHost";
import { DiagramPreviewVisibility } from "./DiagramPreviewViewport";
import { InlineMediaFrame } from "./InlineMediaFrame";
import { usePeleDiagramGesture, type DiagramTransform } from "./peleDiagramGesture";
import { peleDiagramKey, renderPeleDiagram } from "./peleDiagramWorker.native";
import type { PeleDiagramRenderResult } from "./peleDiagramRenderer";
import { PELE_DIAGRAM_MAX_ZOOM, supersampling } from "./peleDiagramSupersampling";
import { parsePeleDiagramSvg } from "./peleDiagramSvg";

interface PeleDiagramPreviewProps {
  readonly onOpen: () => void;
  readonly onSettled: () => void;
  readonly source: string;
}

interface Size {
  readonly height: number;
  readonly width: number;
}

const ERROR_LINE_LIMIT = 5;
const HALF = 0.5;
const PENDING_REVIEW_OPACITY = 0.65;
const REVIEW_POINT_SIZE = 24;
const STATUS_MAX_WIDTH = 520;
const STRING_BYTES_PER_CHAR = 2;
const ZOOM_IN_FACTOR = 1.25;
const ZOOM_OUT_FACTOR = 0.8;

export type PeleDiagramZoomCommand = {
  readonly id: number;
  readonly kind: "in" | "out" | "reset";
};

export function PeleDiagramPreview(props: PeleDiagramPreviewProps): ReactElement {
  return (
    <DiagramPreviewVisibility>
      {(visibility) => <VisiblePeleDiagramPreview {...props} {...visibility} />}
    </DiagramPreviewVisibility>
  );
}

function VisiblePeleDiagramPreview({
  activated,
  near,
  onOpen,
  onSettled,
  source,
}: PeleDiagramPreviewProps & {
  readonly activated: boolean;
  readonly near: boolean;
}): ReactElement {
  const resource = usePeleDiagramResource(activated, source);
  const settled = useEvent(onSettled);
  useEffect(() => {
    if (resource.status === "ready" || resource.status === "error") {
      settled();
    }
  }, [resource.status, settled]);
  const result = resource.value;
  return (
    <InlineMediaFrame>
      <Pressable
        accessibilityLabel="Open diagram fullscreen"
        accessibilityRole="button"
        onPress={onOpen}
        style={styles.preview}
      >
        <PeleDiagramPreviewContent error={resource.error} near={near} result={result} />
      </Pressable>
    </InlineMediaFrame>
  );
}

function PeleDiagramPreviewContent({
  error,
  near,
  result,
}: {
  readonly error: string | null;
  readonly near: boolean;
  readonly result: PeleDiagramRenderResult | null;
}): ReactElement {
  const message = diagramError(error, result);
  if (message !== null) {
    return <DiagramStatus icon="warning-outline" message={message} role="alert" />;
  }
  if (!near || result?.status !== "ready") {
    return (
      <DiagramStatus
        icon="git-network-outline"
        message={near ? "Rendering diagram…" : "Diagram preview"}
      />
    );
  }
  const content = parsePeleDiagramSvg(result.svg, colors.surfaceRaised);
  return <Svg {...content} height="100%" preserveAspectRatio="xMidYMid meet" width="100%" />;
}

export function PeleDiagramFullscreenSurface({
  annotationEnabled,
  enabled,
  onReviewPoint,
  reviewPoints,
  source,
  zoomCommand,
}: {
  readonly annotationEnabled: boolean;
  readonly enabled: boolean;
  readonly onReviewPoint?: (x: number, y: number) => void;
  readonly reviewPoints: readonly ContentReviewPoint[];
  readonly source: string;
  readonly zoomCommand: PeleDiagramZoomCommand;
}): ReactElement {
  const resource = usePeleDiagramResource(enabled, source);
  const result = resource.value;
  const message = diagramError(resource.error, result);
  if (message !== null) {
    return (
      <View style={styles.fullscreenStatus}>
        <DiagramStatus icon="warning-outline" message={message} role="alert" />
      </View>
    );
  }
  if (result?.status !== "ready") {
    return (
      <View style={styles.fullscreenStatus}>
        <DiagramStatus icon="git-network-outline" message="Rendering diagram…" />
      </View>
    );
  }
  return (
    <ZoomablePeleDiagram
      annotationEnabled={annotationEnabled}
      height={result.height}
      reviewPoints={reviewPoints}
      svg={result.svg}
      width={result.width}
      zoomCommand={zoomCommand}
      {...(onReviewPoint === undefined ? {} : { onReviewPoint })}
    />
  );
}

function useDiagramTransform(command: PeleDiagramZoomCommand): DiagramTransform {
  const { id, kind } = command;
  const centerX = useSharedValue(HALF);
  const centerY = useSharedValue(HALF);
  const scale = useSharedValue(1);
  useEffect(() => {
    if (id === 0) {
      return;
    }
    scheduleOnUI(() => {
      "worklet";
      if (kind === "reset") {
        centerX.set(withTiming(HALF));
        centerY.set(withTiming(HALF));
        scale.set(withTiming(1));
        return;
      }
      cancelAnimation(centerX);
      cancelAnimation(centerY);
      const factor = kind === "in" ? ZOOM_IN_FACTOR : ZOOM_OUT_FACTOR;
      scale.set(withTiming(Math.max(1, Math.min(PELE_DIAGRAM_MAX_ZOOM, scale.get() * factor))));
    });
  }, [centerX, centerY, id, kind, scale]);
  return { centerX, centerY, scale };
}

interface ZoomablePeleDiagramProps {
  readonly annotationEnabled: boolean;
  readonly height: number;
  readonly onReviewPoint?: (x: number, y: number) => void;
  readonly reviewPoints: readonly ContentReviewPoint[];
  readonly svg: string;
  readonly width: number;
  readonly zoomCommand: PeleDiagramZoomCommand;
}

function ZoomablePeleDiagram(props: ZoomablePeleDiagramProps): ReactElement {
  const { annotationEnabled, height, onReviewPoint, reviewPoints, svg, width, zoomCommand } = props;
  const [viewport, setViewport] = useState({ height: 0, width: 0 });
  const fit = containSize({ height, width }, viewport);
  const transform = useDiagramTransform(zoomCommand);
  const gesture = usePeleDiagramGesture({
    annotationEnabled,
    fit,
    onReviewPoint,
    transform,
    viewport,
  });
  const measureViewport = useEvent(({ nativeEvent }: LayoutChangeEvent) => {
    const next = {
      height: Math.max(0, nativeEvent.layout.height),
      width: Math.max(0, nativeEvent.layout.width),
    };
    setViewport((current) =>
      current.height === next.height && current.width === next.width ? current : next,
    );
  });

  const gestures = (
    <GestureDetector gesture={gesture}>
      <View style={StyleSheet.absoluteFill} />
    </GestureDetector>
  );
  const measured = fit.width > 0 && fit.height > 0;
  return (
    <GestureHandlerRootView onLayout={measureViewport} style={styles.fullscreenViewport}>
      {measured && <SupersampledDiagram fit={fit} svg={svg} transform={transform} />}
      {reviewPoints.map((point) => (
        <DiagramReviewPoint
          fit={fit}
          key={point.id}
          point={point}
          transform={transform}
          viewport={viewport}
        />
      ))}
      {measured && gestures}
    </GestureHandlerRootView>
  );
}

interface SupersampledDiagramProps {
  readonly fit: Size;
  readonly svg: string;
  readonly transform: DiagramTransform;
}

/**
 * The diagram drawn once at `supersampling` times its fitted size and shown
 * scaled down to it. Android rasterizes an SVG view at its own size, so a
 * zoom up to that factor stays sharp as a plain transform, with no redraw
 * while or after the gesture.
 */
function SupersampledDiagram(props: SupersampledDiagramProps): ReactElement {
  const { fit, svg, transform } = props;
  const position = useAnimatedStyle(() => ({
    transform: [
      { translateX: (HALF - transform.centerX.get()) * fit.width * transform.scale.get() },
      { translateY: (HALF - transform.centerY.get()) * fit.height * transform.scale.get() },
      { scale: transform.scale.get() },
    ],
  }));
  const content = parsePeleDiagramSvg(svg);
  const factor = supersampling(fit);
  const drawn = { height: fit.height * factor, width: fit.width * factor };
  return (
    <Animated.View pointerEvents="none" style={[styles.supersampledFrame, fit, position]}>
      <Svg
        fill={content.fill}
        fontFamily={content.fontFamily}
        fontSize={content.fontSize}
        height={drawn.height}
        preserveAspectRatio="xMidYMid meet"
        style={{
          left: (fit.width - drawn.width) * HALF,
          position: "absolute",
          top: (fit.height - drawn.height) * HALF,
          transform: [{ scale: 1 / factor }],
        }}
        viewBox={content.viewBox}
        width={drawn.width}
      >
        {content.children}
      </Svg>
    </Animated.View>
  );
}

function usePeleDiagramResource(
  active: boolean,
  source: string,
): AsyncResourceSnapshot<PeleDiagramRenderResult> {
  return useAsyncResource<PeleDiagramRenderResult>(
    active ? peleDiagramKey(source) : null,
    0,
    async (_publish, signal) => renderPeleDiagram(source, signal),
    (result) =>
      result.status === "ready"
        ? result.svg.length * STRING_BYTES_PER_CHAR
        : result.message.length * STRING_BYTES_PER_CHAR,
  );
}

function containSize(source: Size, viewport: Size): Size {
  if (source.width <= 0 || source.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return { height: 0, width: 0 };
  }
  const scale = Math.min(viewport.width / source.width, viewport.height / source.height);
  return { height: source.height * scale, width: source.width * scale };
}

function diagramError(
  resourceError: string | null,
  result: PeleDiagramRenderResult | null,
): string | null {
  if (resourceError !== null) {
    return resourceError;
  }
  return result?.status === "error" ? result.message : null;
}

function DiagramReviewPoint({
  fit,
  point,
  transform,
  viewport,
}: {
  readonly fit: Size;
  readonly point: ContentReviewPoint;
  readonly transform: DiagramTransform;
  readonly viewport: Size;
}): ReactElement {
  const position = useAnimatedStyle(() => ({
    left:
      viewport.width * HALF +
      (point.x - transform.centerX.get()) * fit.width * transform.scale.get(),
    top:
      viewport.height * HALF +
      (point.y - transform.centerY.get()) * fit.height * transform.scale.get(),
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.reviewPoint,
        {
          opacity: point.pending ? PENDING_REVIEW_OPACITY : 1,
        },
        position,
      ]}
    >
      <Ionicons color={colors.text} name="pin" size={iconSize.indicator} />
    </Animated.View>
  );
}

function DiagramStatus({
  icon,
  message,
  role,
}: {
  readonly icon: keyof typeof Ionicons.glyphMap;
  readonly message: string;
  readonly role?: "alert";
}): ReactElement {
  return (
    <View accessibilityRole={role} style={styles.status}>
      <Ionicons
        color={role === "alert" ? colors.amber : colors.textMuted}
        name={icon}
        size={iconSize.inline}
      />
      <AppText
        numberOfLines={ERROR_LINE_LIMIT}
        selectable={role === "alert"}
        style={styles.statusText}
      >
        {message}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  fullscreenStatus: {
    alignItems: "center",
    backgroundColor: colors.background,
    flex: 1,
    justifyContent: "center",
    padding: spacing.md,
  },
  fullscreenViewport: {
    alignItems: "center",
    backgroundColor: colors.background,
    flex: 1,
    justifyContent: "center",
    overflow: "hidden",
  },
  preview: {
    backgroundColor: colors.surfaceRaised,
    flex: 1,
    padding: spacing.xs,
    width: "100%",
  },
  reviewPoint: {
    alignItems: "center",
    backgroundColor: colors.nebula,
    borderColor: colors.text,
    borderRadius: radii.medium,
    borderWidth: 1,
    height: REVIEW_POINT_SIZE,
    justifyContent: "center",
    position: "absolute",
    transform: [
      { translateX: -REVIEW_POINT_SIZE * HALF },
      { translateY: -REVIEW_POINT_SIZE * HALF },
    ],
    width: REVIEW_POINT_SIZE,
  },
  status: {
    alignItems: "center",
    flex: 1,
    gap: spacing.xs,
    justifyContent: "center",
  },
  statusText: {
    color: colors.textMuted,
    maxWidth: STATUS_MAX_WIDTH,
    textAlign: "center",
    ...typeScale.label,
    fontWeight: typeWeight.medium,
  },
  supersampledFrame: { overflow: "hidden" },
});
