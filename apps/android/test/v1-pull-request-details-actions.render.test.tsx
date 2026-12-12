import { RpcResponseError } from "@codewide/sync-client";
import { act, fireEvent, waitFor, within } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import type { ReactNode } from "react";
import { Linking, Share } from "react-native";

import { ActionMenu } from "../src/ui/ActionMenu";
import { action, conflictRebase, draftsSnapshot, overview91 } from "./fixtures/forgeWireFixtures";
import {
  PULL_REQUEST,
  REVIEW_CHAT,
  renderScreen,
  unmountScreens,
  type Capabilities,
  type WireOverview,
} from "./fixtures/pullRequestDetailsHarness";
import { getAppDialogRequest, resetAppDialog } from "./mocks/AppDialog";

// Details places the plugin's actions where they act: Checks section actions (Start CI) in the
// Status section's Checks row, the verdict group as a split button,
// and the page's links and overflowed actions in the app bar ⋮ menu.

// WHY: Expo's filesystem bridge cannot initialize in Node; the editor's suggestion popup imports it.
jest.mock("expo-file-system/legacy", () => ({ cacheDirectory: null }));

// WHY: the native sheet window cannot mount in the Node renderer; the sheet's content is the contract here.
jest.mock("../src/ui/AppSheet", () => {
  const { View: MockView } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    AppSheet: ({ children }: { readonly children: ReactNode }) => <MockView>{children}</MockView>,
    AppSheetScrollView: ({
      children,
      testID,
    }: {
      readonly children: ReactNode;
      readonly testID?: string;
    }) => <MockView testID={testID}>{children}</MockView>,
  };
});

beforeEach(() => {
  resetAppDialog();
});

afterEach(async () => {
  await unmountScreens();
});

const START_CI = action("startCi", {
  anchor: { kind: "checksSection" },
  group: "ci",
  isDefault: true,
  label: "Start CI",
  order: 11,
  placement: "primary",
});

function withActions(
  base: WireOverview,
  actions: readonly Record<string, unknown>[],
  overrides: Readonly<Record<string, unknown>> = {},
): WireOverview {
  return {
    ...base,
    catalog: { actions, headRevision: overview91.catalog.headRevision },
    ...overrides,
  };
}

const NO_CHECKS = {
  checkItems: [],
  checks: { failing: 0, passed: 0, pending: 0, state: "none" },
};

/**
 * Details once its reads settled: the conversation loads only after the accounts snapshot named
 * the plugin, so the forge name and every avatar are in place before the test acts.
 */
async function renderDetails(
  options: Parameters<typeof renderScreen>[0],
): Promise<ReturnType<typeof renderScreen>["view"]> {
  const { view } = renderScreen(options);
  await view.findByTestId("pull-request-discussion-heading-count");
  return view;
}

/** Never settles, so the run stays pending for the assertion. */
function pendingRun(): Capabilities["runAction"] {
  return jest.fn<ReturnType<Capabilities["runAction"]>, Parameters<Capabilities["runAction"]>>(
    async () =>
      new Promise(() => {
        // Left pending on purpose.
      }),
  );
}

