import { sidebarWidth, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "../src/ui/sidebarDimensions";
import { act, fireEvent, render } from "@testing-library/react-native";
import { StyleSheet, Text, View } from "react-native";
import * as Reanimated from "react-native-reanimated";

import { ConversationEmptyState } from "../src/features/conversation/ConversationEmptyState";
import { V1_TWO_PANE_MIN_WIDTH } from "../src/native/window-layout";
import { ThreadListHeaderRow } from "../src/presentation/navigation/ThreadListHeader";
import {
  catalogFrame,
  centerClipFrame,
  centerContentFrame,
  currentChromeInset,
  destinationFrame,
  landedViewportMaxWidth,
  rightFrame,
} from "../src/routeComposition/paneFrames";
import {
  interpolatePaneGeometry,
  paneGeometry,
  type PaneArrangement,
  type PaneGeometry,
} from "../src/routeComposition/paneGeometry";
import {
  createPaneMotion,
  movingPaneGeometry,
  startPaneMotion,
  type PaneMotionState,
} from "../src/routeComposition/paneMotion";
import { startPresetMotion } from "../src/routeComposition/paneDividerGesture";
import { previewDivider, settledDividerPercent } from "../src/routeComposition/paneDividerGeometry";
import { COVERED_CATALOG_OPACITY } from "../src/routeComposition/paneMotionSpec";
import { WorkspaceCenterLayout } from "../src/routeComposition/WorkspaceCenterLayout";
import { WorkspacePaneFrame } from "../src/routeComposition/WorkspacePaneFrame";
import { colors, radii } from "../src/theme";
import { MessageListBoundary } from "../src/ui/MessageListBoundary";
import { SurfaceToneProvider } from "../src/ui/surfaceTone";
import { threadListLayout } from "../src/ui/thread-list-layout";
import { PaneCapabilityControls } from "./fixtures/PaneChromeControls";

let mockReducedMotion = false;
jest.mock("../src/rendering/reduced-motion-store", () => ({
  useReducedMotionPreference: () => mockReducedMotion,
}));

afterEach(() => {
  mockReducedMotion = false;
  jest.restoreAllMocks();
});

const FRAME = 1600;
const SIDEBAR = sidebarWidth(FRAME);
const LEFTS: readonly PaneArrangement["left"][] = ["alone", "beside", "covered", "under"];
const RIGHTS: readonly PaneArrangement["right"][] = ["beside", "cover", "offscreen"];

function arrangement(
  left: PaneArrangement["left"],
  right: PaneArrangement["right"],
): PaneArrangement {
  return {
    centerLeftRadius: left === "beside" ? radii.composer : 0,
    centerRightRadius: right === "beside" ? radii.composer : 0,
    left,
    right,
    sidebar: left !== "under",
  };
}

const COMBINATIONS = LEFTS.flatMap((left) =>
  RIGHTS.map((right) => [left, right, arrangement(left, right)] as const),
);

/** Plain stand-ins for shared values: the derivation reads and writes only through get/set. */
function motionState({
  frameWidth = FRAME,
  from,
  moving,
  progress,
  to,
}: {
  readonly frameWidth?: number;
  readonly from: PaneGeometry;
  readonly moving: boolean;
  readonly progress: number;
  readonly to: PaneArrangement;
}): PaneMotionState {
  const box = <Value,>(initial: Value) => {
    let value = initial;
    return {
      get: () => value,
      set: (next: Value) => {
        value = next;
      },
      get value() {
        return value;
      },
      set value(next: Value) {
        value = next;
      },
    };
  };
  // WHY: the worklets only call `get`/`set` and hand the frame ref to `measure`, which the tests
  // stub; a full Reanimated SharedValue and AnimatedRef need the native runtime.
  return {
    arrangement: box(to),
    drag: box(null),
    landing: box(null),
    generation: box(-1),
    dividerPressed: box(false),
    frameRef: { current: null },
    frameWidth: box(frameWidth),
    from: box(from),
    moving: box(moving),
    progress: box(progress),
  } as unknown as PaneMotionState;
}

it("captures a preset or navigation once and delegates a drag landing to the displayed transcript", () => {
  const motion = createPaneMotion();
  const capture = jest.fn();
  const unsubscribe = motion.subscribeCapture(capture);
  function applyLayout() {
    const generation = motion.claim();
    expect(generation).not.toBeNull();
    motion.captureBodies();
    // A preset press and its subsequent React commit both visit the same capture owner.
    motion.captureBodies();
    if (generation !== null) {
      motion.settle(generation);
    }
  }
  motion.rearrange(applyLayout);
  expect(capture).toHaveBeenCalledTimes(1);
  motion.resize(applyLayout);
  expect(capture).toHaveBeenCalledTimes(1);
  unsubscribe();
});

it("restores the exact visible width after releasing between percentage presets", () => {
  const width = 1600;
  const edge = 781;
  const percent = settledDividerPercent("left+center", edge, width);
  const rest = paneGeometry(
    { ...arrangement("beside", "offscreen"), catalogPercent: percent },
    width,
  );
  expect(rest.catalogWidth).toBeCloseTo(edge);
  expect(rest.centerWidth).toBeCloseTo(width - edge);
});

it("lays out both reading surfaces at the displayed edge through drag, reversal and landing", () => {
  const initial = { ...arrangement("covered", "beside"), centerPercent: 40 };
  const from = paneGeometry(initial, FRAME);
  const state = motionState({ from, moving: true, progress: 1, to: initial });
  for (const edge of [640, 760, 1090, 1122, 1500, 1600, 1000, 480, 320, 0, 640]) {
    state.drag.set(previewDivider("center+right", { edge, width: FRAME }, from));
    const clip = centerClipFrame(state).width;
    expect(clip === "100%" ? FRAME : clip).toBe(edge);
    expect(centerContentFrame(state).width).toBe(edge < FRAME * 0.3 ? FRAME * 0.3 : "100%");
    expect(rightFrame(state).width).toBe(Math.max(FRAME - edge, FRAME * 0.3));
  }
  state.drag.set(null);
  state.arrangement.set({ ...initial, centerPercent: 60 });
  for (const progress of [0, 0.4, 1]) {
    state.progress.set(progress);
    expect(centerClipFrame(state).width).toBeCloseTo(640 + 320 * progress);
    expect(rightFrame(state).width).toBeCloseTo(960 - 320 * progress);
  }
  state.moving.set(false);
  expect(centerContentFrame(state).width).toBe("100%");
});

it("starts the catalog at its actual split and only holds its width when covered", () => {
  const initial = { ...arrangement("beside", "offscreen"), catalogPercent: 40 };
  const from = paneGeometry(initial, FRAME);
  const state = motionState({ from, moving: true, progress: 0, to: initial });
  for (const edge of [640, 655, 780, 800, 720, 480, 340, 0, 500, 640]) {
    state.drag.set(previewDivider("left+center", { edge, width: FRAME }, from));
    expect(catalogFrame(state).width).toBe(Math.max(edge, FRAME * 0.3));
    // Even if the parent has already committed the next gesture sample, the trailing edge
    // must still coincide with that parent. A copied pixel width lags for one frame.
    expect(centerClipFrame(state).width).toBe("100%");
    expect(centerContentFrame(state).width).toBe("100%");
    expect(destinationFrame(state).left).toBe(edge);
  }
});

/** The frame the UI thread measures when a motion starts. */
function measureFrame(width: number | null): jest.SpyInstance {
  return jest
    .spyOn(Reanimated, "measure")
    .mockReturnValue(
      width === null ? null : { height: 800, pageX: 0, pageY: 0, width, x: 0, y: 0 },
    );
}

/** Every pane box's style for the state, as the animated styles read it. */
function frames(state: PaneMotionState) {
  return {
    catalog: catalogFrame(state),
    centerClip: centerClipFrame(state),
    centerContent: centerContentFrame(state),
    destination: destinationFrame(state),
    right: rightFrame(state),
  };
}

/** Holds the spring where it starts and returns the callback that settles it. */
function holdSpring(): () => void {
  let settle: ((finished?: boolean) => void) | undefined;
  jest.spyOn(Reanimated, "withSpring").mockImplementation((_to, _config, callback) => {
    settle = callback;
    return 0;
  });
  return () => {
    settle?.(true);
  };
}

describe("settled geometry of every pane combination", () => {
  it.each(COMBINATIONS)("places left %s with right %s", (left, right, target) => {
    const pane = paneGeometry(target, FRAME);
    const expectedDetailX = { alone: FRAME, beside: SIDEBAR, covered: 0, under: 0 }[left];
    expect(pane.detailX).toBe(expectedDetailX);
    expect(pane.catalogOpacity).toBe(left === "covered" ? COVERED_CATALOG_OPACITY : 1);
    expect(pane.catalogWidth).toBe(left === "beside" || left === "covered" ? SIDEBAR : FRAME);
    const visibleDetail = FRAME - expectedDetailX;
    const visibleRight =
      right === "cover" ? visibleDetail : right === "beside" ? visibleDetail / 2 : 0;
    expect(pane.detailVisibleWidth).toBe(visibleDetail);
    expect(pane.catalogVisibleWidth).toBe(expectedDetailX);
    expect(pane.rightVisibleWidth).toBe(visibleRight);
    expect(pane.centerClipWidth).toBe(visibleDetail - visibleRight);
    expect(pane.rightX).toBe(FRAME - visibleRight);
    expect(pane.centerLeftRadius).toBe(target.centerLeftRadius);
    expect(pane.centerRightRadius).toBe(target.centerRightRadius);
  });

  it("bounds the sidebar to a share of the frame", () => {
    expect(sidebarWidth(840)).toBe(SIDEBAR_MIN_WIDTH);
    expect(sidebarWidth(1200)).toBeCloseTo(408);
    expect(sidebarWidth(1600)).toBe(SIDEBAR_MAX_WIDTH);
  });
});

describe("settled panes belong to Yoga", () => {
  /** A style value Yoga resolves against the frame, or a constant that no measurement feeds. */
  const isRelative = (value: unknown): boolean =>
    value === 0 ||
    value === "auto" ||
    (typeof value === "string" && /^\d+%$/u.test(value)) ||
    value === SIDEBAR_MIN_WIDTH ||
    value === SIDEBAR_MAX_WIDTH ||
    value === V1_TWO_PANE_MIN_WIDTH - sidebarWidth(V1_TWO_PANE_MIN_WIDTH);

  it.each(COMBINATIONS)(
    "lays out left %s with right %s without pixels from a measurement",
    (_left, _right, target) => {
      const settled = frames(
        motionState({
          frameWidth: FRAME,
          from: paneGeometry(target, FRAME),
          moving: false,
          progress: 1,
          to: target,
        }),
      );
      // A stale frame width or start geometry changes nothing once the panes rest.
      const stale = frames(
        motionState({
          frameWidth: 700,
          from: paneGeometry(arrangement("covered", "cover"), 2400),
          moving: false,
          progress: 0.3,
          to: target,
        }),
      );
      expect(stale).toEqual(settled);
      for (const style of Object.values(settled)) {
        for (const key of ["left", "maxWidth", "minWidth", "width"] as const) {
          if (key in style) {
            expect(isRelative(Reflect.get(style, key))).toBe(true);
          }
        }
      }
    },
  );

  it("keeps the landed reading width across late native Stack layouts, then follows the screen", () => {
    const state = motionState({
      from: paneGeometry(arrangement("covered", "offscreen"), FRAME),
      moving: false,
      progress: 1,
      to: arrangement("beside", "offscreen"),
    });
    const split = FRAME - SIDEBAR;
    const viewWidth = (screen: number, frame: number) => {
      const max = landedViewportMaxWidth(state, frame, screen);
      return typeof max === "number" ? Math.min(screen, max) : screen;
    };
    expect([FRAME, FRAME - 20, split].map((screen) => viewWidth(screen, FRAME))).toEqual([
      split,
      split,
      split,
    ]);
    expect(landedViewportMaxWidth(state, FRAME, split)).toBe("100%");
    expect(landedViewportMaxWidth(state, FRAME, split + 0.25)).toBe("100%");
    expect(viewWidth(FRAME, FRAME + 0.0001)).toBeCloseTo(split);
    expect(viewWidth(1100, 1600)).toBe(1100);
    expect(landedViewportMaxWidth(state, 0, FRAME)).toBe("100%");
  });

  it("keeps only the covered catalog chrome collapsed in a settled center and right split", () => {
    const state = motionState({
      frameWidth: 700,
      from: paneGeometry(arrangement("beside", "offscreen"), 2400),
      moving: false,
      progress: 0.3,
      to: arrangement("covered", "beside"),
    });
    expect(currentChromeInset(state, "catalog")).toBe("100%");
    for (const box of ["center", "destination", "right"] as const) {
      expect(currentChromeInset(state, box)).toBe(0);
    }
  });
});

describe("one progress derives every pane property", () => {
  const pairs = COMBINATIONS.flatMap(([fromLeft, fromRight, from]) =>
    COMBINATIONS.map(
      ([toLeft, toRight, to]) =>
        [`${fromLeft}/${fromRight}`, `${toLeft}/${toRight}`, from, to] as const,
    ),
  );

  it.each(pairs)(
    "moves %s to %s from one progress",
    (_from, _to, fromArrangement, toArrangement) => {
      const from = paneGeometry(fromArrangement, FRAME);
      const to = paneGeometry(toArrangement, FRAME);
      const positions = [
        "catalogOpacity",
        "catalogVisibleWidth",
        "catalogWidth",
        "centerWidth",
        "detailWidth",
        "rightWidth",
        "centerClipWidth",
        "centerLeftRadius",
        "centerRightRadius",
        "detailVisibleWidth",
        "detailX",
        "rightVisibleWidth",
        "rightX",
      ] as const;
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        const pane = interpolatePaneGeometry(from, to, progress);
        for (const key of positions) {
          expect(pane[key]).toBeCloseTo(from[key] + (to[key] - from[key]) * progress);
        }
      }
    },
  );

  it("is a pure function of its inputs", () => {
    const from = paneGeometry(arrangement("beside", "offscreen"), FRAME);
    const to = paneGeometry(arrangement("beside", "beside"), FRAME);
    const snapshot = { ...from };
    expect(interpolatePaneGeometry(from, to, 0.4)).toEqual(interpolatePaneGeometry(from, to, 0.4));
    expect(from).toEqual(snapshot);
  });

  it("keeps the center and right panes on one shared edge while the catalog slides away", () => {
    const from = paneGeometry(arrangement("beside", "beside"), FRAME);
    const to = paneGeometry(arrangement("covered", "beside"), FRAME);
    for (const progress of [0.1, 0.5, 0.9]) {
      const pane = interpolatePaneGeometry(from, to, progress);
      expect(pane.rightX).toBeCloseTo(pane.detailX + pane.centerClipWidth);
    }
  });

  it("reveals the center header from zero at the PR divider, including after a reversal", () => {
    const split = arrangement("covered", "beside");
    const full = arrangement("covered", "cover");
    const state = motionState({
      from: paneGeometry(full, FRAME),
      moving: true,
      progress: 0,
      to: split,
    });
    for (const progress of [0, 0.25, 0.5, 0.75, 1, 1.01]) {
      state.progress.set(progress);
      const pane = movingPaneGeometry(state);
      const edge = (Math.min(progress, 1) * FRAME) / 2;
      expect(currentChromeInset(state, "center")).toBeCloseTo(pane.centerWidth - edge);
      expect(pane.centerClipWidth).toBeCloseTo(edge);
      expect(pane.rightX).toBeCloseTo(edge);
      expect(pane.rightVisibleWidth).toBeCloseTo(FRAME - edge);
    }
    state.progress.set(0.5);
    state.from.set(movingPaneGeometry(state));
    state.arrangement.set(full);
    state.progress.set(0);
    expect(movingPaneGeometry(state).centerClipWidth).toBe(FRAME / 4);
    state.progress.set(0.5);
    expect(movingPaneGeometry(state).centerClipWidth).toBe(FRAME / 8);
    state.progress.set(1);
    expect(movingPaneGeometry(state).centerClipWidth).toBe(0);
  });

  it("frames every moving pane box in explicit pixels from the one progress", () => {
    const from = paneGeometry(arrangement("beside", "offscreen"), FRAME);
    const to = arrangement("covered", "beside");
    const state = motionState({ from, moving: true, progress: 0.3, to });
    const pane = interpolatePaneGeometry(from, paneGeometry(to, FRAME), 0.3);
    expect(movingPaneGeometry(state)).toEqual(pane);
    expect(frames(state)).toEqual({
      catalog: {
        maxWidth: pane.catalogWidth,
        minWidth: pane.catalogWidth,
        opacity: pane.catalogOpacity,
        width: pane.catalogWidth,
      },
      centerClip: {
        borderBottomRightRadius: pane.centerRightRadius,
        borderTopRightRadius: pane.centerRightRadius,
        width: pane.centerClipWidth,
      },
      centerContent: { width: pane.centerWidth > pane.centerClipWidth ? pane.centerWidth : "100%" },
      destination: {
        borderBottomLeftRadius: pane.centerLeftRadius,
        borderTopLeftRadius: pane.centerLeftRadius,
        flexGrow: 0,
        left: pane.detailX,
        minWidth: 0,
        position: "absolute",
        width: pane.detailWidth,
      },
      right: {
        left: pane.rightX - pane.detailX,
        width: pane.rightWidth,
      },
    });
  });
});

