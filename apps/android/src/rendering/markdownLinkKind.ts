import { isSafeLink } from "@codewide/rendering-core";
import { isRemoteFileHref, remoteFileKind, type DocumentPreviewKind } from "./document-preview";

/** Classifies links against the capabilities of the current Markdown surface. */
export function markdownLinkKind(
  url: string,
  localFiles: boolean,
): DocumentPreviewKind | "external" | null {
  if (isSafeLink(url)) {
    return "external";
  }
  return localFiles && isRemoteFileHref(url) ? remoteFileKind(url, url) : null;
}
