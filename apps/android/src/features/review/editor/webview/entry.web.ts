import {
  File as PierreFile,
  FileDiff,
  type DiffLineAnnotation,
  type FileContents,
  type FileDiffOptions,
  type FileOptions,
  type LineAnnotation,
  type OnDiffLineClickProps,
  type OnLineClickProps,
} from "@pierre/diffs";
import { createFileNavigation, editorElement as requiredElement } from "./fileNavigation.web";
import {
  captureDiffViewport,
  isDiffContextSwitch,
  restoreDiffViewport,
} from "./diffViewportAnchor.web";
import { readRecordedPatch, renderRawPatch } from "./recordedPatch.web";
import { lineReference, patchLineText, sourceLineText } from "./lineText.web";
import { materializeBeforeSource as reconstructBeforeSource } from "./materializeRecordedDiff.web";

import {
  CODE_REVIEW_BRIDGE_VERSION,
  type CodeReviewClientEvent,
  type CodeReviewDocument,
  type CodeReviewHostCommand,
  type CodeReviewInlineComment,
  type CodeReviewViewMode,
  type CodeReviewWorkspaceState,
} from "../editorBridge";
import {
  codeReviewDocumentEmptyState,
  EMPTY_CHANGES_STATE,
  EMPTY_CHANGES_TREE_STATE,
  LOADING_CHANGE_STATE,
  type CodeReviewEmptyState,
} from "../editorEmptyState";
import type { CodeReviewLineReference } from "../../comments/reviewComment";

/** Every annotation is a comment: the line composer is native, never part of the document. */
type AnnotationMetadata = { readonly comment: CodeReviewInlineComment };
type CodeReviewClientPayload = CodeReviewClientEvent extends infer Event
  ? Event extends CodeReviewClientEvent
    ? Omit<Event, "version">
    : never
  : never;

const MATERIALIZED_SOURCE_CACHE_LIMIT = 24;

let latestRequestId = 0;
let latestHostSequence = 0;
let currentDocument: CodeReviewDocument | null = null;
let currentComments: readonly CodeReviewInlineComment[] = [];
let currentWorkspace: CodeReviewWorkspaceState = {
  compact: false,
  files: [],
  revision: "",
  selectedPath: null,
  sidebarOpen: false,
};
/** The line the native composer is open on; highlighted as its anchor. */
let currentSelection: CodeReviewLineReference | null = null;
let currentMode: CodeReviewViewMode = "source";
let wrapLines = false;
let showLineNumbers = true;
let fileRenderer: PierreFile<AnnotationMetadata> | null = null;
let diffRenderer: FileDiff<AnnotationMetadata> | null = null;
let activeFileRenderer: PierreFile<AnnotationMetadata> | null = null;
let activeDiffRenderer: FileDiff<AnnotationMetadata> | null = null;
let pendingRender: { requestId: number; startedAt: number } | null = null;
let pendingReveal: CodeReviewLineReference | null = null;
let revealedReference: CodeReviewLineReference | null = null;
const materializedBefore = new Map<string, string | null>();

const treeEmptyHost = requiredElement("tree-empty");
const previewHost = requiredElement("preview");
const previewEmptyHost = requiredElement("preview-empty");
const imageHost = requiredElement("image-preview");
const imageElement = requiredElement("review-image");

const fileHost = document.createElement("div");
const diffHost = document.createElement("div");
const patchHost = document.createElement("div");
type PatchView = {
  readonly host: HTMLElement;
  renderer: FileDiff<AnnotationMetadata> | null;
};
const patchViews: PatchView[] = [];
fileHost.className = "pierre-preview-host";
diffHost.className = "pierre-preview-host";
patchHost.className = "pierre-preview-host";
patchHost.hidden = true;
previewHost.replaceChildren(fileHost, diffHost, patchHost, imageHost);

const updateFileNavigation = createFileNavigation(
  (path) => {
    post({ path, requestId: latestRequestId, type: "fileSelect" });
  },
  (open) => {
    post({ open, type: "filesOpen" });
  },
);

