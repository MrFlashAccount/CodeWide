import type { Observable } from "@legendapp/state";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useForgeCacheRestore } from "../../data/forgeCacheRestore";
import type { ForgeProvider } from "../../data/forgeContract";
import type { ProviderIcon } from "../../data/forgeProviderIcon";
import type {
  ActivityPage,
  PullRequestOverview,
  PullRequestRow,
} from "../../data/forgePullRequestContract";
import { useLoadedListRow } from "../../data/forgeListPages";
import type { OverviewParams } from "../../data/forgeOverview";
import { useMinuteClock } from "../../data/minuteClock";
import { forgeQueryRemoteValue, useForgeQuery } from "../../data/forgeQueryResource";
import { remoteValue, type RemoteValue } from "../../data/forgeRemoteValue";
import { notePullRequestAttentionDisplayed } from "../../data/pullRequestAttention";
import type { ThreadId } from "../../data/reviewContract";
import type { DraftComment } from "../../data/reviewDraftContract";
import { useConstant } from "../../react/useConstant";
import { useEvent } from "../../react/useEvent";
import { spacing } from "../../theme";
import { useScenarioFailureNotices } from "./actions/useScenarioFailureNotices";
import { measureActionLabel } from "./actions/actionMeasure";
import { isAgentRowAction, slotActions, type ActionSlots } from "./actions/actionSlotting";
import {
  scenarioViews,
  withScenarioLabels,
  type ScenarioView,
  type ScenarioViews,
} from "./actions/scenarioRuns";
import { dockCounts } from "./changes/dockCounts";
import {
  useConversationWrites,
  type ConversationWrites,
} from "./conversation/useConversationWrites";
import {
  usePullRequestConversation,
  type PullRequestConversation,
} from "./conversation/usePullRequestConversation";
import { verdictChoice, type VerdictChoice } from "./overview/verdictChoice";
import type { PullRequestScreenProps } from "./pullRequestScreenContract";
import {
  createPullRequestScreenModel,
  type PullRequestScreenState,
} from "./pullRequestScreenModel";

/** Everything the PR screen renders from its resources and its own model. */
export type PullRequestScreenData = {
  readonly activity: ActivityPage;
  readonly agentThread: {
    readonly threadId: ThreadId;
    readonly title: string;
  } | null;
  /** The conversation that replaces the activity list, or `unsupported`. */
  readonly conversation: PullRequestConversation;
  readonly draftCount: number;
  /** The PR's review drafts; Submit review from Details publishes the same ones as Changes. */
  readonly drafts: readonly DraftComment[];
  /** The PR's row from a loaded list, for the review request and age; `null` on a cold deep link. */
  readonly listRow: PullRequestRow | null;
  readonly loadMoreActivity: (() => void) | null;
  readonly model: Observable<PullRequestScreenState>;
  readonly offline: boolean;
  readonly overview: PullRequestOverview;
  readonly params: OverviewParams;
  /** Capabilities the PR account's plugin declares; empty until the accounts snapshot loads. */
  readonly providerCapabilities: readonly string[];
  /** The PR account's provider mark from the accounts snapshot; `null` until it loads. */
  readonly providerIcon: ProviderIcon | null;
  /** The forge name the PR account's plugin declares (`Arcanum`); `null` until it loads. */
  readonly providerName: string | null;
  readonly readingScenarios: boolean;
  /** Run states of the scenario actions on this PR. */
  readonly scenarioViews: ScenarioViews;
  readonly setRowWidth: (width: number) => void;
  readonly slots: ActionSlots;
  /** How Details offers the verdict group: a prominent split button, the app bar menu, or nothing. */
  readonly verdictChoice: VerdictChoice;
  readonly writes: ConversationWrites;
};

// A revisited PR can still hold an idle slot while the acknowledged start is being re-read.
function readingScenarioSnapshot(query: RemoteValue<unknown>): boolean {
  return query.status === "loading" || (query.status === "ready" && query.refreshing);
}

