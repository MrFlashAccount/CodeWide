import type { CodeReviewLineReference } from "../comments/reviewComment";

export const CODE_REVIEW_BRIDGE_VERSION = 1 as const;

export type CodeReviewViewMode = "source" | "unified" | "split";

export type CodeReviewPatch = {
  diff: string;
  kind: "add" | "delete" | "update";
};

/**
 * Immutable file snapshot. The WebView owns Pierre-specific materialization;
 * React never projects line rows or duplicates before/after documents.
 */
export type CodeReviewDocument =
  | {
      displayState?: "deleted" | "empty";
      /** Session and VCS scopes retain the complete file when patch reconstruction fails. */
      fullFileDiff?: boolean;
      patches: readonly CodeReviewPatch[];
      path: string;
      revision: string;
      source: string;
    }
  | {
      displayState: "image";
      fullFileDiff?: never;
      imageDataUrl: string;
      patches: readonly [];
      path: string;
      revision: string;
      source: "";
    }
  | {
      /** Why the file has no preview, when the source knows (too large, binary). */
      detail?: string;
      displayState: "unsupported";
      fullFileDiff?: never;
      patches: readonly [];
      path: string;
      revision: string;
      source: "";
    };

export type CodeReviewFileItem = {
  additions: number;
  /** False when counts are sums of recorded steps rather than final diff counts. */
  countsAreNet?: boolean;
  deletions: number;
  path: string;
  /** Pull request review state shown on the tree row: pending drafts beside the per-file change counts. */
  review?: { readonly drafts: number };
  sourceOnly?: boolean;
  status: "added" | "deleted" | "modified" | "renamed";
  treePath: string;
};

export type CodeReviewWorkspaceState = {
  compact: boolean;
  files: readonly CodeReviewFileItem[];
  filesComplete?: boolean;
  revision: string;
  selectedPath: string | null;
  sidebarOpen: boolean;
};

/**
 * A comment the editor draws under its line. `pending` text shimmers while the
 * owner saves it; `failed` shows the owner's reason below the text. The
 * editor only displays comments: composing happens in the native line composer.
 */
export type CodeReviewInlineComment = {
  readonly body: string;
  readonly editable?: boolean;
  readonly id: string;
  readonly line: number;
  readonly path: string;
  readonly side: "new" | "old";
} & (
  | { readonly state: "pending" | "saved" }
  | { readonly error: string; readonly state: "failed" }
);

export type CodeReviewHostCommand =
  | BridgeCommand<"document", { document: CodeReviewDocument | null; requestId: number }>
  | BridgeCommand<"workspace", CodeReviewWorkspaceState>
  | BridgeCommand<
      "workspaceView",
      Pick<CodeReviewWorkspaceState, "compact" | "selectedPath" | "sidebarOpen">
    >
  | BridgeCommand<"comments", readonly CodeReviewInlineComment[]>
  /** The line the native composer is open on, highlighted as its anchor; `null` clears it. */
  | BridgeCommand<"selection", CodeReviewLineReference | null>
  | BridgeCommand<
      "settings",
      { mode: CodeReviewViewMode; showLineNumbers?: boolean; wrapLines: boolean }
    >
  | BridgeCommand<"reveal", CodeReviewLineReference>;

export type CodeReviewClientEvent =
  | BridgeEvent<"ready", { workspaceView?: boolean }>
  | BridgeEvent<"commentTap", { id: string; requestId: number }>
  | BridgeEvent<"filesOpen", { open: boolean }>
  | BridgeEvent<"rendered", { renderMs: number; requestId: number }>
  | BridgeEvent<"fileSelect", { path: string; requestId: number }>
  | BridgeEvent<"lineTap", { reference: CodeReviewLineReference; requestId: number }>
  | BridgeEvent<"diffUnavailable", { message: string; requestId: number }>
  | BridgeEvent<"error", { message: string; requestId: number }>;

type BridgeCommand<TCommand extends string, TPayload> = {
  command: TCommand;
  payload: TPayload;
  sequence: number;
  version: typeof CODE_REVIEW_BRIDGE_VERSION;
};

type BridgeEvent<
  TType extends string,
  TPayload extends Record<string, unknown> = Record<never, never>,
> = {
  type: TType;
  version: typeof CODE_REVIEW_BRIDGE_VERSION;
} & TPayload;

export function codeReviewWorkspaceRevision(files: readonly CodeReviewFileItem[]): string {
  return files
    .map(
      (file) =>
        `${file.treePath}\u0000${file.status}\u0000${String(file.additions)}\u0000${String(file.deletions)}\u0000${String(file.countsAreNet === false ? 0 : 1)}\u0000${String(file.sourceOnly === true ? 1 : 0)}`,
    )
    .join("\u0001");
}

export function codeReviewDocumentRevision(
  path: string,
  source: string,
  patches: readonly CodeReviewPatch[],
  displayState?: CodeReviewDocument["displayState"],
): string {
  let hash = 0x81_1c_9d_c5;
  const append = (value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 0x01_00_01_93);
    }
  };
  append(path);
  append(source);
  append(displayState ?? "content");
  for (const patch of patches) {
    append(patch.kind);
    append(patch.diff);
  }
  return `${path}:${String(source.length)}:${String(patches.length)}:${(hash >>> 0).toString(36)}`;
}
