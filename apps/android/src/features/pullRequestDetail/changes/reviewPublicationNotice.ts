import { Linking } from "react-native";

import { safeProviderUrl } from "../../../data/forgeProviderUrl";
import type { AppNoticeRequest } from "../../../ui/appNoticeContext";
import { publishedDetail, publishedTitle } from "./submitResultCopy";

/** The forge acknowledgement for a standalone verdict or a review with drafts. */
export type PublishedReview =
  | { readonly kind: "verdict"; readonly reviewUrl: string | null; readonly verdict: string }
  | {
      readonly kind: "published";
      readonly left: number;
      readonly published: number;
      readonly reviewUrl: string | null;
      readonly toAgent: number;
      readonly verdict: string;
    };

/** Builds one workspace notice for a confirmed publication, including its validated review link. */
export function reviewPublicationNotice(host: string, result: PublishedReview): AppNoticeRequest {
  const reviewUrl = result.reviewUrl === null ? null : safeProviderUrl(result.reviewUrl, host);
  const notice: AppNoticeRequest = {
    label: publishedTitle(result.verdict, host),
    variant: "success",
    ...(result.kind === "published" && { description: publishedDetail(result) }),
  };
  if (reviewUrl === null) {
    return notice;
  }
  return {
    ...notice,
    actionLabel: "View on forge",
    onActionPress: () => {
      Linking.openURL(reviewUrl).catch(() => undefined);
    },
  };
}