/**
 * Reads the PR screen's data: the Suspense-owned overview and its live refresh
 * state; the slotted catalog for the measured action row; the draft count; and
 * the thread a review's agent half goes to. Owns one screen model per mounted
 * route session.
 */
export function usePullRequestScreen(props: PullRequestScreenProps): PullRequestScreenData {
  const params: OverviewParams = {
    connectionId: props.connectionId,
    pullRequest: props.pullRequest,
  };
  const model = useConstant(() => createPullRequestScreenModel(props.initialChangesView));
  const [rowWidth, setRowWidth] = useState(0);
  const { offline, overview } = useOverview(props, params);
  const attentionRevision =
    overview.attention.state === "unsupported" ? null : overview.attention.revision;
  useEffect(() => {
    if (attentionRevision === null) {
      return;
    }
    notePullRequestAttentionDisplayed(props.pullRequest, attentionRevision);
    props.capabilities
      .markAttentionSeen({
        connectionId: props.connectionId,
        pullRequest: props.pullRequest,
        revision: attentionRevision,
      })
      .catch(() => undefined);
  }, [attentionRevision, props.capabilities, props.connectionId, props.pullRequest]);
  const { activity, loadMoreActivity } = useActivity(props, params, overview);
  const provider = useProvider(props, overview.account.pluginId);
  const conversation = usePullRequestConversation({
    forge: props.forge,
    params,
    provider,
  });
  const writes = useConversationWrites({
    capabilities: props.capabilities,
    offline,
    params,
  });
  const agentLink = overview.reviewThread;
  const scenarioQuery = useForgeQuery(props.forge.scenarios, params);
  const scenarios = scenarioViews(
    overview.catalog.actions,
    remoteValue(scenarioQuery),
    overview.headRevision,
  );
  const outsideAgentRows = withoutAgentRows(overview.catalog.actions, scenarios);
  useScenarioFailureNotices(overview, outsideAgentRows);
  const labelled = withScenarioLabels(overview.catalog.actions, outsideAgentRows, useMinuteClock());
  const drafts = useDrafts(props);
  const slots = pullRequestSlots(labelled, overview, {
    reviewThreadIds: visibleReviewThreadIds(overview, conversation),
    rowWidth,
    tablet: props.tablet,
  });
  return {
    activity,
    agentThread:
      agentLink === null
        ? null
        : {
            threadId: agentLink.threadId,
            title: props.describeThread(agentLink.threadId)?.title ?? "Linked thread",
          },
    conversation,
    draftCount: dockCounts(drafts).total,
    drafts,
    listRow: useLoadedListRow(props.forge.lists, props.connectionId, props.pullRequest),
    loadMoreActivity,
    model,
    offline,
    overview,
    params,
    providerCapabilities: capabilitiesOf(provider),
    providerIcon: provider?.icon ?? null,
    providerName: forgeNameOf(provider),
    readingScenarios: readingScenarioSnapshot(scenarioQuery),
    scenarioViews: scenarios,
    setRowWidth,
    slots,
    verdictChoice: verdictChoice(slots.verdicts),
    writes,
  };
}

function useOverview(
  props: PullRequestScreenProps,
  params: OverviewParams,
): { readonly offline: boolean; readonly overview: PullRequestOverview } {
  useForgeCacheRestore();
  const query = useSuspenseQuery(
    props.forge.overviews.options(params),
    props.forge.overviews.client,
  );
  const live = forgeQueryRemoteValue(query);
  return {
    offline: live.status === "failed" && live.failure.kind === "unreachable",
    overview: remoteValue(live) ?? query.data,
  };
}

/** The provider of the PR's account; a cold deep link has no catalog behind it, so it reads the accounts resource. */
function useProvider(props: PullRequestScreenProps, pluginId: string): ForgeProvider | null {
  const accounts = useForgeQuery(props.forge.accounts, {
    connectionId: props.connectionId,
  });
  return (
    remoteValue(accounts)?.providers.find((candidate) => candidate.pluginId === pluginId) ?? null
  );
}

