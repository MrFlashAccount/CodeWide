import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { Dimensions } from "react-native";

import { WindowDiagnostics } from "../src/features/diagnostics/WindowDiagnostics";
import { workspaceCatalogDiagnostics } from "../src/data/workspaceCatalogDiagnostics";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => undefined) }));

jest.mock("../src/native/windowDiagnostics", () => ({
  windowDiagnosticsPort: () => ({
    captureReport: async () => "NATIVE_GEOMETRY_HISTORY",
    getRecording: async () => false,
    setRecording: async (enabled: boolean) => enabled,
    status: "available",
  }),
}));

it("keeps recording outside settings and exports windowed evidence after returning fullscreen", async () => {
  const initial = Dimensions.get("window");
  const screen = Dimensions.get("screen");
  let view = render(<WindowDiagnostics />);
  await waitFor(() => {
    expect(view.getByLabelText("Record window diagnostics")).toBeEnabled();
  });
  fireEvent(view.getByLabelText("Record window diagnostics"), "valueChange", true);
  await waitFor(() => {
    expect(view.getByLabelText("Record window diagnostics")).toBeChecked();
  });
  view.unmount();

  workspaceCatalogDiagnostics.record({
    catalog: "missing-route",
    desktop: true,
    focused: false,
    type: "navigation",
    viewportWidth: 900,
  });

  act(() => {
    Dimensions.set({ screen, window: { ...initial, scale: 1.5, width: 320 } });
  });
  act(() => {
    Dimensions.set({ screen, window: { ...initial, scale: 3, width: 900 } });
  });

  view = render(<WindowDiagnostics />);
  expect(view.getByLabelText("Record window diagnostics")).toBeChecked();
  fireEvent(view.getByLabelText("Record window diagnostics"), "valueChange", false);
  await waitFor(() => {
    expect(view.getByLabelText("Record window diagnostics")).not.toBeChecked();
  });
  act(() => {
    Dimensions.set({ screen, window: { ...initial, width: 777 } });
  });
  fireEvent.press(view.getByLabelText("Copy window report"));
  await waitFor(() => {
    expect(view.getByText("Copied")).toBeVisible();
  });

  const report = jest.mocked(Clipboard.setStringAsync).mock.calls[0]?.[0];
  expect(report).toContain("NATIVE_GEOMETRY_HISTORY");
  expect(report).toContain("Workspace catalog rendering");
  expect(report).toContain('"catalog": "missing-route"');
  expect(report).toContain('"width": 320');
  expect(report).toContain('"width": 900');
  expect(report).not.toContain('"width": 777');

  fireEvent(view.getByLabelText("Record window diagnostics"), "valueChange", true);
  await waitFor(() => {
    expect(view.getByLabelText("Record window diagnostics")).toBeChecked();
  });
  fireEvent(view.getByLabelText("Record window diagnostics"), "valueChange", false);
  await waitFor(() => {
    expect(view.getByLabelText("Record window diagnostics")).not.toBeChecked();
  });
  fireEvent.press(view.getByLabelText("Copy window report"));
  await waitFor(() => {
    expect(jest.mocked(Clipboard.setStringAsync)).toHaveBeenCalledTimes(2);
  });
  const nextReport = jest.mocked(Clipboard.setStringAsync).mock.calls[1]?.[0];
  expect(nextReport).toContain('"width": 777');
  expect(nextReport).not.toContain('"width": 320');
  view.unmount();
  Dimensions.set({ screen, window: initial });
});

it("bounds catalog history while retaining the latest zero-size and unmount evidence", () => {
  workspaceCatalogDiagnostics.record({
    catalog: "missing-descriptor",
    desktop: true,
    focused: false,
    type: "navigation",
    viewportWidth: 1024,
  });
  workspaceCatalogDiagnostics.record({
    height: 600,
    surface: "pane",
    type: "layout",
    width: 12_345,
  });
  workspaceCatalogDiagnostics.record({ height: 600, surface: "pane", type: "layout", width: 320 });
  for (let index = 0; index < 80; index += 1) {
    workspaceCatalogDiagnostics.record({
      height: 0,
      surface: "content",
      type: "layout",
      width: index,
    });
  }
  workspaceCatalogDiagnostics.record({ state: "unmounted", type: "content" });
  const report = workspaceCatalogDiagnostics.report();
  expect(report).not.toContain('"width": 12345');
  expect(report).toContain('"width": 79');
  expect(report).toContain('"height": 0');
  expect(report).toContain('"state": "unmounted"');
  // Layout churn must not evict the last navigation observation needed to diagnose a blank pane.
  expect(report).toContain('"catalog": "missing-descriptor"');
});