function post(payload: CodeReviewClientPayload): void {
  window.ReactNativeWebView?.postMessage(
    JSON.stringify({ version: CODE_REVIEW_BRIDGE_VERSION, ...payload }),
  );
}

function receiveHostMessage(data: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return;
  }
  if (!isHostCommand(parsed) || parsed.sequence <= latestHostSequence) {
    return;
  }
  latestHostSequence = parsed.sequence;
  switch (parsed.command) {
    case "document":
      showDocument(parsed.payload.document, parsed.payload.requestId);
      break;
    case "settings":
      currentMode = parsed.payload.mode;
      wrapLines = parsed.payload.wrapLines;
      showLineNumbers = parsed.payload.showLineNumbers !== false;
      // Pierre skips rendering when the file and annotations are unchanged.
      // Display-only options are not part of that equality check, so settings
      // changes must explicitly invalidate the fast path.
      renderCurrentDocument(true);
      break;
    case "comments":
      currentComments = parsed.payload;
      refreshAnnotations();
      break;
    case "workspaceView":
      updateWorkspace({
        ...currentWorkspace,
        compact: parsed.payload.compact,
        selectedPath: parsed.payload.selectedPath,
        sidebarOpen: parsed.payload.sidebarOpen,
      });
      break;
    case "workspace":
      updateWorkspace(parsed.payload);
      break;
    case "selection":
      currentSelection = parsed.payload;
      highlightSelection();
      break;
    case "reveal":
      pendingReveal = parsed.payload;
      revealedReference = parsed.payload;
      revealPendingLine(activeFileRenderer ?? activeDiffRenderer);
      break;
  }
}

function showDocument(document: CodeReviewDocument | null, requestId: number): void {
  const anchor =
    currentMode !== "source" &&
    pendingReveal === null &&
    isDiffContextSwitch(currentDocument, document)
      ? captureDiffViewport(patchHost.hidden === false ? patchHost : diffHost, previewHost)
      : null;
  latestRequestId = requestId;
  currentDocument = document;
  renderCurrentDocument();
  if (anchor !== null) {
    restoreDiffViewport(patchHost.hidden === false ? patchHost : diffHost, previewHost, anchor);
  }
}

function isHostCommand(value: unknown): value is CodeReviewHostCommand {
  if (!isHostEnvelope(value) || !isHostCommandName(value.command)) {
    return false;
  }
  if (value.command !== "workspaceView") {
    return true;
  }
  if (!isRecord(value.payload)) {
    return false;
  }
  const { compact, selectedPath, sidebarOpen } = value.payload;
  return (
    typeof compact === "boolean" &&
    typeof sidebarOpen === "boolean" &&
    (selectedPath === null || typeof selectedPath === "string")
  );
}