/** What the PR account's plugin declares; nothing until the accounts snapshot names it. */
function capabilitiesOf(provider: ForgeProvider | null): readonly string[] {
  return provider === null ? [] : provider.capabilities;
}

/** The forge name the PR account's plugin declares; `null` until the accounts snapshot names it. */
function forgeNameOf(provider: ForgeProvider | null): string | null {
  return provider === null ? null : provider.forgeName;
}

function useDrafts(props: PullRequestScreenProps): readonly DraftComment[] {
  const params = {
    connectionId: props.connectionId,
    source: { kind: "pullRequest" as const, pullRequest: props.pullRequest },
  };
  const drafts = useForgeQuery(props.review.drafts, params);
  return remoteValue(drafts)?.drafts ?? NO_DRAFTS;
}

const NO_DRAFTS: readonly DraftComment[] = [];

function useActivity(
  props: PullRequestScreenProps,
  params: OverviewParams,
  overview: PullRequestOverview,
): {
  readonly activity: ActivityPage;
  readonly loadMoreActivity: (() => void) | null;
} {
  const state = useForgeQuery(props.forge.activity, params);
  const activity = remoteValue(state) ?? overview.activity;
  const loadMore = useEvent((): void => {
    if (props.forge.activity.data(params) === null) {
      props.forge.activity.publish(params, overview.activity);
    }
    // A failed page keeps the items already shown; the button stays to try again.
    props.forge.loadMoreActivity(params).catch(() => undefined);
  });
  if (activity.nextCursor === null) {
    return { activity, loadMoreActivity: null };
  }
  return { activity, loadMoreActivity: loadMore };
}

/** Review threads the Details tab shows: the conversation's when it replaces the activity list. */
function visibleReviewThreadIds(
  overview: PullRequestOverview,
  conversation: PullRequestConversation,
): ReadonlySet<string> {
  if (conversation.status === "ready") {
    return new Set(
      conversation.page.entries.flatMap((entry) =>
        entry.kind === "reviewThread" ? [entry.thread.id] : [],
      ),
    );
  }
  return new Set(
    overview.activity.items.flatMap((item) =>
      item.reviewThreadId === null ? [] : [item.reviewThreadId],
    ),
  );
}

/**
 * The scenario views of actions outside the Agent section. An Agent row keeps the plugin's
 * label and shows its run state and failure reason itself, so it takes no live label and
 * raises no failure banner.
 */
function withoutAgentRows(
  actions: PullRequestOverview["catalog"]["actions"],
  views: ScenarioViews,
): ScenarioViews {
  const outside = new Map<string, ScenarioView>();
  for (const action of actions) {
    const view = views.get(action.actionId);
    if (view !== undefined && !isAgentRowAction(action)) {
      outside.set(action.actionId, view);
    }
  }
  return outside;
}

/**
 * Slots the (live-labelled) catalog for the measured action row and the anchors visible on
 * this screen.
 */
function pullRequestSlots(
  actions: PullRequestOverview["catalog"]["actions"],
  overview: PullRequestOverview,
  layout: {
    readonly reviewThreadIds: ReadonlySet<string>;
    readonly rowWidth: number;
    readonly tablet: boolean;
  },
): ActionSlots {
  return slotActions(
    actions,
    {
      checkIds: new Set(overview.checkItems.map((item) => item.checkId)),
      checksSection: overview.state === "open" || overview.state === "draft",
      conflict: overview.merge.state === "conflicts",
      reviewThreadIds: layout.reviewThreadIds,
    },
    {
      availableWidth: layout.rowWidth,
      gap: spacing.xs,
      measure: measureActionLabel,
      tablet: layout.tablet,
    },
  );
}

/** Thread title fallback used where a label is required. */
export function threadTitle(
  describe: PullRequestScreenProps["describeThread"],
  threadId: ThreadId,
): string {
  return describe(threadId)?.title ?? "Linked thread";
}