it.each([false, true])(
  "runs the plain auto-merge switch directly from state %s and restores it on refusal",
  async (on) => {
    const actionId = on ? "disableAutoMerge" : "enableAutoMerge";
    const runAction = jest
      .fn<ReturnType<Capabilities["runAction"]>, Parameters<Capabilities["runAction"]>>()
      .mockRejectedValue(new RpcResponseError(-32_083, "Auto-merge refused by Arcanum"));
    const view = await renderDetails({
      capabilityOverrides: { runAction },
      overview: withActions(overview91, [
        action(actionId, {
          confirm: "none",
          group: "merge",
          kind: "autoMerge",
          label: "Auto-merge",
          toggle: { on },
        }),
      ]),
    });
    fireEvent(view.getByLabelText("Auto-merge"), "valueChange", !on);
    expect(getAppDialogRequest()).toBeNull();
    expect(runAction).toHaveBeenCalledTimes(1);
    expect(runAction.mock.calls[0]?.[1]).toMatchObject({
      actionId,
      confirmation: "none",
      input: null,
    });
    const overlay = within(await view.findByTestId("app-notice-stack"));
    expect(overlay.getByText("Auto-merge refused by Arcanum")).toBeOnTheScreen();
    expect(
      within(view.getByTestId("pull-request-overview")).queryByText(/Auto-merge refused/u),
    ).toBeNull();
    fireEvent.press(overlay.getByText("Details"), { stopPropagation: jest.fn() });
    expect(getAppDialogRequest()?.message).toBe("Auto-merge refused by Arcanum");
    expect(view.getByLabelText("Auto-merge")).toHaveProp("on", on);
  },
);

it("keeps the auto-merge switch and omits the acknowledged success banner", async () => {
  const runAction = jest.fn<
    ReturnType<Capabilities["runAction"]>,
    Parameters<Capabilities["runAction"]>
  >();
  const view = await renderDetails({
    capabilityOverrides: { runAction },
    overview: withActions(overview91, [
      action("auto", {
        group: "merge",
        kind: "autoMerge",
        label: "Auto-merge",
        toggle: { on: false },
      }),
    ]),
  });
  runAction.mockImplementation(async (target) => ({
    catalog: { actions: [], headRevision: target.headRevision },
    message: "Auto-merge enabled",
    openUrl: null,
    runId: "test-run",
  }));
  await act(async () => {
    fireEvent(view.getByLabelText("Auto-merge"), "valueChange", true);
  });
  expect(runAction).toHaveBeenCalledTimes(1);
  expect(view.getByLabelText("Auto-merge")).toBeTruthy();
  expect(view.queryByText("Auto-merge enabled")).toBeNull();
});

const conflictOverview = withActions(overview91, [conflictRebase], {
  baseBranch: "release",
  merge: { reason: null, state: "conflicts" },
});

it("opens the PR's agent from the conflict with its actual target branch", async () => {
  const startScenario = jest.fn<
    ReturnType<Capabilities["startScenario"]>,
    Parameters<Capabilities["startScenario"]>
  >(async () => ({ created: false, kind: "started", threadId: REVIEW_CHAT }));
  const openThread = jest.fn<undefined, [string]>();
  const view = await renderDetails({
    capabilityOverrides: { startScenario },
    openThread,
    overview: conflictOverview,
  });
  const header = within(view.getByTestId("pull-request-work-header"));
  expect(header.getByText("Conflicts with release")).toBeTruthy();
  const resolve = header.getByRole("button", { name: "Resolve" });
  fireEvent.press(resolve);
  fireEvent.press(resolve);
  await waitFor(() => {
    expect(openThread).toHaveBeenCalledWith(REVIEW_CHAT);
  });
  expect(startScenario.mock.calls[0]).toMatchObject([
    { headRevision: overview91.headRevision, pullRequest: PULL_REQUEST },
    { scenario: "rebase", target: { kind: "reviewChat", workspace: { kind: "ask" } } },
  ]);
  expect(startScenario).toHaveBeenCalledTimes(1);
});

const runTime = "2026-10-28T12:09:00Z";
it.each([
  { queuedAt: runTime, status: "queued" },
  { startedAt: runTime, status: "running" },
  { finishedAt: runTime, status: "done" },
  { finishedAt: runTime, reason: "checkout unavailable", status: "failed" },
])("opens the existing conflict chat when returning to a $status run", async (state) => {
  const startScenario = jest.fn();
  const openReviewChat = jest.fn<undefined, [typeof REVIEW_CHAT | null]>();
  const view = await renderDetails({
    capabilityOverrides: { startScenario },
    openReviewChat,
    overview: conflictOverview,
    scenarios: [
      {
        checkId: null,
        reviewThreadId: null,
        scenario: "rebase",
        state: {
          ...state,
          headRevision: overview91.headRevision,
          threadId: REVIEW_CHAT,
        },
      },
    ],
  });
  const banner = within(view.getByTestId("pull-request-conflict-notice"));
  fireEvent.press(await banner.findByRole("button", { name: "Open chat" }));
  expect(openReviewChat).toHaveBeenCalledWith(REVIEW_CHAT);
  expect(startScenario).not.toHaveBeenCalled();
});