describe("starting a rearrangement on the UI thread", () => {
  it("settles into Yoga without a spring when motion is not animated", () => {
    const spring = jest.spyOn(Reanimated, "withSpring");
    const settled = jest.fn();
    const next = arrangement("beside", "beside");
    const state = motionState({
      from: paneGeometry(arrangement("beside", "offscreen"), FRAME),
      moving: true,
      progress: 0.4,
      to: arrangement("beside", "offscreen"),
    });

    startPaneMotion(state, { animate: false, generation: 1, next, onSettled: settled });

    expect(spring).not.toHaveBeenCalled();
    expect(state.moving.get()).toBe(false);
    expect(frames(state)).toEqual(
      frames(
        motionState({ from: paneGeometry(next, FRAME), moving: false, progress: 1, to: next }),
      ),
    );
    expect(settled).not.toHaveBeenCalled();
  });

  it("animates a pressed split from its visible edge and keeps its progress when React commits", () => {
    const finish = holdSpring();
    measureFrame(1000);
    const current = { ...arrangement("beside", "offscreen"), catalogPercent: 40 };
    const state = motionState({
      from: paneGeometry(current, 1000),
      moving: false,
      progress: 1,
      to: current,
    });
    const onSettled = jest.fn();
    startPresetMotion(state, { pair: "left+center", percent: 30 }, { generation: 3, onSettled });
    expect(state.landing.get()?.centerWidth).toBe(700);
    expect(movingPaneGeometry(state).detailX).toBe(400);
    state.progress.set(0.5);
    expect(movingPaneGeometry(state).detailX).toBe(350);
    startPaneMotion(state, {
      animate: true,
      generation: 3,
      next: { ...current, catalogPercent: 30 },
      onSettled,
    });
    expect(movingPaneGeometry(state).detailX).toBe(350);
    finish();
    expect(onSettled).toHaveBeenCalledWith(3);
    expect(state.moving.get()).toBe(false);
  });

  it("takes the motion's ends from the frame measured now, not an earlier width", () => {
    const settle = holdSpring();
    measureFrame(1200);
    const previous = arrangement("beside", "offscreen");
    const next = arrangement("covered", "beside");
    // The panes rest; the last motion ran in a frame that has since changed size.
    const state = motionState({
      frameWidth: FRAME,
      from: paneGeometry(arrangement("covered", "cover"), FRAME),
      moving: false,
      progress: 1,
      to: previous,
    });

    startPaneMotion(state, { animate: true, generation: 3, next, onSettled: jest.fn() });

    expect(state.moving.get()).toBe(true);
    expect(state.from.get()).toEqual(paneGeometry(previous, 1200));
    // At the start every box stands exactly where Yoga had laid it out in the measured frame.
    expect(movingPaneGeometry(state)).toEqual(
      interpolatePaneGeometry(paneGeometry(previous, 1200), paneGeometry(next, 1200), 0),
    );
    settle();
  });

  it("uses explicit pixels only while moving and releases them to Yoga when it settles", () => {
    const settle = holdSpring();
    measureFrame(1200);
    const settled = jest.fn();
    const next = arrangement("covered", "beside");
    const state = motionState({
      from: paneGeometry(arrangement("beside", "offscreen"), FRAME),
      moving: false,
      progress: 1,
      to: arrangement("beside", "offscreen"),
    });

    startPaneMotion(state, { animate: true, generation: 7, next, onSettled: settled });
    state.progress.set(0.5);
    const moving = frames(state);
    expect(typeof moving.catalog.width).toBe("number");
    expect(moving.destination.position).toBe("absolute");
    expect(typeof moving.right.width).toBe("number");
    expect(settled).not.toHaveBeenCalled();

    state.progress.set(1);
    // The explicit end shows every pane where Yoga lays it out from the rest frames; only the
    // content layout widths, which held the larger end, change as the boxes return to Yoga.
    const end = movingPaneGeometry(state);
    const target = paneGeometry(next, 1200);
    for (const key of [
      "catalogOpacity",
      "catalogVisibleWidth",
      "centerClipWidth",
      "detailVisibleWidth",
      "detailX",
      "rightVisibleWidth",
      "rightX",
    ] as const) {
      expect(end[key]).toBeCloseTo(target[key]);
    }
    settle();

    expect(state.moving.get()).toBe(false);
    expect(frames(state)).toEqual(
      frames(
        motionState({ from: paneGeometry(next, FRAME), moving: false, progress: 1, to: next }),
      ),
    );
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledWith(7);
  });

  it("springs one progress from where an interrupted motion stands and settles once", () => {
    const spring = jest.spyOn(Reanimated, "withSpring");
    measureFrame(FRAME);
    const settled = jest.fn();
    const from = paneGeometry(arrangement("beside", "offscreen"), FRAME);
    const previous = arrangement("beside", "beside");
    const state = motionState({ from, moving: true, progress: 0.5, to: previous });
    const standing = interpolatePaneGeometry(from, paneGeometry(previous, FRAME), 0.5);

    startPaneMotion(state, {
      animate: true,
      generation: 7,
      next: arrangement("covered", "beside"),
      onSettled: settled,
    });

    expect(spring).toHaveBeenCalledTimes(1);
    expect(spring.mock.calls[0]?.[0]).toBe(1);
    expect(state.from.get()).toEqual(standing);
    expect(state.arrangement.get()).toEqual(arrangement("covered", "beside"));
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledWith(7);
  });

  it("settles at once into Yoga when the frame has no layout to measure", () => {
    const spring = jest.spyOn(Reanimated, "withSpring");
    measureFrame(null);
    const settled = jest.fn();
    const next = arrangement("covered", "beside");
    const state = motionState({
      from: paneGeometry(arrangement("beside", "offscreen"), FRAME),
      moving: false,
      progress: 1,
      to: arrangement("beside", "offscreen"),
    });

    startPaneMotion(state, { animate: true, generation: 4, next, onSettled: settled });

    expect(spring).not.toHaveBeenCalled();
    expect(state.moving.get()).toBe(false);
    expect(state.arrangement.get()).toEqual(next);
    expect(settled).toHaveBeenCalledWith(4);
  });
});

