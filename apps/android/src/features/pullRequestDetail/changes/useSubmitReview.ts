import { observable } from "@legendapp/state";
import { useSelector } from "@legendapp/state/react";
import { randomUUID } from "expo-crypto";
import { useState } from "react";

import type { ActionDescriptor } from "../../../data/forgeActionCatalog";
import { classifyForgeError } from "../../../data/forgeErrors";
import type { SubmitOutcome } from "../../../data/forgeMutationContract";
import type { DraftComment } from "../../../data/reviewDraftContract";
import { useConstant } from "../../../react/useConstant";
import { useEvent } from "../../../react/useEvent";
import { useAppNotice } from "../../../ui/useAppNotice";
import { usePullRequestFeedback } from "../actions/usePullRequestFeedback";
import { createIdempotencyKeys } from "../actions/idempotencyKeys";
import type {
  PullRequestDetailWorkspaceCapabilities,
  PullRequestTarget,
} from "../workspaceCapabilities";
import { submittableDraftIds } from "./dockCounts";
import { reviewPublicationNotice, type PublishedReview } from "./reviewPublicationNotice";

interface SubmitReviewOptions {
  readonly capabilities: PullRequestDetailWorkspaceCapabilities;
  readonly drafts: readonly DraftComment[];
  readonly host: string;
  /** Refresh when the head moved or the outcome of an earlier attempt is unknown. */
  readonly onStale: () => void;
  readonly target: PullRequestTarget;
}

type Submission =
  | { readonly kind: "verdict" }
  | {
      readonly body: string | null;
      readonly draftCount: number;
      readonly forwardBothToAgent: boolean;
      readonly kind: "review";
    };

/** Map a confirmed write to the verdict or the acknowledged per-draft counts. */
function submitResult(
  outcome: SubmitOutcome,
  verdict: string,
  submission: Submission,
): PublishedReview | { readonly kind: "failed"; readonly reason: string } {
  if (submission.kind === "verdict") {
    return { kind: "verdict", reviewUrl: outcome.reviewUrl, verdict };
  }
  const published = outcome.drafts.filter((draft) => draft.pr === "published").length;
  if (published === 0 && outcome.drafts.length > 0) {
    return {
      kind: "failed",
      reason: outcome.drafts.find((draft) => draft.error !== null)?.error ?? "Not sent",
    };
  }
  return {
    kind: "published",
    left: submission.draftCount - published,
    published,
    reviewUrl: outcome.reviewUrl,
    toAgent: outcome.drafts.filter((draft) => draft.agent === "sent").length,
    verdict,
  };
}

/**
 * Submit review with acknowledged per-draft results. Only a transport failure
 * keeps the idempotency key, so a retry cannot publish twice; every companion
 * answer retires it. A moved head or an unknown outcome asks the screen to
 * refresh before the next attempt. The returned Promise never rejects: the
 * acknowledgement or failure is delivered as an app notice.
 */
export function useSubmitReview({
  capabilities,
  drafts,
  host,
  onStale,
  target,
}: SubmitReviewOptions): {
  readonly pending: boolean;
  readonly retry: boolean;
  readonly submit: (
    verdict: ActionDescriptor,
    body: string | null,
    forwardBothToAgent: boolean,
  ) => Promise<void>;
  readonly submitVerdict: (verdict: ActionDescriptor) => Promise<void>;
} {
  const feedback = usePullRequestFeedback();
  const keys = useConstant(() => createIdempotencyKeys(randomUUID));
  const { show } = useAppNotice();
  const [retry, setRetry] = useState(false);
  const sending = useConstant(() => observable(false));
  const pending = useSelector(() => sending.get());
  const fail = useEvent((intent: string, verdict: ActionDescriptor, error: unknown) => {
    const failure = classifyForgeError(error);
    keys.settle(intent, failure);
    if (failure.kind === "staleHead" || failure.kind === "outcomeUnknown") {
      onStale();
    }
    feedback.writeFailure(verdict.label, failure);
    setRetry(true);
  });
  const publish = useEvent(async (verdict: ActionDescriptor, submission: Submission) => {
    if (sending.peek() || verdict.availability.state !== "enabled") {
      return;
    }
    const body = submission.kind === "review" ? submission.body : null;
    const draftIds = submission.kind === "review" ? submittableDraftIds(drafts) : [];
    const forwardBothToAgent = submission.kind === "review" && submission.forwardBothToAgent;
    const intent = JSON.stringify([
      target.connectionId,
      target.pullRequest,
      target.headRevision,
      verdict.actionId,
      body,
      draftIds,
      forwardBothToAgent,
    ]);
    sending.set(true);
    try {
      const outcome = await capabilities.submitReview(target, {
        body,
        draftIds,
        forwardBothToAgent,
        idempotencyKey: keys.keyFor(intent),
        verdictActionId: verdict.actionId,
      });
      keys.settle(intent, null);
      const result = submitResult(outcome, verdict.label, submission);
      setRetry(result.kind === "failed");
      if (result.kind === "failed") {
        feedback.error(`${verdict.label} failed`, result.reason);
      } else {
        show(reviewPublicationNotice(host, result));
      }
    } catch (error) {
      fail(intent, verdict, error);
    }
    sending.set(false);
  });
  const submitVerdict = useEvent(async (verdict: ActionDescriptor) =>
    publish(verdict, { kind: "verdict" }),
  );
  const submit = useEvent(
    async (verdict: ActionDescriptor, body: string | null, forwardBothToAgent: boolean) =>
      publish(verdict, { body, draftCount: drafts.length, forwardBothToAgent, kind: "review" }),
  );
  return { pending, retry, submit, submitVerdict };
}