function isHostEnvelope(value: unknown): value is {
  command: string;
  payload: unknown;
  sequence: number;
  version: typeof CODE_REVIEW_BRIDGE_VERSION;
} {
  if (!isRecord(value)) {
    return false;
  }
  return (
    value["version"] === CODE_REVIEW_BRIDGE_VERSION &&
    Number.isSafeInteger(value["sequence"]) &&
    typeof value["command"] === "string" &&
    "payload" in value
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isHostCommandName(value: string): boolean {
  return [
    "document",
    "settings",
    "comments",
    "workspace",
    "workspaceView",
    "selection",
    "reveal",
  ].includes(value);
}

function updateWorkspace(payload: CodeReviewWorkspaceState): void {
  currentWorkspace = payload;
  updateFileNavigation(payload);
  setEmptyState(treeEmptyHost, payload.files.length === 0 ? EMPTY_CHANGES_TREE_STATE : null);
  if (currentDocument === null) {
    renderCurrentDocument();
  }
}

function renderCurrentDocument(forceRender = false): void {
  imageHost.hidden = true;
  const document = currentDocument;
  if (document?.displayState !== "image") {
    imageElement.removeAttribute("src");
  }
  if (document === null) {
    renderMissingDocument();
    return;
  }
  const requestId = latestRequestId;
  pendingRender = { requestId, startedAt: performance.now() };
  try {
    const emptyState = codeReviewDocumentEmptyState(document, currentMode);
    if (emptyState !== null) {
      renderEmptyDocument(emptyState);
      return;
    }
    setEmptyState(previewEmptyHost, null);
    renderDocumentContent(document, forceRender);
  } catch (error) {
    pendingRender = null;
    post({
      message: error instanceof Error ? error.message : "Code preview failed",
      requestId,
      type: "error",
    });
  }
}

function renderImageDocument(document: CodeReviewDocument & { displayState: "image" }): void {
  fileHost.hidden = true;
  diffHost.hidden = true;
  patchHost.hidden = true;
  activeFileRenderer = null;
  activeDiffRenderer = null;
  imageHost.hidden = false;
  imageElement.setAttribute("src", document.imageDataUrl);
  finishRender();
}

function renderMissingDocument(): void {
  fileHost.hidden = true;
  diffHost.hidden = true;
  patchHost.hidden = true;
  if (currentWorkspace.files.length === 0) {
    setEmptyState(previewEmptyHost, EMPTY_CHANGES_STATE);
  } else if (currentWorkspace.selectedPath !== null) {
    setEmptyState(previewEmptyHost, LOADING_CHANGE_STATE, true);
  } else {
    setEmptyState(previewEmptyHost, {
      message: "Choose a changed file from the tree.",
      title: "Select a file",
    });
  }
}

function renderEmptyDocument(emptyState: CodeReviewEmptyState): void {
  fileHost.hidden = true;
  diffHost.hidden = true;
  patchHost.hidden = true;
  activeFileRenderer = null;
  activeDiffRenderer = null;
  setEmptyState(previewEmptyHost, emptyState);
  finishRender();
}

function renderDocumentContent(document: CodeReviewDocument, forceRender: boolean): void {
  if (document.displayState === "image") {
    renderImageDocument(document);
    return;
  }
  if (document.displayState === "unsupported") {
    return;
  }
  if (currentMode === "source") {
    renderSource(document, forceRender);
  } else {
    renderDiff(document, currentMode, forceRender);
  }
}

function setEmptyState(
  host: HTMLElement,
  state: CodeReviewEmptyState | null,
  loading = false,
): void {
  host.hidden = state === null;
  if (loading) {
    host.dataset["loading"] = "true";
  } else {
    delete host.dataset["loading"];
  }
  if (state === null) {
    return;
  }
  const title = host.querySelector<HTMLElement>("[data-empty-title]");
  const message = host.querySelector<HTMLElement>("[data-empty-message]");
  if (title !== null) {
    title.textContent = state.title;
  }
  if (message !== null) {
    message.textContent = state.message;
  }
}

function renderSource(payload: CodeReviewDocument, forceRender = false): void {
  fileHost.hidden = false;
  diffHost.hidden = true;
  patchHost.hidden = true;
  const instance = ensureFileRenderer();
  instance.setOptions(fileOptions());
  activeFileRenderer = instance;
  activeDiffRenderer = null;
  instance.render({
    containerWrapper: fileHost,
    file: fileContents(payload.path, payload.source, `${payload.revision}:source`),
    forceRender,
    lineAnnotations: fileAnnotations(payload),
  });
  revealPendingLine(instance);
}

function renderDiff(
  payload: CodeReviewDocument,
  mode: Exclude<CodeReviewViewMode, "source">,
  forceRender = false,
): void {
  const before = materializeBeforeSource(payload);
  if (before === null) {
    if (payload.fullFileDiff === true) {
      renderEmptyDocument({
        message: "Recorded edits cannot be aligned with the current file.",
        title: "Diff unavailable",
      });
      return;
    }
    renderRecordedPatches(payload, mode, forceRender);
    return;
  }
  fileHost.hidden = true;
  diffHost.hidden = false;
  patchHost.hidden = true;
  const instance = ensureDiffRenderer();
  instance.setOptions(diffOptions(mode));
  activeFileRenderer = null;
  activeDiffRenderer = instance;
  instance.render({
    containerWrapper: diffHost,
    forceRender,
    lineAnnotations: diffAnnotations(payload),
    newFile: fileContents(payload.path, payload.source, `${payload.revision}:new`),
    oldFile: fileContents(payload.path, before, `${payload.revision}:old`),
  });
  revealPendingLine(instance);
}

/** Recorded edits are authoritative even without a complete before/after file. */
function renderRecordedPatches(
  payload: CodeReviewDocument,
  mode: Exclude<CodeReviewViewMode, "source">,
  forceRender: boolean,
): void {
  fileHost.hidden = true;
  diffHost.hidden = true;
  patchHost.hidden = false;
  patchHost.dataset["wrap"] = String(wrapLines);
  activeFileRenderer = null;
  activeDiffRenderer = null;
  trimRecordedPatchViews(payload.patches.length);
  const annotations = diffAnnotations(payload);
  for (const [index, patch] of payload.patches.entries()) {
    const view = recordedPatchViewAt(index);
    const parsed = readRecordedPatch(
      payload.path,
      patch,
      `${payload.revision}:recorded:${String(index)}`,
    );
    if (parsed === null) {
      view.renderer?.cleanUp();
      view.renderer = null;
      renderRawPatch(view.host, patch.diff);
      continue;
    }
    if (view.renderer === null) {
      view.host.replaceChildren();
      view.renderer = new FileDiff<AnnotationMetadata>(diffOptions(mode));
    }
    const instance = view.renderer;
    instance.setOptions({
      ...diffOptions(mode),
      onLineClick: (event) => {
        activeFileRenderer = null;
        activeDiffRenderer = instance;
        const side = diffSide(event);
        selectLine(
          lineReference({
            line: event.lineNumber,
            path: payload.path,
            side,
            text: patchLineText(parsed.text, side, event.lineNumber),
          }),
        );
      },
    });
    activeDiffRenderer = instance;
    instance.render({
      containerWrapper: view.host,
      fileDiff: parsed.metadata,
      forceRender,
      lineAnnotations: annotations,
    });
  }
  // Plain text renders synchronously and has no Pierre onPostRender callback.
  if (activeDiffRenderer === null) {
    finishRender();
  }
}

function trimRecordedPatchViews(count: number): void {
  while (patchViews.length > count) {
    const removed = patchViews.pop();
    removed?.renderer?.cleanUp();
    removed?.host.remove();
  }
}

function recordedPatchViewAt(index: number): PatchView {
  let view = patchViews.at(index);
  if (view === undefined) {
    view = { host: document.createElement("section"), renderer: null };
    patchHost.append(view.host);
    patchViews.push(view);
  }
  return view;
}

function ensureFileRenderer(): PierreFile<AnnotationMetadata> {
  fileRenderer ??= new PierreFile<AnnotationMetadata>(fileOptions());
  return fileRenderer;
}

function ensureDiffRenderer(): FileDiff<AnnotationMetadata> {
  diffRenderer ??= new FileDiff<AnnotationMetadata>(diffOptions("unified"));
  return diffRenderer;
}

function fileOptions(): FileOptions<AnnotationMetadata> {
  return {
    disableFileHeader: true,
    disableLineNumbers: !showLineNumbers,
    lineHoverHighlight: "number",
    onLineClick: (event: OnLineClickProps) => {
      if (currentDocument !== null) {
        selectLine(
          lineReference({
            line: event.lineNumber,
            path: currentDocument.path,
            side: "new",
            text: sourceLineText(currentDocument.source, event.lineNumber),
          }),
        );
      }
    },
    onPostRender: () => {
      finishRender();
    },
    overflow: wrapLines ? "wrap" : "scroll",
    renderAnnotation,
    stickyHeader: false,
    themeType: "dark",
  };
}

function diffOptions(
  mode: Exclude<CodeReviewViewMode, "source">,
): FileDiffOptions<AnnotationMetadata> {
  return {
    collapsedContextThreshold: Number.MAX_SAFE_INTEGER,
    diffIndicators: "bars",
    diffStyle: mode === "split" ? "split" : "unified",
    disableFileHeader: true,
    disableLineNumbers: !showLineNumbers,
    expandUnchanged: true,
    hunkSeparators: "simple",
    lineDiffType: "word-alt",
    lineHoverHighlight: "number",
    onLineClick: (event: OnDiffLineClickProps) => {
      if (currentDocument !== null) {
        selectLine(referenceForDiffLine(currentDocument, event));
      }
    },
    onPostRender: () => {
      finishRender();
    },
    overflow: wrapLines ? "wrap" : "scroll",
    renderAnnotation,
    stickyHeader: false,
    themeType: "dark",
    // WebView 124 crashes when painting Pierre's relative rgb() word backgrounds.
    unsafeCSS: `:host {
      --diffs-bg-addition-emphasis-override: color-mix(in srgb, var(--review-green) 32%, var(--review-canvas));
      --diffs-bg-deletion-emphasis-override: color-mix(in srgb, var(--review-red) 32%, var(--review-canvas));
    }`,
  };
}

function finishRender(): void {
  revealPendingLine(activeFileRenderer ?? activeDiffRenderer);
  const pending = pendingRender;
  if (pending === null || pending.requestId !== latestRequestId) {
    return;
  }
  pendingRender = null;
  post({
    renderMs: performance.now() - pending.startedAt,
    requestId: pending.requestId,
    type: "rendered",
  });
}

function fileContents(path: string, contents: string, cacheKey: string): FileContents {
  return { cacheKey, contents, name: path };
}

function materializeBeforeSource(payload: CodeReviewDocument): string | null {
  if (materializedBefore.has(payload.revision)) {
    return materializedBefore.get(payload.revision) ?? null;
  }
  const source = reconstructBeforeSource(payload);
  rememberMaterialized(payload.revision, source);
  return source;
}

function rememberMaterialized(revision: string, source: string | null): void {
  materializedBefore.set(revision, source);
  while (materializedBefore.size > MATERIALIZED_SOURCE_CACHE_LIMIT) {
    const oldest = materializedBefore.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    materializedBefore.delete(oldest);
  }
}

/** A line of the before/after diff, quoting its text from that side's complete file. */
function referenceForDiffLine(
  payload: CodeReviewDocument,
  event: OnDiffLineClickProps,
): CodeReviewLineReference {
  const side = diffSide(event);
  const source = side === "old" ? materializeBeforeSource(payload) : payload.source;
  return lineReference({
    line: event.lineNumber,
    path: payload.path,
    side,
    text: sourceLineText(source, event.lineNumber),
  });
}

function diffSide(event: OnDiffLineClickProps): CodeReviewLineReference["side"] {
  return event.annotationSide === "deletions" ? "old" : "new";
}

/** A tapped line becomes the composer's anchor at once; the native host then opens its composer. */
function selectLine(reference: CodeReviewLineReference): void {
  if (window.getSelection()?.isCollapsed === false) {
    return;
  }
  currentSelection = reference;
  post({ reference, requestId: latestRequestId, type: "lineTap" });
  highlightSelection();
}

function highlightSelection(): void {
  const active = activeFileRenderer ?? activeDiffRenderer;
  if (active !== null) {
    selectPreviewLine(active);
  }
}

function refreshAnnotations(): void {
  const document = currentDocument;
  const active = activeFileRenderer ?? activeDiffRenderer;
  if (document === null || active === null) {
    return;
  }
  if (patchHost.hidden === false) {
    refreshPatchAnnotations(document);
  } else {
    activeFileRenderer?.setLineAnnotations(fileAnnotations(document));
    activeDiffRenderer?.setLineAnnotations(diffAnnotations(document));
    active.rerender();
  }
  selectPreviewLine(active);
}

function refreshPatchAnnotations(payload: CodeReviewDocument): void {
  const annotations = diffAnnotations(payload);
  for (const { renderer } of patchViews) {
    if (renderer !== null) {
      renderer.setLineAnnotations(annotations);
      renderer.rerender();
    }
  }
}

/** Highlights the composer's line, else the last revealed line of this document. */
function selectPreviewLine(
  instance: PierreFile<AnnotationMetadata> | FileDiff<AnnotationMetadata>,
): void {
  const path = currentDocument?.path;
  const selected =
    currentSelection?.path === path
      ? currentSelection
      : revealedReference?.path === path
        ? revealedReference
        : null;
  instance.setSelectedLines(
    selected === null
      ? null
      : {
          end: selected.line,
          side: selected.side === "old" ? "deletions" : "additions",
          start: selected.line,
        },
    { notify: false },
  );
}

function revealPendingLine(
  instance: PierreFile<AnnotationMetadata> | FileDiff<AnnotationMetadata> | null,
): void {
  if (instance === null || pendingReveal === null || currentDocument?.path !== pendingReveal.path) {
    return;
  }
  const reveal = pendingReveal;
  requestAnimationFrame(() => {
    if (pendingReveal !== reveal || currentDocument?.path !== reveal.path) {
      return;
    }
    const host =
      patchHost.hidden === false ? patchHost : currentMode === "source" ? fileHost : diffHost;
    if (scrollToReference(host, reveal)) {
      pendingReveal = null;
    }
  });
}

function scrollToReference(host: HTMLElement, reveal: CodeReviewLineReference): boolean {
  const opposite = reveal.side === "old" ? "change-addition" : "change-deletion";
  const selector = `[data-column-number="${String(reveal.line)}"]:not([data-line-type="${opposite}"])`;
  for (const content of host.querySelectorAll("diffs-container")) {
    const target = content.shadowRoot?.querySelector(selector) ?? null;
    if (target !== null) {
      target.scrollIntoView({ block: "center", inline: "nearest" });
      return true;
    }
  }
  return false;
}

function fileAnnotations(payload: CodeReviewDocument): LineAnnotation<AnnotationMetadata>[] {
  const annotations: LineAnnotation<AnnotationMetadata>[] = [];
  for (const comment of currentComments) {
    if (comment.path === payload.path && comment.side === "new") {
      annotations.push({ lineNumber: comment.line, metadata: { comment } });
    }
  }
  return annotations;
}

function diffAnnotations(payload: CodeReviewDocument): DiffLineAnnotation<AnnotationMetadata>[] {
  const annotations: DiffLineAnnotation<AnnotationMetadata>[] = [];
  for (const comment of currentComments) {
    if (comment.path === payload.path) {
      annotations.push({
        lineNumber: comment.line,
        metadata: { comment },
        side: comment.side === "old" ? "deletions" : "additions",
      });
    }
  }
  return annotations;
}

/**
 * A comment under its line. A pending one keeps its text in place with the
 * shimmer; a failed one stops shimmering and shows the owner's reason below.
 */
function renderAnnotation(
  annotation: LineAnnotation<AnnotationMetadata> | DiffLineAnnotation<AnnotationMetadata>,
): HTMLElement {
  const { comment } = annotation.metadata;
  const root = document.createElement(comment.editable === true ? "button" : "div");
  if (comment.editable === true) {
    root.setAttribute("aria-label", "Edit comment: " + comment.body);
    root.onclick = (event) => {
      event.stopPropagation();
      post({ id: comment.id, requestId: latestRequestId, type: "commentTap" });
    };
  }
  root.className = "review-comment";
  root.dataset["state"] = comment.state;
  const body = document.createElement("div");
  body.className = "review-comment-body";
  body.textContent = comment.body;
  root.append(body);
  if (comment.state === "pending") {
    root.setAttribute("aria-busy", "true");
  }
  if (comment.state === "failed") {
    const error = document.createElement("div");
    error.className = "review-comment-error";
    error.setAttribute("role", "alert");
    error.textContent = comment.error;
    root.append(error);
  }
  return root;
}

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (value: string) => void };
  }
}

function receiveWindowMessage(event: MessageEvent<string>): void {
  receiveHostMessage(event.data);
}

function receiveDocumentMessage(event: Event): void {
  if ("data" in event && typeof event.data === "string") {
    receiveHostMessage(event.data);
  }
}

function startEditor(): void {
  window.addEventListener("message", receiveWindowMessage);
  document.addEventListener("message", receiveDocumentMessage);
  window.addEventListener("beforeunload", () => {
    fileRenderer?.cleanUp();
    diffRenderer?.cleanUp();
  });
  post({ type: "ready", workspaceView: true });
}

if (typeof window !== "undefined") {
  startEditor();
}
