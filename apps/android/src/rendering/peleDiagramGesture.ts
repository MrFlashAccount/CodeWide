import { Gesture } from "react-native-gesture-handler";
import {
  cancelAnimation,
  type SharedValue,
  useSharedValue,
  withDecay,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { useEvent } from "../react/useEvent";
import { PELE_DIAGRAM_MAX_ZOOM } from "./peleDiagramSupersampling";

const HALF = 0.5;
const DOUBLE_TAP_COUNT = 2;
const RESET_ZOOM_FRACTION = 0.8;
const TAP_DURATION_MS = 250;

interface Size {
  readonly height: number;
  readonly width: number;
}

/**
 * The normalized diagram point at the viewport centre. Keeping it inside [0, 1]
 * gives each edge half a viewport of travel, independent of scale and aspect ratio.
 */
export interface DiagramTransform {
  readonly centerX: SharedValue<number>;
  readonly centerY: SharedValue<number>;
  readonly scale: SharedValue<number>;
}

interface GestureOptions {
  readonly annotationEnabled: boolean;
  readonly fit: Size;
  readonly onReviewPoint: ((x: number, y: number) => void) | undefined;
  readonly transform: DiagramTransform;
  readonly viewport: Size;
}

function bounded(value: number): number {
  "worklet";
  return Math.max(0, Math.min(1, value));
}

function stopMotion(transform: DiagramTransform): void {
  "worklet";
  cancelAnimation(transform.centerX);
  cancelAnimation(transform.centerY);
  cancelAnimation(transform.scale);
}

function coast(center: SharedValue<number>, velocity: number, span: number): void {
  "worklet";
  if (velocity !== 0) {
    center.set(withDecay({ clamp: [0, 1], velocity: -velocity, velocityFactor: 1 / span }));
  }
}

/** Gesture coordinates always belong to the stationary viewport, including its empty margins. */
export function usePeleDiagramGesture(options: GestureOptions): ReturnType<typeof Gesture.Race> {
  const { annotationEnabled, fit, onReviewPoint, transform, viewport } = options;
  const { centerX, centerY, scale } = transform;
  const review = useEvent(onReviewPoint);
  const anchor = useSharedValue({ scale: 1, x: HALF, y: HALF });
  const offsetFromCenter = (x: number, y: number, zoom: number) => {
    "worklet";
    return {
      x: (x - viewport.width * HALF) / (fit.width * zoom),
      y: (y - viewport.height * HALF) / (fit.height * zoom),
    };
  };
  const diagramPoint = (x: number, y: number) => {
    "worklet";
    const offset = offsetFromCenter(x, y, scale.get());
    return { x: centerX.get() + offset.x, y: centerY.get() + offset.y };
  };

  const pan = Gesture.Pan()
    .withTestId("diagram-pan")
    .enabled(!annotationEnabled)
    .maxPointers(1)
    .onStart(() => {
      stopMotion(transform);
    })
    .onChange((event) => {
      centerX.set(bounded(centerX.get() - event.changeX / (fit.width * scale.get())));
      centerY.set(bounded(centerY.get() - event.changeY / (fit.height * scale.get())));
    })
    .onEnd((event, success) => {
      if (success) {
        coast(centerX, event.velocityX, fit.width * scale.get());
        coast(centerY, event.velocityY, fit.height * scale.get());
      }
    });
  const pinch = Gesture.Pinch()
    .withTestId("diagram-pinch")
    .enabled(!annotationEnabled)
    .onTouchesUp((event, manager) => {
      // Android otherwise reports the remaining finger as a final, shifted focal point.
      if (event.numberOfTouches === 1) {
        manager.end();
      }
    })
    .onStart((event) => {
      stopMotion(transform);
      const point = diagramPoint(event.focalX, event.focalY);
      anchor.set({ scale: scale.get() / event.scale, x: point.x, y: point.y });
    })
    .onUpdate((event) => {
      const start = anchor.get();
      const next = Math.max(1, Math.min(PELE_DIAGRAM_MAX_ZOOM, start.scale * event.scale));
      const offset = offsetFromCenter(event.focalX, event.focalY, next);
      scale.set(next);
      centerX.set(bounded(start.x - offset.x));
      centerY.set(bounded(start.y - offset.y));
    });
  const doubleTap = Gesture.Tap()
    .maxDuration(TAP_DURATION_MS)
    .withTestId("diagram-double-tap")
    .numberOfTaps(DOUBLE_TAP_COUNT)
    .onEnd((event, success) => {
      if (!success) {
        return;
      }
      const point = diagramPoint(event.x, event.y);
      const reset = scale.get() >= PELE_DIAGRAM_MAX_ZOOM * RESET_ZOOM_FRACTION;
      const next = reset ? 1 : PELE_DIAGRAM_MAX_ZOOM;
      const offset = offsetFromCenter(event.x, event.y, next);
      centerX.set(withTiming(reset ? HALF : bounded(point.x - offset.x)));
      centerY.set(withTiming(reset ? HALF : bounded(point.y - offset.y)));
      scale.set(withTiming(next));
    });
  const tap = Gesture.Tap()
    .maxDuration(TAP_DURATION_MS)
    .withTestId("diagram-review")
    .enabled(annotationEnabled)
    .onEnd((event, success) => {
      const { x, y } = diagramPoint(event.x, event.y);
      if (success && x >= 0 && x <= 1 && y >= 0 && y <= 1) {
        scheduleOnRN(review, x, y);
      }
    });
  return Gesture.Race(Gesture.Simultaneous(pan, pinch), Gesture.Exclusive(doubleTap, tap));
}
