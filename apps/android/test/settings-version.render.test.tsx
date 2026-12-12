import { act, fireEvent, render } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { emitTestStateChangeEvent } from "expo-updates";

import { Linking } from "react-native";

import { otaBuildLabel, settingsApkBuild } from "../src/features/settings/settingsOta";
import { SettingsVersion } from "../src/features/settings/SettingsVersion";

jest.mock("expo-updates/build/ExpoUpdates", () => ({
  addListener: () => ({ remove() {} }),
  initialContext: { sequenceNumber: 0 },
  isEnabled: true,
  updateId: "12345678-0000-4000-8000-000000000001",
}));

it("keeps version copyable without a selectable Android focus anchor", () => {
  const copy = jest.spyOn(Clipboard, "setStringAsync");
  const result = render(<SettingsVersion update={null} version="0.2.122" />);
  const version = result.getByTestId("settings-version");
  expect(version.props["selectable"]).toBe(false);
  fireEvent(version, "longPress");
  expect(copy).toHaveBeenLastCalledWith(
    expect.stringContaining("12345678-0000-4000-8000-000000000001"),
  );
  expect(result.queryByTestId("settings-version-update")).toBeNull();
  result.rerender(<SettingsVersion update={null} version="0.2.123" />);
  fireEvent(result.getByTestId("settings-version"), "accessibilityAction", {
    nativeEvent: { actionName: "copy" },
  });
  expect(copy).toHaveBeenLastCalledWith(expect.stringContaining("Version 0.2.123"));
  copy.mockRestore();
});

it("offers a newer Android release through GitHub", () => {
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
  const result = render(
    <SettingsVersion
      update={{
        latestVersion: "0.5.0",
        releaseUrl: "https://github.com/MrFlashAccount/CodeWide/releases/latest",
      }}
      version="0.2.231"
    />,
  );
  expect(result.getByText("Update to 0.5.0")).toBeTruthy();
  fireEvent.press(result.getByTestId("settings-version-update"));
  expect(open).toHaveBeenCalledWith("https://github.com/MrFlashAccount/CodeWide/releases/latest");
  open.mockRestore();
});

it("distinguishes the installed build from an OTA that will run on restart", () => {
  const build = settingsApkBuild("0.0.0.0-native-28981730", "0.2.240");
  const result = render(
    <SettingsVersion buildCode={build.code} update={null} version={build.version} />,
  );
  const installed = "Version 0.0.0.0 (28981730) · OTA 12345678";
  expect(result.getByText(installed)).toBeTruthy();
  expect(result.getByText("OTA updates · Not checked yet")).toBeTruthy();
  const checked = {
    downloadProgress: 0,
    isChecking: false,
    isDownloading: false,
    isRestarting: false,
    isStartupProcedureRunning: false,
    isUpdateAvailable: false,
    isUpdatePending: false,
    lastCheckForUpdateTime: new Date(),
    restartCount: 0,
    sequenceNumber: 1,
  };
  act(() => {
    emitTestStateChangeEvent({ context: checked });
  });
  expect(result.getByText("No OTA updates")).toBeTruthy();
  const target = {
    assets: [],
    createdAt: "2026-01-01T00:00:00Z",
    id: "abcdef01-0000-4000-8000-000000000002",
    launchAsset: { url: "https://example.test/update.bundle" },
    metadata: {},
    runtimeVersion: "0.0.0.0-native-28981730",
  };
  const available = {
    ...checked,
    isUpdateAvailable: true,
    latestManifest: target,
    sequenceNumber: checked.sequenceNumber + 1,
  };
  act(() => {
    emitTestStateChangeEvent({ context: available });
  });
  expect(result.getByText("OTA abcdef01 available")).toBeTruthy();
  act(() => {
    emitTestStateChangeEvent({
      context: {
        ...available,
        downloadedManifest: target,
        isUpdatePending: true,
        sequenceNumber: available.sequenceNumber + 1,
      },
    });
  });
  expect(result.getByText("OTA abcdef01 · Ready on restart")).toBeTruthy();
  expect(result.getByText(installed)).toBeTruthy();
});

it("identifies the embedded bundle on a fresh APK install", () => {
  expect(otaBuildLabel("12345678-0000-4000-8000-000000000001", true)).toBe(
    "Built into APK 12345678",
  );
});
