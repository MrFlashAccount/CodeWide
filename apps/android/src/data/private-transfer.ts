import { cachedAttachmentFetch } from "../native/attachment-cache/cached-transfer";
import { checkAborted } from "../native/check-aborted";
import type {
  CompanionConnectionTransport,
  CompanionTransport,
  CompanionTransportInit,
} from "../native/companionTransportContract";
import { urlTransport } from "../native/urlTransport";
import { companionHttpUrl } from "./companion-http-url";
import type { StoredConnection } from "./connection-profile-types";
import { unknownRecord } from "./unknownRecord";

/** One authenticated Companion address space; `baseUrl` is meaningful only to `transport`. */
export type TransferAccess = {
  authorization: string;
  baseUrl: string;
  cacheScope?: string;
  transport: CompanionTransport;
};
export type GetTransferAccess = (forceRefresh?: boolean) => Promise<TransferAccess>;

export type PrivateAssetSource =
  | { headers?: Record<string, string>; kind: "direct"; uri: string }
  | { kind: "path"; path: string }
  | { id: string; kind: "content" }
  | { kind: "remote"; url: string }
  | { cacheRevision?: string; kind: "scoped"; path: string; rootId: string };

export type PrivateAssetImageVariant = "detail" | "original" | "preview";

type MediaId = string & { readonly __mediaId: unique symbol };
type MediaAssetSource = { readonly id: MediaId; readonly kind: "media" };
type ResolvedPrivateAssetSource =
  | Exclude<PrivateAssetSource, { kind: "direct" | "remote" }>
  | MediaAssetSource;

export type PrivateAssetTextResult = {
  contentType: string | null;
  nextOffset: number;
  text: string;
  totalBytes: number | null;
  truncated: boolean;
};

type TransferRequest = { init?: CompanionTransportInit; uri: string };

const MAX_PRIVATE_ASSET_TEXT_PAGE_BYTES = Number("2097152");
const PARTIAL_CONTENT = 206;
const UNSUPPORTED_MEDIA_STATUS = 415;

/** The authenticated text endpoint rejected bytes that cannot be shown as text. */
export class UnsupportedPrivateTextFormatError extends Error {
  constructor() {
    super("Unsupported text format");
    this.name = "UnsupportedPrivateTextFormatError";
  }
}

/**
 * The only authenticated HTTP boundary for private data. Callers describe a
 * source or destination; they never retain bearer tokens or companion URLs.
 * A rejected session is refreshed once for every operation, including upload
 * resume probes and ranged downloads.
 */
async function fetchAuthenticatedTransfer(
  getAccess: GetTransferAccess,
  createRequest: (access: TransferAccess) => TransferRequest,
): Promise<Response> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const access = await getAccess(attempt > 0);
    const request = createRequest(access);
    const response = await access.transport.fetch(request.uri, {
      ...request.init,
      headers: mergeHeaders({ authorization: access.authorization }, request.init?.headers),
    });
    if (attempt === 0 && isAuthorizationStatus(response.status)) {
      continue;
    }
    return response;
  }
  throw new Error("Private transfer authorization did not recover");
}

export async function fetchPrivateAsset(
  source: PrivateAssetSource,
  getAccess: GetTransferAccess | null,
  init: CompanionTransportInit = {},
): Promise<Response> {
  if (source.kind === "direct") {
    return cachedAttachmentFetch({
      init: {
        ...init,
        headers: mergeHeaders(source.headers, init.headers),
      },
      options: { identity: source.uri, scope: "direct" },
      transport: urlTransport,
      uri: source.uri,
    });
  }
  if (getAccess === null) {
    throw new Error("Private asset access is unavailable");
  }
  const resolved =
    source.kind === "remote" ? await materializeRemoteAsset(source.url, getAccess) : source;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const access = await getAccess(attempt > 0);
    const response = await cachedAttachmentFetch({
      init: {
        ...init,
        headers: mergeHeaders({ authorization: access.authorization }, init.headers),
      },
      options: {
        identity: resolvedPrivateAssetCacheKey(resolved),
        scope: access.cacheScope ?? access.baseUrl,
      },
      transport: access.transport,
      uri: privateAssetUrl(resolved, access),
    });
    if (attempt === 0 && isAuthorizationStatus(response.status)) {
      continue;
    }
    return response;
  }
  throw new Error("Private attachment authorization did not recover");
}

