import { act, fireEvent, render } from "@testing-library/react-native";
import { StyleSheet, View } from "react-native";

import { GlobalVoiceEntryAction } from "../src/features/threadList/GlobalVoiceEntryAction";
import { writeGlobalVoiceOrbStylePreference } from "../src/data/globalVoiceOrbStylePreference";

it("hands the idle mini action orb off and removes the duplicate while the session is active", () => {
  const onToggle = jest.fn();
  const view = render(<GlobalVoiceEntryAction onToggle={onToggle} orbState="idle" state="idle" />);
  const visibleSlotWidth = StyleSheet.flatten(
    view.getByTestId("global-voice-slot").props["style"],
  ).width;

  expect(
    view.getByTestId("global-voice-orb", { includeHiddenElements: true }).props["orbState"],
  ).toBe("disabled");
  expect(visibleSlotWidth).toBeGreaterThan(0);
  expect(view.getByTestId("global-voice-slot").props["layout"]).toBeUndefined();
  view.rerender(
    <GlobalVoiceEntryAction onToggle={onToggle} orbState="connecting" state="starting" />,
  );
  expect(StyleSheet.flatten(view.getByTestId("global-voice-slot").props["style"]).width).toBe(
    visibleSlotWidth,
  );
  expect(view.queryByTestId("global-voice-orb", { includeHiddenElements: true })).toBeNull();
  expect(view.getByTestId("global-voice-orb-anchor", { includeHiddenElements: true })).toBeTruthy();
  expect(view.queryByRole("button")).toBeNull();
  view.rerender(<GlobalVoiceEntryAction onToggle={onToggle} orbState="idle" state="idle" />);
  expect(StyleSheet.flatten(view.getByTestId("global-voice-slot").props["style"]).width).toBe(
    visibleSlotWidth,
  );
});

it.each(["starting", "active", "reconnecting", "stopping"] as const)(
  "keeps the mini action empty during %s so only the floating orb is visible",
  (state) => {
    const view = render(
      <GlobalVoiceEntryAction onToggle={jest.fn()} orbState="disabled" state={state} />,
    );
    expect(view.queryByTestId("global-voice-progress")).toBeNull();
    expect(view.queryByTestId("global-voice-orb", { includeHiddenElements: true })).toBeNull();
    expect(
      view.getByTestId("global-voice-orb-anchor", { includeHiddenElements: true }),
    ).toBeTruthy();
    expect(view.queryByRole("button")).toBeNull();
  },
);

it("does not animate mounting, ordinary layout changes or remounting after navigation", () => {
  const onToggle = jest.fn();
  let view = render(<GlobalVoiceEntryAction onToggle={onToggle} orbState="idle" state="idle" />);
  const orb = view.getByTestId("global-voice-orb", { includeHiddenElements: true });
  for (const y of [100, 0, 160]) {
    fireEvent(view.getByTestId("global-voice-slot"), "layout", {
      nativeEvent: { layout: { height: 48, width: 48, x: 200, y } },
    });
    expect(view.getByTestId("global-voice-orb", { includeHiddenElements: true })).toBe(orb);
  }
  expect(onToggle).not.toHaveBeenCalled();
  // Spatial animation is explicitly forbidden on every header wrapper, not only on the orb.
  for (const node of view.UNSAFE_getAllByType(View)) {
    expect(node.props["layout"]).toBeUndefined();
    expect(node.props["entering"]).toBeUndefined();
    expect(node.props["exiting"]).toBeUndefined();
  }
  view.unmount();
  view = render(<GlobalVoiceEntryAction onToggle={onToggle} orbState="idle" state="idle" />);
  for (const node of view.UNSAFE_getAllByType(View)) {
    expect(node.props["entering"]).toBeUndefined();
    expect(node.props["exiting"]).toBeUndefined();
  }
  view.unmount();
});

it("returns the failed orb to its muted inactive appearance after three seconds", () => {
  jest.useFakeTimers();
  try {
    const view = render(
      <GlobalVoiceEntryAction onToggle={jest.fn()} orbState="error" state="idle" />,
    );
    expect(
      view.getByTestId("global-voice-orb", { includeHiddenElements: true }).props["orbState"],
    ).toBe("error");

    act(() => {
      jest.advanceTimersByTime(2999);
    });
    expect(
      view.getByTestId("global-voice-orb", { includeHiddenElements: true }).props["orbState"],
    ).toBe("error");

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(
      view.getByTestId("global-voice-orb", { includeHiddenElements: true }).props["orbState"],
    ).toBe("disabled");
  } finally {
    jest.useRealTimers();
  }
});

it("reacts to a persisted orb-style change without remounting", async () => {
  await act(async () => {
    await writeGlobalVoiceOrbStylePreference("nebula");
  });
  const view = render(<GlobalVoiceEntryAction onToggle={jest.fn()} orbState="idle" state="idle" />);
  const firstOrb = view.getByTestId("global-voice-orb", { includeHiddenElements: true });
  expect(firstOrb.props["orbStyle"]).toBe("nebula");

  await act(async () => {
    await writeGlobalVoiceOrbStylePreference("particles");
  });

  expect(view.getByTestId("global-voice-orb", { includeHiddenElements: true })).toBe(firstOrb);
  expect(firstOrb.props["orbStyle"]).toBe("particles");

  await act(async () => {
    await writeGlobalVoiceOrbStylePreference("nebula");
  });
});