function PaneContent({ name }: { readonly name: string }): React.JSX.Element {
  return (
    <View>
      <Text testID={`${name}-content`}>{name}</Text>
      <PaneCapabilityControls name={name} />
    </View>
  );
}

function Workspace({
  desktop = true,
  right = true,
}: {
  readonly desktop?: boolean;
  readonly right?: boolean;
}): React.JSX.Element {
  return (
    <WorkspacePaneFrame
      catalog={<PaneContent name="left" />}
      catalogFocused={false}
      catalogStatus="present"
      desktop={desktop}
      detail={
        <WorkspaceCenterLayout
          active
          center={{ capabilities: {}, content: <PaneContent name="center" />, testID: "center" }}
          right={
            right
              ? {
                  capabilities: { close: jest.fn(), fullscreen: true },
                  content: <PaneContent name="right" />,
                  testID: "right",
                }
              : null
          }
          testID="center-layout"
        />
      }
      presentation={desktop ? { kind: "wide" } : { kind: "detailOnly" }}
      viewportWidth={FRAME}
    />
  );
}

describe("pane motion in the frame", () => {
  it("springs an intentional rearrangement once and snaps it under reduced motion", () => {
    for (const reduced of [false, true]) {
      mockReducedMotion = reduced;
      measureFrame(FRAME);
      const spring = jest.spyOn(Reanimated, "withSpring");
      const view = render(<Workspace />);
      spring.mockClear();
      fireEvent.press(view.getByLabelText("Open right fullscreen"));
      if (reduced) {
        expect(spring).not.toHaveBeenCalled();
      } else {
        expect(spring).toHaveBeenCalled();
      }
      expect(view.getByLabelText("Exit right fullscreen")).toBeVisible();
      view.unmount();
      spring.mockRestore();
    }
  });

  it("does not spring a change that is not a rearrangement", () => {
    const spring = jest.spyOn(Reanimated, "withSpring");
    const view = render(<Workspace right={false} />);
    view.rerender(<Workspace />);
    expect(spring).not.toHaveBeenCalled();
    expect(view.getByTestId("right")).toBeVisible();
  });
});