/** Sends a device file directly to the authenticated PR attachment endpoint. */
export async function fetchForgeAttachmentUpload(
  target: { readonly name: string; readonly pullRequest: string },
  getAccess: GetTransferAccess,
  init: CompanionTransportInit,
): Promise<Response> {
  return fetchAuthenticatedTransfer(getAccess, (access) => {
    const uri = new URL(companionHttpUrl(access.baseUrl, "/v1/forge/comment-attachment"));
    uri.searchParams.set("pullRequest", target.pullRequest);
    uri.searchParams.set("name", target.name);
    return { init, uri: uri.toString() };
  });
}

export async function fetchScopedUpload(
  rootId: string,
  path: string,
  getAccess: GetTransferAccess,
  init: CompanionTransportInit,
): Promise<Response> {
  return fetchAuthenticatedTransfer(getAccess, (access) => ({
    init,
    uri: scopedTransferUrl(access, "/v1/files/upload", rootId, path),
  }));
}

type TextRequest = {
  readonly accept: string | undefined;
  readonly getAccess: GetTransferAccess | null;
  readonly signal: AbortSignal | undefined;
  readonly source: PrivateAssetSource;
};

type TextPage = { readonly limit: number; readonly offset: number };
type CompleteTextOptions = { readonly accept: string; readonly signal: AbortSignal };

/** Read a single revision to completion, following the Companion's UTF-8 byte boundaries. */
export async function readCompletePrivateAssetText(
  source: PrivateAssetSource,
  getAccess: GetTransferAccess | null,
  options: CompleteTextOptions,
): Promise<string> {
  const request = { ...options, getAccess, source };
  const { signal } = options;
  checkAborted(signal);
  // HTTP ranges can split a UTF-8 character. Only Companion text routes align pages.
  if (source.kind === "direct" || source.kind === "remote") {
    const response = await fetchPrivateTextResponse(request, null);
    if (response.status === PARTIAL_CONTENT) {
      throw new Error("Incomplete document response");
    }
    const text = await response.text();
    checkAborted(signal);
    return text;
  }

  async function readPage(offset: number) {
    const response = await fetchPrivateTextResponse(request, {
      limit: MAX_PRIVATE_ASSET_TEXT_PAGE_BYTES,
      offset,
    });
    const text = await response.text();
    checkAborted(signal);
    const { headers } = response;
    const page = companionTextResult(headers, text, offset);
    // Standalone reads can skip a partial character. The previous page already
    // ended on a character boundary, so any gap here would lose document bytes.
    if (
      requiredIntegerHeader(headers, "x-content-offset") !== offset ||
      (page.truncated && page.nextOffset <= offset)
    ) {
      throw new Error("Incomplete document response");
    }
    return { ...page, revision: headers.get("etag") };
  }

  let page = await readPage(0);
  const { revision, totalBytes } = page;
  const chunks = [page.text];
  while (page.truncated) {
    page = await readPage(page.nextOffset);
    if (page.totalBytes !== totalBytes || page.revision !== revision) {
      throw new Error("Document changed during download");
    }
    chunks.push(page.text);
  }
  return chunks.join("");
}

export async function readPrivateAssetText(
  source: PrivateAssetSource,
  getAccess: GetTransferAccess | null,
  options: {
    accept?: string;
    limit?: number;
    offset?: number;
    signal?: AbortSignal;
  } = {},
): Promise<PrivateAssetTextResult> {
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = Math.min(
    MAX_PRIVATE_ASSET_TEXT_PAGE_BYTES,
    Math.max(1, Math.floor(options.limit ?? MAX_PRIVATE_ASSET_TEXT_PAGE_BYTES)),
  );
  const response = await fetchPrivateTextResponse(
    { accept: options.accept, getAccess, signal: options.signal, source },
    { limit, offset },
  );
  const text = await response.text();
  if (source.kind !== "direct" && source.kind !== "remote") {
    return companionTextResult(response.headers, text, offset);
  }
  const encodedBytes = utf8Length(text);
  const rangeInfo = parseContentRange(response.headers.get("content-range"));
  const totalBytes = rangeInfo?.total ?? parseContentLength(response.headers.get("content-length"));
  const nextOffset = rangeInfo?.endExclusive ?? offset + encodedBytes;
  return {
    contentType: response.headers.get("content-type"),
    nextOffset,
    text,
    totalBytes,
    truncated: totalBytes !== null && nextOffset < totalBytes,
  };
}

