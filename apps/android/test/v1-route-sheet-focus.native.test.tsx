import { act, render, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { useConstant } from "../src/react/useConstant";
import { StyleSheet, View } from "react-native";

import { useUnmount } from "../src/ui/use-unmount";
import { BrowserTabsModel } from "../src/services/browser/browserTabsModel";
import { BrowserWorkspace } from "../src/features/browser/BrowserWorkspace";
import { AppFullscreenOverlayProvider } from "../src/ui/AppFullscreenOverlay";
import { AppSheet } from "../src/ui/AppSheet.android";

// WHY: Node cannot create the external Compose window; the real AppSheet lifecycle stays mounted.
jest.mock("@expo/ui/jetpack-compose", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { View: NativeView } = jest.requireActual<typeof import("react-native")>("react-native");
  const hideNativeSheet = jest.fn(async () => undefined);
  const Host = ({ children }: { readonly children?: ReactNode }) => (
    <NativeView>{children}</NativeView>
  );
  const ModalBottomSheet = React.forwardRef(function MockModalBottomSheet(
    { children }: { readonly children?: ReactNode },
    ref,
  ) {
    React.useImperativeHandle(ref, () => ({ hide: hideNativeSheet }), []);
    return <NativeView testID="native-sheet">{children}</NativeView>;
  });
  return { hideNativeSheet, Host, ModalBottomSheet, RNHostView: Host };
});

const contentProps = { dismissLabel: "Route sheet" };

afterEach(() => {
  jest.clearAllMocks();
});

it("hides a retained native sheet when its owning route loses focus", async () => {
  const view = render(
    <AppSheet contentProps={contentProps} isOpen onOpenChange={jest.fn()}>
      <View />
    </AppSheet>,
  );
  expect(view.getByTestId("native-sheet")).toBeVisible();

  view.rerender(
    <AppSheet contentProps={contentProps} isOpen={false} onOpenChange={jest.fn()}>
      <View />
    </AppSheet>,
  );

  await waitFor(() => {
    const compose = jest.requireMock("@expo/ui/jetpack-compose");
    expect(compose.hideNativeSheet).toHaveBeenCalledTimes(1);
  });
  await waitFor(() => {
    expect(view.queryByTestId("native-sheet")).toBeNull();
  });
});

it("mounts the body on first open, retains it during dismissal, and ignores a previous window closing after reopen", async () => {
  const { hideNativeSheet } = jest.requireMock<{ hideNativeSheet: jest.Mock<Promise<void>, []> }>(
    "@expo/ui/jetpack-compose",
  );
  const dismissal = Promise.withResolvers<undefined>();
  hideNativeSheet.mockReturnValueOnce(dismissal.promise);
  const mount = jest.fn(() => "sheet-body");
  const unsubscribe = jest.fn((): void => undefined);
  const onOpenChange = jest.fn((): void => undefined);
  function Body() {
    const identifier = useConstant(mount);
    useUnmount(unsubscribe);
    return <View testID={identifier} />;
  }
  const sheet = (open: boolean) => (
    <AppSheet contentProps={contentProps} isOpen={open} onOpenChange={onOpenChange}>
      <Body />
    </AppSheet>
  );
  const view = render(sheet(false));
  expect(mount).not.toHaveBeenCalled();
  expect(view.queryByTestId("native-sheet")).toBeNull();
  view.rerender(sheet(true));
  expect(view.getByTestId("sheet-body")).toBeVisible();
  view.rerender(sheet(false));
  expect(view.getByTestId("sheet-body")).toBeOnTheScreen();
  expect(unsubscribe).not.toHaveBeenCalled();
  view.rerender(sheet(true));
  await act(async () => {
    dismissal.resolve(undefined);
    await dismissal.promise;
  });
  expect(view.getByTestId("sheet-body")).toBeVisible();
  await view.rerenderAsync(sheet(false));
  expect(view.queryByTestId("native-sheet")).toBeNull();
  expect(unsubscribe.mock.calls.length).toBe(mount.mock.calls.length);
});

it("lets the workspace shell own browser safe-area padding", () => {
  const tabs = new BrowserTabsModel();
  tabs.open({ title: "Development server", url: "http://127.0.0.1:43000/" });
  const view = render(
    <AppFullscreenOverlayProvider>
      <BrowserWorkspace onClose={jest.fn()} tabs={tabs} />
    </AppFullscreenOverlayProvider>,
  );
  const style = StyleSheet.flatten(view.getByTestId("browser-workspace").props["style"]);
  expect(style.paddingBottom).toBeUndefined();
  expect(style.paddingTop).toBeUndefined();
});
