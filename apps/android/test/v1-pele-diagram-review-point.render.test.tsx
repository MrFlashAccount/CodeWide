import { act, render, screen, waitFor } from "@testing-library/react-native";
import { type Gesture, State } from "react-native-gesture-handler";
import { fireGestureHandler, getByGestureTestId } from "react-native-gesture-handler/jest-utils";
import type { ReactTestInstance } from "react-test-renderer";

import {
  PeleDiagramFullscreenSurface,
  type PeleDiagramZoomCommand,
} from "../src/rendering/PeleDiagramSurface.native";

// Keep the UI runtime's shared values alive when switching from pan to annotation.
jest.mock("react-native-reanimated", () => {
  const { useState } = jest.requireActual<typeof import("react")>("react");
  const shared = jest.requireActual<typeof import("./mocks/Reanimated")>("./mocks/Reanimated");
  return {
    __esModule: true,
    ...shared,
    useSharedValue: <Value,>(initial: Value) => useState(() => shared.makeMutable(initial))[0],
  };
});

jest.mock("../src/rendering/peleDiagramWorker.native", () => {
  const { renderPeleDiagramSvg } = jest.requireActual<
    typeof import("../src/rendering/peleDiagramRenderer")
  >("../src/rendering/peleDiagramRenderer");
  return {
    peleDiagramKey: (source: string) => `pele:${source}`,
    renderPeleDiagram: async (source: string) => renderPeleDiagramSvg(source, 100_000),
  };
});

const VIEWPORT = { height: 800, width: 400 };
const CENTER = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 };

function viewportOf(root: ReactTestInstance): ReactTestInstance {
  const measured = root.findAll(
    (node) => typeof node.type === "string" && typeof node.props["onLayout"] === "function",
  );
  const viewport = measured[0];
  if (viewport === undefined) {
    throw new Error("the viewport is not measured");
  }
  return viewport;
}

async function openDiagram() {
  const review = jest.fn<undefined, [number, number]>();
  let command: PeleDiagramZoomCommand = { id: 0, kind: "reset" };
  const surface = (annotating: boolean) => (
    <PeleDiagramFullscreenSurface
      annotationEnabled={annotating}
      enabled
      onReviewPoint={review}
      reviewPoints={[]}
      source={"erDiagram\n CUSTOMER ||--o{ ORDER : places"}
      zoomCommand={command}
    />
  );
  render(surface(false));
  const viewport = await waitFor(() => viewportOf(screen.root));
  act(() => {
    viewport.props["onLayout"]({ nativeEvent: { layout: { ...VIEWPORT, x: 0, y: 0 } } });
  });
  return {
    annotate: () => screen.rerenderAsync(surface(true)),
    review,
    zoom(kind: PeleDiagramZoomCommand["kind"]) {
      command = { id: command.id + 1, kind };
      return screen.rerenderAsync(surface(false));
    },
  };
}

function tap(x: number, y: number, gesture = "diagram-review"): void {
  act(() => {
    fireGestureHandler<ReturnType<typeof Gesture.Tap>>(getByGestureTestId(gesture), [
      { state: State.END, x, y },
    ]);
  });
}

function drag(translationX: number, translationY: number): void {
  act(() => {
    fireGestureHandler<ReturnType<typeof Gesture.Pan>>(getByGestureTestId("diagram-pan"), [
      { state: State.ACTIVE, translationX: 0, translationY: 0 },
      { state: State.ACTIVE, translationX, translationY },
      { state: State.END, translationX, translationY, velocityX: 0, velocityY: 0 },
    ]);
  });
}

it("places review points on the fitted diagram and ignores the empty viewport", async () => {
  const diagram = await openDiagram();
  await diagram.annotate();
  tap(CENTER.x, CENTER.y);
  tap(CENTER.x, 1);
  expect(diagram.review.mock.calls).toEqual([[0.5, 0.5]]);
});

it.each([
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
])("brings corner (%i, %i) to the centre at fit and maximum zoom", async (x, y) => {
  const diagram = await openDiagram();
  const dx = x === 0 ? 1 : -1;
  const dy = y === 0 ? 1 : -1;
  drag(dx * VIEWPORT.width, dy * VIEWPORT.height);
  await diagram.annotate();
  tap(CENTER.x, CENTER.y);
  tap(CENTER.x - dx, CENTER.y);
  tap(CENTER.x, CENTER.y - dy);
  expect(diagram.review.mock.calls).toEqual([[x, y]]);

  await diagram.zoom("in");
  await diagram.annotate();
  tap(CENTER.x, CENTER.y);
  tap(CENTER.x + dx * 100, CENTER.y);
  expect(diagram.review.mock.calls.slice(1)).toEqual([
    [x, y],
    [x + dx * 0.2, y],
  ]);

  await diagram.zoom("reset");
  tap(CENTER.x, CENTER.y, "diagram-double-tap");
  drag(dx * 2000, dy * 4000);
  await diagram.annotate();
  tap(CENTER.x, CENTER.y);
  tap(CENTER.x + dx * 100, CENTER.y);
  expect(diagram.review.mock.calls.slice(3)).toEqual([
    [x, y],
    [x + dx * 0.05, y],
  ]);
});

it("keeps the pinched point under the moving midpoint, then resets the view", async () => {
  const diagram = await openDiagram();
  drag(40, 0);
  act(() => {
    fireGestureHandler<ReturnType<typeof Gesture.Pinch>>(getByGestureTestId("diagram-pinch"), [
      { state: State.ACTIVE, focalX: 240, focalY: 400, scale: 1 },
      { state: State.ACTIVE, focalX: 300, focalY: 410, scale: 2 },
      { state: State.END, focalX: 300, focalY: 410, scale: 2 },
    ]);
  });
  await diagram.annotate();
  tap(300, 410);
  tap(380, 410);
  expect(diagram.review.mock.calls).toEqual([
    [0.5, 0.5],
    [0.6, 0.5],
  ]);
  await diagram.zoom("reset");
  await diagram.annotate();
  tap(CENTER.x, CENTER.y);
  tap(CENTER.x + 100, CENTER.y);
  expect(diagram.review.mock.calls.slice(2)).toEqual([
    [0.5, 0.5],
    [0.75, 0.5],
  ]);
});