async function fetchPrivateTextResponse(
  request: TextRequest,
  page: TextPage | null,
): Promise<Response> {
  const response = await requestPrivateText(request, page);
  if (response.ok) {
    return response;
  }
  const { source } = request;
  if (response.status === 404 && source.kind === "path") {
    throw new Error("File was deleted");
  }
  if (
    response.status === UNSUPPORTED_MEDIA_STATUS &&
    source.kind !== "direct" &&
    source.kind !== "remote"
  ) {
    throw new UnsupportedPrivateTextFormatError();
  }
  throw new Error(`Private content unavailable (${String(response.status)})`);
}

async function requestPrivateText(request: TextRequest, page: TextPage | null): Promise<Response> {
  const { accept, getAccess, signal } = request;
  const range =
    page === null ? null : `bytes=${String(page.offset)}-${String(page.offset + page.limit - 1)}`;
  const source =
    request.source.kind === "remote"
      ? await materializeRemoteAsset(request.source.url, requireTransferAccess(getAccess))
      : request.source;
  if (source.kind === "direct") {
    return urlTransport.fetch(source.uri, {
      headers: mergeHeaders(source.headers, textRequestHeaders(accept, range)),
      ...(signal === undefined ? {} : { signal }),
    });
  }
  return fetchAuthenticatedTransfer(requireTransferAccess(getAccess), (access) => ({
    init: {
      headers: textRequestHeaders(accept, source.kind === "media" ? range : null),
      ...(signal === undefined ? {} : { signal }),
    },
    uri:
      source.kind === "media"
        ? privateAssetUrl(source, access)
        : privateAssetTextUrl({
            access,
            limit: page?.limit ?? MAX_PRIVATE_ASSET_TEXT_PAGE_BYTES,
            offset: page?.offset ?? 0,
            source,
          }),
  }));
}

function companionTextResult(
  headers: Headers,
  text: string,
  requestedOffset: number,
): PrivateAssetTextResult {
  const start = requiredIntegerHeader(headers, "x-content-offset");
  const totalBytes = requiredIntegerHeader(headers, "x-content-total-bytes");
  const complete = requiredBooleanHeader(headers, "x-content-complete");
  const advertisedNext = optionalIntegerHeader(headers, "x-content-next-offset");
  const nextOffset = advertisedNext ?? (complete ? totalBytes : null);
  if (
    nextOffset === null ||
    !validCompanionTextMetadata({
      complete,
      nextOffset,
      requestedOffset,
      start,
      text,
      totalBytes,
    })
  ) {
    throw new Error("Private text response metadata is invalid");
  }
  return {
    contentType: headers.get("content-type"),
    nextOffset,
    text,
    totalBytes,
    truncated: !complete,
  };
}

function validCompanionTextMetadata({
  complete,
  nextOffset,
  requestedOffset,
  start,
  text,
  totalBytes,
}: {
  complete: boolean;
  nextOffset: number;
  requestedOffset: number;
  start: number;
  text: string;
  totalBytes: number;
}): boolean {
  const maxUtf8BoundaryShift = "💥".length + 1;
  return [
    start >= requestedOffset,
    start <= requestedOffset + maxUtf8BoundaryShift,
    nextOffset >= start,
    nextOffset <= totalBytes,
    utf8Length(text) === nextOffset - start,
    complete === nextOffset >= totalBytes,
  ].every(Boolean);
}

/** Resolve a private source for native streaming adapters such as Expo's
 * download task. The adapter still receives only an ephemeral request and
 * retries through this function after an authorization failure. */
export async function resolvePrivateAssetRequest(
  source: Exclude<PrivateAssetSource, { kind: "direct" }>,
  getAccess: GetTransferAccess,
  {
    forceRefresh = false,
    imageVariant = "original",
  }: { forceRefresh?: boolean; imageVariant?: PrivateAssetImageVariant } = {},
): Promise<{
  cacheIdentity: string;
  cacheScope: string;
  headers: Record<string, string>;
  transport: CompanionTransport;
  uri: string;
}> {
  const resolved =
    source.kind === "remote" ? await materializeRemoteAsset(source.url, getAccess) : source;
  const access = await getAccess(forceRefresh);
  return {
    cacheIdentity:
      imageVariant === "original"
        ? resolvedPrivateAssetCacheKey(resolved)
        : `${resolvedPrivateAssetCacheKey(resolved)}:image:${imageVariant}`,
    cacheScope: access.cacheScope ?? access.baseUrl,
    headers: { authorization: access.authorization },
    transport: access.transport,
    uri:
      imageVariant === "original"
        ? privateAssetUrl(resolved, access)
        : privateAssetImageUrl(resolved, access, imageVariant),
  };
}