describe("Checks section actions", () => {
  it("puts Start CI in the Checks row, never in the header row, and runs it from there", async () => {
    const runAction = pendingRun();
    const view = await renderDetails({
      capabilityOverrides: { runAction },
      overview: withActions(overview91, [...overview91.catalog.actions, START_CI]),
    });
    const checks = await view.findByTestId("pull-request-status-checks");

    // Visible while the row is collapsed, next to the real summary.
    expect(within(checks).getByTestId("pull-request-status-checks-detail")).toHaveTextContent(
      "1 failing, 6 successful",
    );
    const start = within(checks).getByTestId("catalog-action-startCi");
    expect(view.getAllByTestId("catalog-action-startCi")).toHaveLength(1);

    fireEvent.press(start);
    expect(runAction.mock.calls.map(([, request]) => request.actionId)).toEqual(["startCi"]);
    // The pending run keeps its label in place and refuses a second tap.
    expect(
      within(view.getByTestId("pull-request-status-checks")).getByTestId("catalog-action-startCi"),
    ).toHaveProp("accessibilityState", { busy: true, disabled: true });
  });

  it("keeps a Checks row for Start CI when the forge reports no checks", async () => {
    const view = await renderDetails({
      overview: withActions(overview91, [START_CI], NO_CHECKS),
    });
    const checks = await view.findByTestId("pull-request-status-checks");

    expect(within(checks).getByTestId("pull-request-status-checks-detail")).toHaveTextContent(
      "No checks reported",
    );
    expect(within(checks).getByTestId("catalog-action-startCi")).toHaveTextContent("Start CI");
  });

  it("shows no Checks row without checks or a Checks section action", async () => {
    const view = await renderDetails({ overview: withActions(overview91, [], NO_CHECKS) });
    await view.findByTestId("pull-request-merge-box-state");

    expect(view.queryByTestId("pull-request-status-checks")).toBeNull();
  });

  it("moves Start CI to the menu on a merged pull request, which has no Checks row", async () => {
    const view = await renderDetails({
      overview: withActions(overview91, [START_CI], { ...NO_CHECKS, state: "merged" }),
    });
    fireEvent.press(await view.findByLabelText("Pull request menu"));

    expect(view.queryByTestId("pull-request-status-checks")).toBeNull();
    expect(view.getByLabelText("Pull request menu: Start CI")).toBeOnTheScreen();
  });
});

