import type { RenderContentReference } from "@codewide/renderers";
import { skipToken, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { readMessageText } from "../../../data/messageText";
import type { GetTransferAccess } from "../../../data/private-transfer";
import { usePrivateFileAccessScope } from "../../../rendering/use-private-image-uri";

const MESSAGE_RETENTION_MS = 30_000;

/** A server-qualified content read for one visible message field. */
export interface MessageSource {
  readonly getTransferAccess: GetTransferAccess | undefined;
  readonly reference: RenderContentReference;
}

/** Share one immutable message between its bubble and the Copy action, scoped to this server. */
export function useMessageText({
  getTransferAccess,
  reference,
}: MessageSource): UseQueryResult<string> {
  const scope = usePrivateFileAccessScope();
  return useQuery({
    gcTime: MESSAGE_RETENTION_MS,
    meta: { persist: false },
    networkMode: "always",
    queryFn:
      getTransferAccess === undefined
        ? skipToken
        : async ({ signal }) => readMessageText(reference, getTransferAccess, signal),
    queryKey: ["message-text", scope, reference.id, reference.byteLength],
    retry: false,
    staleTime: "static",
  });
}
