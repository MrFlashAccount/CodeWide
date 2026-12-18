import type { StoredComposerPreferences, StoredDraftAttachment } from "./thread-ui-state-types";

/** Compares persisted preference values without relying on projection identity. */
export function sameComposerPreferences(
  left: StoredComposerPreferences,
  right: StoredComposerPreferences,
): boolean {
  return (
    left === right ||
    (left.effort === right.effort &&
      left.model === right.model &&
      left.permissions === right.permissions &&
      left.personality === right.personality &&
      sameServiceTier(left, right) &&
      left.sendMode === right.sendMode &&
      sameStrings(left.skillPaths, right.skillPaths))
  );
}

function sameServiceTier(
  left: StoredComposerPreferences,
  right: StoredComposerPreferences,
): boolean {
  return left.serviceTier === right.serviceTier;
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Compares durable attachment values without relying on SQLite projection identity. */
export function sameComposerAttachments(
  left: readonly StoredDraftAttachment[],
  right: readonly StoredDraftAttachment[],
): boolean {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((attachment, index) => sameComposerAttachment(attachment, right[index])))
  );
}

function sameComposerAttachment(
  left: StoredDraftAttachment,
  right: StoredDraftAttachment | undefined,
): boolean {
  return (
    right !== undefined &&
    left.id === right.id &&
    left.kind === right.kind &&
    left.name === right.name &&
    left.path === right.path &&
    left.rootId === right.rootId &&
    sameAttachmentEditor(left.editor, right.editor) &&
    sameAttachmentPreview(left.preview, right.preview)
  );
}

function sameAttachmentEditor(
  left: StoredDraftAttachment["editor"],
  right: StoredDraftAttachment["editor"],
): boolean {
  return (
    left === right ||
    (left !== undefined && right !== undefined && left.revision === right.revision)
  );
}

function sameAttachmentPreview(
  left: StoredDraftAttachment["preview"],
  right: StoredDraftAttachment["preview"],
): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.bytes === right.bytes &&
      left.mimeType === right.mimeType &&
      left.text === right.text &&
      left.uri === right.uri)
  );
}