describe("app bar menu", () => {
  it("places a forge action back in the header when the pane grows enough to fit it", async () => {
    const ready = action("ready", { label: "Ready for review" });
    const view = await renderDetails({ overview: withActions(overview91, [ready]) });
    const header = view.getByTestId("pull-request-work-header");
    const resize = (width: number) => {
      fireEvent(header, "layout", { nativeEvent: { layout: { width } } });
    };

    resize(1);
    expect(view.queryByTestId("pull-request-action-row")).toBeNull();
    resize(420);
    expect(within(header).getByLabelText("Ready for review")).toBeOnTheScreen();
    resize(1);
    fireEvent.press(view.getByLabelText("Pull request menu"));
    expect(view.getByLabelText("Pull request menu: Ready for review")).toBeOnTheScreen();
  });

  it("copies, shares and opens an Arcanum PR on its declared web host when the account uses its API host", async () => {
    const webUrl = "https://a.yandex-team.ru/review/91";
    const copy = jest.spyOn(Clipboard, "setStringAsync").mockResolvedValue(true);
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" });
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const { view } = renderScreen({
      overview: withActions(overview91, [], {
        account: {
          ...overview91.account,
          account: "arcanum:arcanum.yandex.net:reviewer",
          host: "arcanum.yandex.net",
          login: "reviewer",
          pluginId: "arcanum",
        },
        repository: "arc_vcs",
        webUrl,
      }),
    });
    const trigger = await view.findByLabelText("Pull request menu");
    fireEvent.press(trigger);
    fireEvent.press(await view.findByLabelText("Pull request menu: Open in Arcanum"));
    expect(open).toHaveBeenCalledWith(webUrl);
    fireEvent.press(trigger);
    fireEvent.press(view.getByLabelText("Pull request menu: Share"));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ message: webUrl }));
    fireEvent.press(trigger);
    fireEvent.press(view.getByLabelText("Pull request menu: Copy link"));
    expect(copy).toHaveBeenCalledWith(webUrl);
  });

  it("shows single-tap copy and share actions and an icon for each PR menu entry", async () => {
    const view = await renderDetails({});
    fireEvent.press(await view.findByLabelText("Pull request menu"));

    const labels = view
      .getAllByLabelText(/^Pull request menu: /u)
      .map((item) => String(item.props["accessibilityLabel"]).replace("Pull request menu: ", ""));
    expect(labels.slice(0, 5)).toEqual([
      "Copy link",
      "Share",
      "Copy ID",
      "Copy title",
      "Open in GitHub",
    ]);
    expect(labels).toContain("Close pull request");
    const menu = view
      .UNSAFE_getAllByType(ActionMenu)
      .find((candidate) => candidate.props["accessibilityLabel"] === "Pull request menu");
    for (const item of menu?.props["actions"] ?? []) {
      expect(item.icon).toEqual(expect.any(String));
    }
    expect(
      menu?.props["actions"].find(
        (item: { readonly label: string }) => item.label === "Close pull request",
      ),
    ).toMatchObject({ destructive: true });
  });
});

const VERDICTS = [
  action("ship", {
    group: "verdict",
    isDefault: true,
    kind: "verdict",
    label: "Ship",
    order: 7,
    quickSubmit: true,
  }),
  action("block", {
    confirm: "destructive",
    group: "verdict",
    kind: "verdict",
    label: "Block",
    order: 8,
  }),
  action("comment", { group: "verdict", kind: "verdict", label: "Comment", order: 9 }),
];

function submitted(): Capabilities["submitReview"] {
  return jest.fn<
    ReturnType<Capabilities["submitReview"]>,
    Parameters<Capabilities["submitReview"]>
  >(async () => ({ drafts: [], reviewUrl: null }));
}

