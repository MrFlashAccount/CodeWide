import {
  fileExtension,
  fileMediaKind,
  isHtmlFile,
  isKnownCodeOrTextFile,
  isMarkdownFile,
} from "@codewide/file-types";

import type { GetTransferAccess, PrivateAssetSource } from "../data/private-transfer";

export type DocumentPreviewKind =
  | "csv"
  | "markdown"
  | "text"
  | "html"
  | "image"
  | "perfetto"
  | "download";

type DocumentPreviewRequestBase = {
  column?: number;
  getTransferAccess: GetTransferAccess;
  line?: number;
  name: string;
  path: string;
  source?: PrivateAssetSource;
};

export type DocumentPreviewRequest = {
  [Kind in DocumentPreviewKind]: DocumentPreviewRequestBase & { readonly kind: Kind };
}[DocumentPreviewKind];

export type DocumentPreviewSurface = "fullscreen" | "image-viewer" | "download";

/** Pick the presentation primitive before IO starts, so an image tap never
 * flashes the generic document sheet while its private file is materialized. */
export function documentPreviewSurface(kind: DocumentPreviewKind): DocumentPreviewSurface {
  if (kind === "image") {
    return "image-viewer";
  }
  return kind === "download" ? "download" : "fullscreen";
}

export type PreviewableDocumentTarget = {
  column?: number;
  kind: DocumentPreviewKind;
  line?: number;
  name: string;
  path: string;
};

export type RemoteDocumentLocation = {
  column?: number;
  line?: number;
  path: string;
};

export type MarkdownLineTarget = {
  line: number;
  segmentIndex: number;
};

/** Maps a source line to the bounded Markdown segment that renders it.
 * Segments normally preserve the source byte-for-byte. Very large fenced
 * blocks receive synthetic close/reopen fence lines, so match each segment's
 * original contribution instead of merely summing rendered line counts. */
export function markdownLineTarget(
  source: string,
  segments: readonly string[],
  requestedLine: number | undefined,
): MarkdownLineTarget | null {
  if (requestedLine === undefined || requestedLine < 1 || segments.length === 0) {
    return null;
  }
  const sourceLineCount = countNewlines(source) + 1;
  const line = Math.min(requestedLine, sourceLineCount);
  const targetOffset = sourceLineStartOffset(source, line);
  let sourceOffset = 0;

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segment = segments[segmentIndex];
    if (segment === undefined) {
      continue;
    }
    const contribution = segmentSourceContribution(segment, source, sourceOffset);
    const contributionEnd = sourceOffset + contribution.length;
    const isLast = segmentIndex === segments.length - 1;
    if (targetOffset < contributionEnd || isLast) {
      const sourcePrefixLength = Math.max(
        0,
        Math.min(contribution.length, targetOffset - sourceOffset),
      );
      return {
        line:
          1 +
          countNewlines(segment.slice(0, contribution.renderedStart)) +
          countNewlines(source.slice(sourceOffset, sourceOffset + sourcePrefixLength)),
        segmentIndex,
      };
    }
    sourceOffset = contributionEnd;
  }
  return null;
}

