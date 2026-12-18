import { QueryClient } from "@tanstack/react-query";
import { act, render, renderAsync, waitFor } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";
import { Suspense } from "react";
import { Text } from "react-native";
import type safeAreaMock from "react-native-safe-area-context/jest/mock";

import "../index";
import { ForgeQueryProvider } from "../src/data/ForgeQueryProvider";
import { createForgeQueryResource, useForgeQuery } from "../src/data/forgeQueryResource";
import { AppRootProviders } from "../src/ui/AppRootProviders";
import RootLayout, { ErrorBoundary, SuspenseFallback } from "../app/_layout";

jest.mock("expo-router/entry", () => {
  // Router registers the root as soon as its entry is evaluated.
  const splash = jest.requireMock<typeof SplashScreen>("expo-splash-screen");
  expect(splash.preventAutoHideAsync).toHaveBeenCalled();
  return {};
});
jest.mock("expo-splash-screen", () => ({
  hide: jest.fn(),
  preventAutoHideAsync: jest.fn().mockResolvedValue(true),
}));
jest.mock("react-native-safe-area-context", () =>
  jest.requireActual<{ default: typeof safeAreaMock }>("react-native-safe-area-context/jest/mock")
    .default,
);
jest.mock("../src/ui/AppRootProviders", () => ({
  AppRootProviders: jest.fn(() => null),
}));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("expo-updates", () => ({}));
jest.mock("../src/data/androidReleaseAvailability", () => ({
  startAndroidReleaseCheckRuntime: jest.fn(),
}));
jest.mock("../src/data/use-ota-prefetch", () => ({ startOtaPrefetchRuntime: jest.fn() }));

it("mounts the Android shell without waiting for a JS font load and leaves dismissal to native", () => {
  expect(SplashScreen.preventAutoHideAsync).toHaveBeenCalled();
  render(<RootLayout />);
  expect(AppRootProviders).toHaveBeenCalled();
  expect(render(<SuspenseFallback />).toJSON()).toBeNull();
  expect(SplashScreen.hide).not.toHaveBeenCalled();
});

it("exposes the recovery screen to Android before fonts or a workspace are ready", () => {
  const view = render(<ErrorBoundary error={new Error("Startup failed")} retry={jest.fn()} />);
  expect(view.getByText("Interface crashed")).toBeTruthy();
  // The Android pre-draw observer recognizes this native ID on the mounted recovery screen.
  expect(view.getByTestId("root-error-boundary")).toHaveProp(
    "nativeID",
    "codewide-startup-surface",
  );
  expect(SplashScreen.hide).not.toHaveBeenCalled();
});

const keyOf = (id: string) => ["forge", "overview", id];
const openingReview = <Text>Opening review</Text>;

it("shows Threads while the PR cache restores and reuses the saved review before fetching", async () => {
  const client = new QueryClient();
  const load = jest.fn<Promise<string>, [string]>().mockResolvedValue("remote review");
  const resource = createForgeQueryResource({ client, keyOf, load });
  const replay = jest.spyOn(client, "resumePausedMutations");
  const restore = Promise.withResolvers<undefined>();
  function Review() {
    const result = useForgeQuery(resource, "pr");
    return <Text>{result.status === "ready" ? result.value : "Loading review"}</Text>;
  }
  const screen = await renderAsync(
    <ForgeQueryProvider client={client} restored={restore.promise}>
      <Text>Threads</Text>
      <Suspense fallback={openingReview}>
        <Review />
      </Suspense>
    </ForgeQueryProvider>,
  );
  expect(screen.getByText("Threads")).toBeVisible();
  expect(screen.getByText("Opening review")).toBeVisible();
  expect(load).not.toHaveBeenCalled();
  expect(replay).not.toHaveBeenCalled();
  await act(async () => {
    client.setQueryData(keyOf("pr"), "saved review");
    restore.resolve(undefined);
    await restore.promise;
  });
  await waitFor(() => {
    expect(screen.getByText("saved review")).toBeVisible();
  });
  expect(load).not.toHaveBeenCalled();
  expect(replay).toHaveBeenCalledTimes(1);
  await screen.unmountAsync();
  client.clear();
});