describe("right pane insets", () => {
  it("keeps the left pane's edge inset on both sides of the right pane", () => {
    // The left pane's reference: its header controls end this far from the pane edge.
    const catalogHeader = render(
      <ThreadListHeaderRow testID="catalog-header">
        <Text>Threads</Text>
      </ThreadListHeaderRow>,
    );
    const reference = StyleSheet.flatten(
      catalogHeader.getByTestId("catalog-header").props["style"],
    );
    catalogHeader.unmount();
    expect(reference.paddingRight).toBe(threadListLayout.edgeInset);

    const view = render(<Workspace />);
    expect(view.getByTestId("right")).toHaveStyle({ paddingHorizontal: reference.paddingRight });
  });

  it("adds no gutter on a phone, where the chat covers the whole screen", () => {
    const view = render(<Workspace desktop={false} />);
    expect(view.getByTestId("right")).not.toHaveStyle({
      paddingHorizontal: threadListLayout.edgeInset,
    });
  });
});

describe("a chat in the recessed right pane paints no inner surface", () => {
  const listInsets = { bottom: 0, top: 0 };

  it("leaves the transcript boundary transparent in both tones", () => {
    for (const tone of ["raised", "recessed"] as const) {
      const view = render(
        <SurfaceToneProvider value={tone}>
          <MessageListBoundary
            contentInsets={listInsets}
            loadingKey="k"
            state={{ status: "ready" }}
          >
            <Text>row</Text>
          </MessageListBoundary>
        </SurfaceToneProvider>,
      );
      expect(view.getByTestId("message-list-boundary")).not.toHaveStyle({
        backgroundColor: expect.any(String) as string,
      });
      view.unmount();
    }
  });

  it("covers a loading transcript in the host canvas color", () => {
    const expected = { raised: colors.conversationSurface, recessed: colors.threadListSurface };
    for (const tone of ["raised", "recessed"] as const) {
      const view = render(
        <SurfaceToneProvider value={tone}>
          <MessageListBoundary
            contentInsets={listInsets}
            loadingKey="k"
            state={{ status: "loading" }}
          >
            <Text>row</Text>
          </MessageListBoundary>
        </SurfaceToneProvider>,
      );
      act(() => undefined);
      expect(
        view.getByTestId("message-list-pending-overlay", { includeHiddenElements: true }),
      ).toHaveStyle({ backgroundColor: expected[tone] });
      view.unmount();
    }
  });

  it("paints an empty transcript in the recessed frame color and keeps raised chats unchanged", () => {
    const expected = { raised: colors.conversationSurface, recessed: colors.threadListSurface };
    for (const tone of ["raised", "recessed"] as const) {
      const view = render(
        <SurfaceToneProvider value={tone}>
          <ConversationEmptyState
            cwd="/workspace"
            historyActivityModel={null}
            historyActivityResourceId={null}
            newChat={false}
            onChangeWorkspaceMode={undefined}
            openProjectPicker={jest.fn()}
            threadSearchActive={false}
            workspaceMode="current"
            workspaceSupport={null}
          />
        </SurfaceToneProvider>,
      );
      expect(view.getByTestId("conversation-empty-state")).toHaveStyle({
        backgroundColor: expected[tone],
      });
      view.unmount();
    }
  });
});
