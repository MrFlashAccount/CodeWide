import { act, fireEvent, render } from "@testing-library/react-native";
import { DeviceEventEmitter } from "react-native";
import type { Gesture } from "react-native-gesture-handler";
import { State } from "react-native-gesture-handler";
import { fireGestureHandler, getByGestureTestId } from "react-native-gesture-handler/jest-utils";
import * as Haptics from "expo-haptics";
import { SwipeDiscardAction } from "../src/ui/SwipeDiscardAction";

// Native adapters (RNGH, Reanimated, icons and haptics) use the configured Node
// substitutes; all gesture callbacks and action dispatch are the real component.
interface Point {
  pointers?: number;
  x: number;
  y: number;
}
interface Options {
  disabled: boolean;
  discard: boolean;
  steer: boolean;
}
const ENABLED: Options = { disabled: false, discard: true, steer: true };

function mount(options: Options = ENABLED) {
  const discard = jest.fn();
  const steer = jest.fn();
  const press = jest.fn();
  const longPress = jest.fn();
  const view = render(
    <SwipeDiscardAction
      accessibilityLabel="Send message"
      disabled={options.disabled}
      discardEnabled={options.discard}
      icon="arrow-up"
      iconColor="white"
      onDiscard={discard}
      onLongPress={longPress}
      onPress={press}
      onSteer={steer}
      steerEnabled={options.steer}
      style={{ height: 48, width: 48 }}
    />,
  );
  function swipe(points: readonly Point[], cancelled = false) {
    const last = points.at(-1) ?? { x: 0, y: 0 };
    act(() => {
      fireGestureHandler<ReturnType<typeof Gesture.Pan>>(getByGestureTestId("composer-send-pan"), [
        { numberOfPointers: 1, state: State.BEGAN, translationX: 0, translationY: 0 },
        // Android PanGestureHandler.activate resets translation before ACTIVE.
        { numberOfPointers: 1, state: State.ACTIVE, translationX: 0, translationY: 0 },
        ...points.map((point) => ({
          numberOfPointers: point.pointers ?? 1,
          state: State.ACTIVE,
          translationX: point.x,
          translationY: point.y,
        })),
        {
          numberOfPointers: 1,
          state: cancelled ? State.CANCELLED : State.END,
          translationX: last.x,
          translationY: last.y,
        },
      ]);
    });
  }
  return { discard, longPress, press, steer, swipe, view };
}

it("keeps the send button mounted without rendering either hidden swipe icon at rest", () => {
  const { view } = mount();
  const button = view.getByRole("button", { name: "Send message" });
  expect(view.queryByText("trash-outline")).toBeNull();
  expect(view.queryByText("navigate-outline")).toBeNull();
  expect(button).toBeVisible();
});

it.each([
  { x: -20, y: 0, visible: "trash-outline", hidden: "navigate-outline" },
  { x: 0, y: -20, visible: "navigate-outline", hidden: "trash-outline" },
])(
  "shows only the locked $visible direction until the gesture is cancelled",
  ({ x, y, visible, hidden }) => {
    const { view, discard, steer } = mount();
    const { handlerTag } = getByGestureTestId("composer-send-pan");
    const event = { handlerTag, numberOfPointers: 1, translationX: x, translationY: y };
    act(() => {
      DeviceEventEmitter.emit("onGestureHandlerStateChange", {
        ...event,
        oldState: State.UNDETERMINED,
        state: State.BEGAN,
      });
      DeviceEventEmitter.emit("onGestureHandlerStateChange", {
        ...event,
        oldState: State.BEGAN,
        state: State.ACTIVE,
      });
      DeviceEventEmitter.emit("onGestureHandlerEvent", { ...event, state: State.ACTIVE });
    });
    expect(view.getByText(visible)).toBeOnTheScreen();
    expect(view.queryByText(hidden)).toBeNull();
    act(() =>
      DeviceEventEmitter.emit("onGestureHandlerStateChange", {
        ...event,
        oldState: State.ACTIVE,
        state: State.CANCELLED,
      }),
    );
    expect(view.queryByText(visible)).toBeNull();
    expect(discard).not.toHaveBeenCalled();
    expect(steer).not.toHaveBeenCalled();
  },
);

it("discards on a left swipe after Android's zero-translation activation", () => {
  const f = mount();
  f.swipe([
    { x: -12, y: 0 },
    { x: -70, y: 0 },
  ]);
  expect(f.discard).toHaveBeenCalledTimes(1);
  expect(f.steer).not.toHaveBeenCalled();
  expect(f.press).not.toHaveBeenCalled();
});

it("steers on an upward swipe after zero-translation activation", () => {
  const f = mount();
  f.swipe([
    { x: 0, y: -12 },
    { x: 0, y: -70 },
  ]);
  expect(f.steer).toHaveBeenCalledTimes(1);
  expect(f.discard).not.toHaveBeenCalled();
});

it("keeps direction locked when the drag changes axis", () => {
  const f = mount();
  f.swipe([
    { x: -12, y: 0 },
    { x: -70, y: -100 },
  ]);
  expect(f.discard).toHaveBeenCalledTimes(1);
  expect(f.steer).not.toHaveBeenCalled();
});

it.each([
  [{ x: -20, y: 0 }],
  [
    { x: -70, y: 0 },
    { x: -10, y: 0 },
  ],
  [
    { x: 15, y: 0 },
    { x: -80, y: 0 },
  ],
  [
    { x: 0, y: 15 },
    { x: 0, y: -80 },
  ],
  [
    { x: -20, y: 0 },
    { pointers: 2, x: -70, y: 0 },
    { x: -90, y: 0 },
  ],
])(
  "does not dispatch a short, retracted, rejected-direction or multitouch gesture (%#)",
  (...points: Point[]) => {
    const f = mount();
    f.swipe(points);
    expect(f.discard).not.toHaveBeenCalled();
    expect(f.steer).not.toHaveBeenCalled();
  },
);

it("does not dispatch on cancellation", () => {
  const f = mount();
  f.swipe([{ x: -70, y: 0 }], true);
  expect(f.discard).not.toHaveBeenCalled();
});

it("allows discard while sending is disabled, but rejects steer", () => {
  const f = mount({ disabled: true, discard: true, steer: true });
  f.swipe([{ x: 0, y: -70 }]);
  f.swipe([{ x: -70, y: 0 }]);
  expect(f.steer).not.toHaveBeenCalled();
  expect(f.discard).toHaveBeenCalledTimes(1);
});

it("retains tap and long-press actions", () => {
  const f = mount();
  const button = f.view.getByLabelText("Send message");
  fireEvent.press(button);
  fireEvent(button, "longPress");
  expect(f.press).toHaveBeenCalledTimes(1);
  expect(f.longPress).toHaveBeenCalledTimes(1);
  expect(f.discard).not.toHaveBeenCalled();
  expect(f.steer).not.toHaveBeenCalled();
});

it("plays only one threshold haptic per gesture", () => {
  const haptic = jest.spyOn(Haptics, "impactAsync");
  const f = mount();
  f.swipe([
    { x: -60, y: 0 },
    { x: -70, y: 0 },
    { x: -10, y: 0 },
    { x: -80, y: 0 },
  ]);
  expect(haptic).toHaveBeenCalledTimes(1);
  haptic.mockRestore();
});