export function previewableDocumentKind(name: string, path: string): DocumentPreviewKind | null {
  const candidates = [name, path].map((candidate) => parseTextDocumentLocation(candidate).path);
  if (
    candidates.some((candidate) =>
      /\.(?:perfetto-trace|pftrace|perfetto)(?:\.gz)?$/iu.test(
        candidate.split(/[?#]/u, 1)[0] ?? "",
      ),
    )
  ) {
    return "perfetto";
  }
  if (candidates.some((candidate) => fileExtension(candidate) === "csv")) {
    return "csv";
  }
  if (candidates.some(isMarkdownFile)) {
    return "markdown";
  }
  if (candidates.some(isHtmlFile)) {
    return "html";
  }
  return null;
}

export function remoteFileKind(name: string, path: string, line?: number): DocumentPreviewKind {
  const candidates = [name, path].map((candidate) => parseTextDocumentLocation(candidate).path);
  const document = previewableDocumentKind(candidates[0] ?? name, candidates[1] ?? path);
  if (document !== null) {
    // Line references in CSV point into the source, including quoted multiline fields.
    return document === "csv" && line !== undefined ? "text" : document;
  }
  if (candidates.some((candidate) => fileMediaKind(candidate) === "image")) {
    return "image";
  }
  if (candidates.some(isKnownCodeOrTextFile)) {
    return "text";
  }
  return "download";
}

/** A `file:` URL without an authority, or with `localhost`, names a path on the
 * agent's host, the same path a bare absolute link names. Any other authority
 * names another machine and stays a URL. */
const HOST_FILE_URL_PREFIX = /^file:(?:\/\/(?:localhost)?(?=\/)|(?=\/(?!\/)))/iu;

function withoutHostFileScheme(value: string): string {
  return value.replace(HOST_FILE_URL_PREFIX, "");
}

/** The decoded absolute host path a `file:` URL names, or `null` for any other link. */
export function hostFileUrlPath(value: string): string | null {
  const raw = value.trim();
  if (!HOST_FILE_URL_PREFIX.test(raw)) {
    return null;
  }
  try {
    return decodeURIComponent(withoutHostFileScheme(raw));
  } catch {
    return null;
  }
}

export function isRemoteFileHref(value: string): boolean {
  const raw = withoutHostFileScheme(value.trim());
  const sourceReference = parseTextDocumentLocation(raw).path !== raw;
  return (
    raw !== "" &&
    !raw.startsWith("#") &&
    !raw.startsWith("//") &&
    !raw.includes("\0") &&
    (sourceReference || !/^[a-z][a-z\d+.-]*:/iu.test(raw))
  );
}

/** Resolve a path emitted by Codex against the remote thread cwd. The
 * companion remains the security boundary: it realpaths the result and only
 * serves files inside configured roots (or exact files observed from the app
 * server). */
export function resolveRemoteDocumentPath(value: string, cwd: string): string | null {
  return resolveRemoteDocumentLocation(value, cwd)?.path ?? null;
}

export function resolveRemoteDocumentLocation(
  value: string,
  cwd: string,
): RemoteDocumentLocation | null {
  const raw = withoutHostFileScheme(value.trim());
  if (!isRemoteFileHref(raw)) {
    return null;
  }
  const withoutFragment = raw.split("#", 1)[0] ?? "";
  const withoutQuery = withoutFragment.split("?", 1)[0] ?? "";
  if (withoutQuery === "") {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) {
    return null;
  }
  const base = cwd.startsWith("/") ? cwd : "/workspace";
  const normalized = normalizeAbsoluteRemotePath(
    decoded.startsWith("/") ? decoded : `${base}/${decoded}`,
  );
  return parseTextDocumentLocation(normalized);
}

export function resolvePreviewableDocumentLink(
  href: string,
  cwd: string,
): PreviewableDocumentTarget | null {
  const location = resolveRemoteDocumentLocation(href, cwd);
  if (location === null) {
    return null;
  }
  const name = remoteDocumentBasename(location.path);
  const kind = remoteFileKind(name, location.path, location.line);
  return {
    kind,
    name,
    path: location.path,
    ...(location.line === undefined ? {} : { line: location.line }),
    ...(location.column === undefined ? {} : { column: location.column }),
  };
}

export function remoteDocumentDirectory(path: string): string {
  const normalized = normalizeAbsoluteRemotePath(path);
  const boundary = normalized.lastIndexOf("/");
  return boundary <= 0 ? "/" : normalized.slice(0, boundary);
}

function remoteDocumentBasename(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? "document";
}

function sourceLineStartOffset(source: string, line: number): number {
  let offset = 0;
  for (let currentLine = 1; currentLine < line; currentLine += 1) {
    const newline = source.indexOf("\n", offset);
    if (newline < 0) {
      return source.length;
    }
    offset = newline + 1;
  }
  return offset;
}

function segmentSourceContribution(
  segment: string,
  source: string,
  sourceOffset: number,
): { length: number; renderedStart: number } {
  const remaining = source.slice(sourceOffset);
  const candidateStarts = [0];
  let newline = segment.indexOf("\n");
  while (newline >= 0 && newline + 1 < Math.min(segment.length, 512)) {
    candidateStarts.push(newline + 1);
    newline = segment.indexOf("\n", newline + 1);
  }
  let best = { length: 0, renderedStart: 0 };
  for (const renderedStart of candidateStarts) {
    const length = commonPrefixLength(segment, renderedStart, remaining);
    if (length > best.length) {
      best = { length, renderedStart };
    }
  }
  return best;
}

function commonPrefixLength(segment: string, segmentStart: number, source: string): number {
  const limit = Math.min(segment.length - segmentStart, source.length);
  let length = 0;
  while (
    length < limit &&
    segment.charCodeAt(segmentStart + length) === source.charCodeAt(length)
  ) {
    length += 1;
  }
  return length;
}

function countNewlines(value: string): number {
  let count = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) === 10) {
      count += 1;
    }
  }
  return count;
}

/** Codex renders source references as `/path/file.ts:line[:column]`. The
 * location is navigation metadata, not part of the remote filename. Strip it
 * only when the preceding path is a known text/code document so binary files
 * with numeric colon suffixes retain their literal path. */
function parseTextDocumentLocation(path: string): RemoteDocumentLocation {
  const match = /^(.*?):([1-9]\d*)(?::([1-9]\d*))?$/u.exec(path);
  if (match === null) {
    return { path };
  }
  const documentPath = match[1];
  if (documentPath === undefined || !isKnownCodeOrTextFile(documentPath)) {
    return { path };
  }
  const line = Number(match[2]);
  const column = match[3] === undefined ? undefined : Number(match[3]);
  return {
    line,
    path: documentPath,
    ...(column === undefined ? {} : { column }),
  };
}

function normalizeAbsoluteRemotePath(value: string): string {
  const segments: string[] = [];
  for (const segment of value.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return `/${segments.join("/")}`;
}

/** Wrap HTML fragments without narrowing the document's own browser capabilities. */
export function interactiveHtmlDocument(source: string): string {
  const head = `<meta name="viewport" content="width=device-width, initial-scale=1"><style>:root{color-scheme:light dark}html{font-family:system-ui,sans-serif;line-height:1.45;padding:16px}body{margin:0;overflow-wrap:anywhere}img,video,svg,canvas{max-width:100%;height:auto}table{display:block;max-width:100%;overflow:auto;border-collapse:collapse}pre{overflow:auto}a{color:#79a9ff}</style>`;
  const headTag = /<head(?:\s[^>]*)?>/iu;
  if (headTag.test(source)) {
    return source.replace(headTag, (match) => `${match}${head}`);
  }
  const htmlTag = /<html(?:\s[^>]*)?>/iu;
  if (htmlTag.test(source)) {
    return source.replace(htmlTag, (match) => `${match}<head>${head}</head>`);
  }
  return `<!doctype html><html><head>${head}</head><body>${source}</body></html>`;
}