export function privateAssetCacheKey(source: PrivateAssetSource): string {
  if (source.kind === "direct") {
    return `direct:${source.uri}`;
  }
  if (source.kind === "path") {
    return `path:${source.path}`;
  }
  if (source.kind === "content") {
    return `content:${source.id}`;
  }
  if (source.kind === "scoped") {
    return `scoped:${source.rootId}:${source.path}:${source.cacheRevision ?? "0"}`;
  }
  return `remote:${source.url}`;
}

function scopedTransferUrl(
  access: TransferAccess,
  endpoint: "/v1/files/upload" | "/v1/files/download",
  rootId: string,
  path: string,
): string {
  validateScopedPath(rootId, path);
  const url = companionUrl(access, endpoint);
  url.searchParams.set("rootId", rootId);
  url.searchParams.set("path", path);
  return url.toString();
}

function privateAssetUrl(source: ResolvedPrivateAssetSource, access: TransferAccess): string {
  if (source.kind === "path") {
    if (!source.path.startsWith("/") || source.path.includes("\0")) {
      throw new Error("Private file path must be absolute");
    }
    const url = companionUrl(access, "/v1/files/preview");
    url.search = new URLSearchParams({ path: source.path }).toString();
    return url.toString();
  }
  if (source.kind === "content") {
    validateContentDigest(source.id);
    return companionUrl(access, `/v1/content/${source.id}`).toString();
  }
  if (source.kind === "media") {
    return companionUrl(access, `/v1/media/${source.id}`).toString();
  }
  const url = new URL(scopedTransferUrl(access, "/v1/files/download", source.rootId, source.path));
  if (source.cacheRevision !== undefined) {
    url.searchParams.set("v", source.cacheRevision);
  }
  return url.toString();
}

function privateAssetImageUrl(
  source: ResolvedPrivateAssetSource,
  access: TransferAccess,
  variant: Exclude<PrivateAssetImageVariant, "original">,
): string {
  let url: URL;
  if (source.kind === "path") {
    if (!source.path.startsWith("/") || source.path.includes("\0")) {
      throw new Error("Private file path must be absolute");
    }
    url = companionUrl(access, "/v1/image-previews/host-file");
    url.searchParams.set("path", source.path);
  } else if (source.kind === "content") {
    validateContentDigest(source.id);
    url = companionUrl(access, `/v1/image-previews/content/${source.id}`);
  } else if (source.kind === "media") {
    url = companionUrl(access, `/v1/image-previews/media/${source.id}`);
  } else {
    validateScopedPath(source.rootId, source.path);
    url = companionUrl(access, "/v1/image-previews/file");
    url.searchParams.set("rootId", source.rootId);
    url.searchParams.set("path", source.path);
  }
  url.searchParams.set("variant", variant);
  return url.toString();
}

function privateAssetTextUrl({
  access,
  limit,
  offset,
  source,
}: {
  access: TransferAccess;
  limit: number;
  offset: number;
  source: Exclude<PrivateAssetSource, { kind: "direct" | "remote" }>;
}): string {
  let url: URL;
  if (source.kind === "path") {
    if (!source.path.startsWith("/") || source.path.includes("\0")) {
      throw new Error("Private file path must be absolute");
    }
    url = companionUrl(access, "/v1/files/preview-text");
    url.searchParams.set("path", source.path);
  } else if (source.kind === "content") {
    if (!/^[a-f0-9]{64}$/u.test(source.id)) {
      throw new Error("Private asset reference is invalid");
    }
    url = companionUrl(access, `/v1/content/${source.id}/text`);
  } else {
    validateScopedPath(source.rootId, source.path);
    url = companionUrl(access, "/v1/files/text");
    url.searchParams.set("rootId", source.rootId);
    url.searchParams.set("path", source.path);
  }
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("limit", String(limit));
  return url.toString();
}

