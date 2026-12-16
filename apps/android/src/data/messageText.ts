import type { ContentReference } from "@codewide/codex-protocol";
import { checkAborted } from "../native/check-aborted";
import { readPrivateAssetText, type GetTransferAccess } from "./private-transfer";

/** Join the Companion's UTF-8 ranges before exposing a message to Markdown or the clipboard. */
export async function readMessageText(
  reference: ContentReference,
  getAccess: GetTransferAccess,
  signal?: AbortSignal,
): Promise<string> {
  const chunks: string[] = [];
  let offset = 0;
  while (offset < reference.byteLength) {
    const page = await readPrivateAssetText({ id: reference.id, kind: "content" }, getAccess, {
      accept: reference.contentType,
      offset,
      ...(signal === undefined ? {} : { signal }),
    });
    if (signal !== undefined) {
      checkAborted(signal);
    }
    if (
      page.nextOffset <= offset ||
      page.nextOffset > reference.byteLength ||
      (page.totalBytes !== null && page.totalBytes !== reference.byteLength)
    ) {
      throw new Error("Message content did not match its reference");
    }
    chunks.push(page.text);
    offset = page.nextOffset;
  }
  return chunks.join("");
}
