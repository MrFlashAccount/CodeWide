import { StyleSheet } from "react-native";
import { render } from "@testing-library/react-native";
import {
  PullRequestsCatalogRoute,
  PullRequestsPreviewRoute,
} from "../src/routeComposition/PullRequestsCatalogRoute";

let mockDesktop = true;
type MockAccountsSnapshot = {
  readonly accounts: readonly { readonly pluginId: string }[];
  readonly flows: readonly never[];
  readonly providers: readonly { readonly enabled: boolean; readonly pluginId: string }[];
};

let mockAccounts: MockAccountsSnapshot = {
  accounts: [],
  flows: [],
  providers: [{ enabled: true, pluginId: "github" }],
};

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock("../src/data/forgeRuntime", () => ({ forgeResources: {} }));
jest.mock("../src/data/forgeQueryResource", () => ({
  useForgeQuery: () => ({ refreshing: false, status: "ready", value: mockAccounts }),
}));
jest.mock("../src/features/pullRequests/PullRequestsFeature", () => {
  const { Text: NativeText } = jest.requireActual("react-native");
  return {
    PullRequestsCatalog: () => (
      <>
        <NativeText testID="pull-requests-header">Pull requests</NativeText>
        <NativeText testID="pull-requests-catalog-content">Catalog</NativeText>
      </>
    ),
  };
});
jest.mock("../src/features/pullRequests/onboarding/ReviewInboxIllustration", () => {
  const { Text: NativeText } = jest.requireActual("react-native");
  return {
    ReviewInboxIllustration: () => (
      <NativeText testID="review-inbox-illustration">Preview</NativeText>
    ),
  };
});
jest.mock("../src/features/workspace/createWorkspaceFeatures", () => ({
  workspaceFeatures: { pullRequests: {} },
}));
jest.mock("../src/routeComposition/pullRequestCatalogConnection", () => ({
  pullRequestCatalogConnection: () => "server",
}));
jest.mock("../src/routeComposition/pullRequestNavigation", () => ({
  usePullRequestNavigation: () => ({
    openPullRequest: jest.fn(),
  }),
}));
jest.mock("../src/services/workspace/workspaceRouteResources", () => ({
  useWorkspaceRouteResources: () => ({
    desktop: mockDesktop,
    list: { servers: [], serverScope: null },
    runtime: { threadSummaries: null },
  }),
}));

beforeEach(() => {
  mockDesktop = true;
  mockAccounts = {
    accounts: [],
    flows: [],
    providers: [{ enabled: true, pluginId: "github" }],
  };
});

it("projects the Pull requests catalog without owning workspace split geometry", () => {
  mockDesktop = true;
  const view = render(<PullRequestsCatalogRoute />);

  expect(view.getByTestId("pull-requests-catalog-pane")).toBeVisible();
  expect(view.getByTestId("pull-requests-header")).toBeVisible();
  expect(view.getByTestId("pull-requests-catalog-content")).toBeVisible();
  expect(view.queryByTestId("pull-requests-preview-pane")).toBeNull();
  expect(
    StyleSheet.flatten(view.getByTestId("pull-requests-catalog-pane").props["style"]),
  ).not.toHaveProperty("borderRightWidth");
});

it("keeps the decorative review illustration only in onboarding", () => {
  const view = render(<PullRequestsPreviewRoute />);

  expect(view.getByTestId("pull-requests-preview-pane")).toBeVisible();
  expect(view.getByTestId("review-inbox-illustration")).toBeVisible();
  expect(view.queryByTestId("pull-requests-catalog-pane")).toBeNull();
});

it("asks for a pull request after a provider account is linked", () => {
  mockAccounts = {
    accounts: [{ pluginId: "github" }],
    flows: [],
    providers: [{ enabled: true, pluginId: "github" }],
  };
  const view = render(<PullRequestsPreviewRoute />);

  expect(view.getByTestId("pull-request-selection-placeholder")).toBeVisible();
  expect(view.getByText("Select a pull request")).toBeVisible();
  expect(view.queryByTestId("review-inbox-illustration")).toBeNull();
});

it("omits the decorative preview on compact viewports", () => {
  mockDesktop = false;
  const view = render(<PullRequestsPreviewRoute />);

  expect(view.queryByTestId("pull-requests-preview-pane")).toBeNull();
});