async function materializeRemoteAsset(
  url: string,
  getAccess: GetTransferAccess,
): Promise<MediaAssetSource> {
  const response = await fetchAuthenticatedTransfer(getAccess, (access) => ({
    init: {
      body: JSON.stringify({ url }),
      headers: { "content-type": "application/json" },
      method: "POST",
    },
    uri: companionUrl(access, "/v1/media/materialize").toString(),
  }));
  if (!response.ok) {
    throw new Error(`Private asset materialization failed (${String(response.status)})`);
  }
  const body = unknownRecord(await response.json());
  if (body === null || !isMediaId(body["id"])) {
    throw new Error("Private asset response is invalid");
  }
  return { id: body["id"], kind: "media" };
}

function resolvedPrivateAssetCacheKey(source: ResolvedPrivateAssetSource): string {
  if (source.kind === "media") {
    return `media:${source.id}`;
  }
  return privateAssetCacheKey(source);
}

// Companion encodes 24 random bytes as an unpadded base64url media handle.
function isMediaId(value: unknown): value is MediaId {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32}$/u.test(value);
}

function validateContentDigest(id: string): void {
  if (!/^[a-f0-9]{64}$/u.test(id)) {
    throw new Error("Private asset reference is invalid");
  }
}

function companionUrl(access: TransferAccess, path: string): URL {
  return new URL(companionHttpUrl(access.baseUrl, path));
}

function validateScopedPath(rootId: string, path: string): void {
  if (!/^[a-zA-Z0-9_-]{1,64}$/u.test(rootId)) {
    throw new Error("Invalid file root id");
  }
  if (path.length === 0 || path.includes("\0")) {
    throw new Error("Remote path is invalid");
  }
}

function isAuthorizationStatus(status: number): boolean {
  return status === 401 || status === 403;
}

function mergeHeaders(base: HeadersInit | undefined, override: HeadersInit | undefined): Headers {
  const headers = new Headers(base);
  new Headers(override).forEach((value, key) => {
    headers.set(key, value);
  });
  return headers;
}

function requireTransferAccess(value: GetTransferAccess | null): GetTransferAccess {
  if (value === null) {
    throw new Error("Private asset access is unavailable");
  }
  return value;
}

function textRequestHeaders(accept: string | undefined, range: string | null): Headers {
  const headers = new Headers();
  if (accept !== undefined) {
    headers.set("accept", accept);
  }
  if (range !== null) {
    headers.set("range", range);
  }
  return headers;
}

function requiredIntegerHeader(headers: Headers, name: string): number {
  const value = optionalIntegerHeader(headers, name);
  if (value === null) {
    throw new Error("Private text response metadata is invalid");
  }
  return value;
}

function optionalIntegerHeader(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null || !/^\d+$/u.test(raw)) {
    return null;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function requiredBooleanHeader(headers: Headers, name: string): boolean {
  const value = headers.get(name);
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  throw new Error("Private text response metadata is invalid");
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function parseContentLength(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseContentRange(
  value: string | null,
): { endExclusive: number; total: number | null } | null {
  if (value === null) {
    return null;
  }
  const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/u.exec(value);
  if (match === null) {
    return null;
  }
  const end = Number(match[2]);
  const total = match[3] === "*" ? null : Number(match[3]);
  if (
    !Number.isSafeInteger(end) ||
    end < 0 ||
    (total !== null && (!Number.isSafeInteger(total) || total < 0))
  ) {
    return null;
  }
  return { endExclusive: end + 1, total };
}

/** Existing profile, platform transport and HTTP authorization owners used by private consumers. */
export type PrivateTransferAuthority = {
  connectionTransport: (connection: StoredConnection) => CompanionConnectionTransport;
  currentConnections: () => StoredConnection[];
  scopedHttpAuthorization: (connection: StoredConnection, forceRefresh: boolean) => Promise<string>;
};

/** Returns qualified access without retaining credentials in the feature. */
export function createPrivateTransferAccess({
  connectionTransport,
  currentConnections,
  scopedHttpAuthorization,
}: PrivateTransferAuthority) {
  const transferAccess = async (
    connectionId: string,
    forceRefresh = false,
  ): Promise<TransferAccess> => {
    const connection = currentConnections().find((candidate) => candidate.id === connectionId);
    if (connection === undefined) {
      throw new Error("Connection not found");
    }
    const { baseUrl, transport } = connectionTransport(connection);
    return {
      authorization: await scopedHttpAuthorization(connection, forceRefresh),
      baseUrl,
      cacheScope: connection.id,
      transport,
    };
  };
  return transferAccess;
}