describe("verdict split button", () => {
  it("leads with the default verdict and opens Submit review preselected with the chosen one", async () => {
    const submitReview = submitted();
    const view = await renderDetails({
      capabilityOverrides: { submitReview },
      overview: withActions(overview91, VERDICTS),
    });
    expect(await view.findByTestId("pull-request-verdict-main")).toHaveTextContent("Ship");
    // Choosing a verdict publishes nothing by itself.
    expect(view.queryByTestId("submit-review-sheet")).toBeNull();

    fireEvent.press(view.getByTestId("pull-request-verdict-menu"));
    const menu = view
      .UNSAFE_getAllByType(ActionMenu)
      .find((candidate) => candidate.props["accessibilityLabel"] === "Verdict");
    expect(
      menu?.props["actions"].find((item: { readonly label: string }) => item.label === "Block"),
    ).toMatchObject({ destructive: true });
    fireEvent.press(view.getByLabelText("Verdict: Comment"));

    const sheet = within(view.getByTestId("submit-review-sheet"));
    expect(sheet.getByTestId("submit-review-confirm")).toHaveTextContent("Submit review · Comment");
    expect(submitReview).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(sheet.getByTestId("submit-review-confirm"));
      await Promise.resolve();
    });
    expect(submitReview.mock.calls.map(([, request]) => request.verdictActionId)).toEqual([
      "comment",
    ]);
    expect(view.queryByTestId("submit-review-sheet")).toBeNull();
    const notices = within(await view.findByTestId("app-notice-stack"));
    expect(notices.getByText("Commented on github.com")).toBeOnTheScreen();
    expect(notices.getByText(/0 published · 0 to agent · 0 left/u)).toBeOnTheScreen();
  });

  it.each(["Ship", "Sticky ship"])(
    "submits the provider's primary %s directly and leaves drafts private",
    async (label) => {
      // Opaque id exercises the provider contract independently of Arcanum naming.
      const lead = action("approval-17", {
        group: "verdict",
        isDefault: true,
        kind: "verdict",
        label,
        quickSubmit: true,
      });
      const submitReview = jest.fn<
        ReturnType<Capabilities["submitReview"]>,
        Parameters<Capabilities["submitReview"]>
      >(
        async () =>
          new Promise(() => {
            /* keep the write pending across rapid taps */
          }),
      );
      const view = await renderDetails({
        capabilityOverrides: { submitReview },
        drafts: draftsSnapshot.drafts,
        overview: withActions(overview91, [
          action("comment", { group: "verdict", kind: "verdict", label: "Comment" }),
          lead,
        ]),
      });
      await view.findByText(/3 drafts/u);
      const primary = view.getByTestId("pull-request-verdict-main");
      expect(primary).toHaveTextContent(label);
      fireEvent.press(primary);
      fireEvent.press(primary);
      expect(submitReview).toHaveBeenCalledTimes(1);
      expect(submitReview).toHaveBeenCalledWith(
        expect.objectContaining({
          headRevision: overview91.headRevision,
          pullRequest: overview91.pullRequest,
        }),
        expect.objectContaining({
          body: null,
          draftIds: [],
          forwardBothToAgent: false,
          verdictActionId: "approval-17",
        }),
      );
      expect(primary).toBeDisabled();
      expect(view.queryByTestId("submit-review-sheet")).toBeNull();
    },
  );

  it("uses the explicitly tapped alternative approval and displays the acknowledgement", async () => {
    const submitReview = submitted();
    const view = await renderDetails({
      capabilityOverrides: { submitReview },
      overview: withActions(overview91, [
        ...VERDICTS,
        action("sticky", {
          group: "verdict",
          kind: "verdict",
          label: "Sticky ship",
          quickSubmit: true,
        }),
      ]),
    });
    fireEvent.press(view.getByTestId("pull-request-verdict-menu"));
    fireEvent.press(view.getByLabelText("Verdict: Sticky ship"));
    const label = "Review published on github.com · Sticky ship";
    const notices = within(await view.findByTestId("app-notice-stack"));
    expect(notices.getAllByText(label)).toHaveLength(1);
    expect(within(view.getByTestId("pull-request-overview")).queryByText(label)).toBeNull();
    expect(submitReview).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ verdictActionId: "sticky" }),
    );
    expect(view.queryByTestId("submit-review-sheet")).toBeNull();
  });

  it("refuses an offline approval before sending anything", async () => {
    const submitReview = submitted();
    const { server, view } = renderScreen({
      capabilityOverrides: { submitReview },
      overview: withActions(overview91, VERDICTS),
    });
    await view.findByTestId("pull-request-verdict-main");
    server.goOffline();
    if (PULL_REQUEST === null) {
      throw new Error("invalid fixture PR key");
    }
    await act(async () => {
      await server.forge.overviews
        .refresh({ connectionId: "server", pullRequest: PULL_REQUEST })
        .catch(() => undefined);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.press(view.getByTestId("pull-request-verdict-main"));
    expect(getAppDialogRequest()?.title).toBe("The companion is offline");
    expect(submitReview).not.toHaveBeenCalled();
    expect(view.queryByTestId("submit-review-sheet")).toBeNull();
  });

  it("reports a changed revision without retrying the approval", async () => {
    const submitReview = jest
      .fn<ReturnType<Capabilities["submitReview"]>, Parameters<Capabilities["submitReview"]>>()
      .mockRejectedValue(new RpcResponseError(-32_082, "Revision changed"));
    const view = await renderDetails({
      capabilityOverrides: { submitReview },
      overview: withActions(overview91, VERDICTS),
    });
    fireEvent.press(view.getByTestId("pull-request-verdict-main"));
    const overlay = within(await view.findByTestId("app-notice-stack"));
    expect(overlay.getByText("PR changed since this screen loaded")).toBeOnTheScreen();
    expect(overlay.getByText(/Revision changed/u)).toBeOnTheScreen();
    expect(overlay.queryByText("Shipped on github.com")).toBeNull();
    expect(submitReview).toHaveBeenCalledTimes(1);
    expect(view.queryByTestId("submit-review-sheet")).toBeNull();
  });

  it("reports a later approval failure without issuing another success notice", async () => {
    const submitReview = jest
      .fn<ReturnType<Capabilities["submitReview"]>, Parameters<Capabilities["submitReview"]>>()
      .mockResolvedValueOnce({ drafts: [], reviewUrl: null })
      .mockRejectedValueOnce(new RpcResponseError(-32_083, "Approval refused"));
    const view = await renderDetails({
      capabilityOverrides: { submitReview },
      overview: withActions(overview91, VERDICTS),
    });
    fireEvent.press(view.getByTestId("pull-request-verdict-main"));
    const stack = within(await view.findByTestId("app-notice-stack"));
    expect(stack.getByText("Shipped on github.com")).toBeOnTheScreen();
    fireEvent.press(view.getByTestId("pull-request-verdict-main"));
    const notice = within(await view.findByTestId("app-notice-stack"));
    expect(await notice.findByText("Approval refused")).toBeOnTheScreen();
    expect(notice.getAllByText("Shipped on github.com")).toHaveLength(1);
  });

  it.each([
    {},
    { confirm: "destructive", quickSubmit: true },
    { input: { label: "Reason", type: "text" }, quickSubmit: true },
  ])(
    "keeps the composer when a verdict needs confirmation, input, or comes from an older catalog",
    async (overrides) => {
      const submitReview = submitted();
      const lead = action("provider-verdict", {
        group: "verdict",
        isDefault: true,
        kind: "verdict",
        label: "Review",
        ...overrides,
      });
      const view = await renderDetails({
        capabilityOverrides: { submitReview },
        overview: withActions(overview91, [
          lead,
          action("comment", { group: "verdict", kind: "verdict", label: "Comment" }),
        ]),
      });
      fireEvent.press(view.getByTestId("pull-request-verdict-main"));
      expect(view.getByTestId("submit-review-sheet")).toBeOnTheScreen();
      expect(submitReview).not.toHaveBeenCalled();
    },
  );

  it("shows nothing prominent when only one verdict is enabled and keeps Submit review in the menu", async () => {
    const own = VERDICTS.map((verdict) =>
      verdict["actionId"] === "comment"
        ? { ...verdict, isDefault: true }
        : {
            ...verdict,
            availability: { reason: "You cannot review your own pull request", state: "disabled" },
            isDefault: false,
          },
    );
    const view = await renderDetails({ overview: withActions(overview91, own) });
    fireEvent.press(await view.findByLabelText("Pull request menu"));

    expect(view.queryByTestId("pull-request-verdict")).toBeNull();
    fireEvent.press(view.getByLabelText("Pull request menu: Submit review"));
    expect(
      within(view.getByTestId("submit-review-sheet")).getByTestId("submit-review-confirm"),
    ).toHaveTextContent("Submit review · Comment");
  });
});
