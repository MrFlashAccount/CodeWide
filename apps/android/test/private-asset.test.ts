import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  fetchPrivateAsset,
  fetchScopedUpload,
  readCompletePrivateAssetText,
  readPrivateAssetText,
  resolvePrivateAssetRequest,
  UnsupportedPrivateTextFormatError,
} from "../src/data/private-transfer";
import { recoverPrivateAsset } from "../src/rendering/private-asset-recovery";
import { urlTransport } from "../src/native/urlTransport";

describe("private asset transport", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("requests a direct document without splitting its UTF-8 bytes into HTTP ranges", async () => {
    const source = { kind: "direct" as const, uri: "https://example.test/report.html" };
    const options = { accept: "text/html", signal: new AbortController().signal };
    const html = "<main>Готово 📄</main>";
    const fetch = vi.spyOn(urlTransport, "fetch").mockResolvedValueOnce(new Response(html));

    await expect(readCompletePrivateAssetText(source, null, options)).resolves.toBe(html);
    const [, init] = fetch.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).has("range")).toBe(false);
    expect(init?.signal).toBe(options.signal);
  });

  it("uses the compressed text path without attachment-cache HEAD and refreshes once", async () => {
    const getAccess = vi.fn(async (forceRefresh = false) => ({
      authorization: forceRefresh ? "Bearer fresh" : "Bearer stale",
      baseUrl: "https://companion.example",
      transport: urlTransport,
    }));
    const requests: Array<{ authorization: string | null; range: string | null; url: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        requests.push({
          url: String(input),
          authorization: headers.get("authorization"),
          range: headers.get("range"),
        });
        if (headers.get("authorization") === "Bearer stale") {
          return new Response("expired", { status: 401 });
        }
        return new Response("hello", {
          headers: {
            "content-type": "text/plain",
            "x-content-complete": "false",
            "x-content-next-offset": "15",
            "x-content-offset": "10",
            "x-content-total-bytes": "40",
          },
          status: 200,
        });
      }),
    );

    const loaded = await readPrivateAssetText(
      { kind: "path", path: "/tmp/example.txt" },
      getAccess,
      { accept: "text/plain", limit: 5, offset: 10 },
    );

    expect(getAccess.mock.calls).toEqual([[false], [true]]);
    expect(requests).toEqual([
      {
        authorization: "Bearer stale",
        range: null,
        url: "https://companion.example/v1/files/preview-text?path=%2Ftmp%2Fexample.txt&offset=10&limit=5",
      },
      {
        authorization: "Bearer fresh",
        range: null,
        url: "https://companion.example/v1/files/preview-text?path=%2Ftmp%2Fexample.txt&offset=10&limit=5",
      },
    ]);
    expect(loaded).toEqual({
      contentType: "text/plain",
      nextOffset: 15,
      text: "hello",
      totalBytes: 40,
      truncated: true,
    });
  });

  it("preserves the Android loopback capability on private file requests", async () => {
    const request = vi.fn(async () => new Response("file", { status: 200 }));
    vi.stubGlobal("fetch", request);
    const capability = "a".repeat(43);

    await fetchPrivateAsset({ kind: "path", path: "/tmp/example.txt" }, async () => ({
      authorization: "Bearer token",
      baseUrl: `http://127.0.0.1:41234/${capability}`,
      transport: urlTransport,
    }));

    expect(String(request.mock.calls[0]?.[0])).toBe(
      `http://127.0.0.1:41234/${capability}/v1/files/preview?path=%2Ftmp%2Fexample.txt`,
    );
  });

  it("reads projected tool content through the same transport", async () => {
    const request = vi.fn(
      async () =>
        new Response("tool output", {
          headers: {
            "content-type": "text/plain",
            "x-content-complete": "true",
            "x-content-offset": "0",
            "x-content-total-bytes": "11",
          },
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", request);
    const id = "a".repeat(64);
    const loaded = await readPrivateAssetText({ id, kind: "content" }, async () => ({
      authorization: "Bearer token",
      baseUrl: "https://companion.example",
      transport: urlTransport,
    }));
    expect(loaded.text).toBe("tool output");
    expect(loaded.truncated).toBe(false);
    expect(request).toHaveBeenCalledOnce();
    expect(String(request.mock.calls[0]?.[0])).toBe(
      `https://companion.example/v1/content/${id}/text?offset=0&limit=2097152`,
    );
  });

  it("uses the scoped text route and caps transport pages at the server limit", async () => {
    const request = vi.fn(
      async () =>
        new Response("file", {
          headers: {
            "content-type": "text/plain",
            "x-content-complete": "false",
            "x-content-next-offset": "4",
            "x-content-offset": "0",
            "x-content-total-bytes": "8",
          },
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", request);

    const loaded = await readPrivateAssetText(
      { kind: "scoped", path: "docs/readme.md", rootId: "workspace" },
      async () => ({
        authorization: "Bearer token",
        baseUrl: "https://companion.example",
        transport: urlTransport,
      }),
      { limit: Number.MAX_SAFE_INTEGER },
    );

    expect(loaded.truncated).toBe(true);
    expect(String(request.mock.calls[0]?.[0])).toBe(
      "https://companion.example/v1/files/text?rootId=workspace&path=docs%2Freadme.md&offset=0&limit=2097152",
    );
  });

  it("exposes a typed unsupported-text result for companion 415 responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"error":"valid_utf8_required"}', { status: 415 })),
    );
    await expect(
      readPrivateAssetText({ kind: "path", path: "/repo/binary.txt" }, async () => ({
        authorization: "Bearer token",
        baseUrl: "https://companion.example",
        transport: urlTransport,
      })),
    ).rejects.toBeInstanceOf(UnsupportedPrivateTextFormatError);
  });

  it("keeps direct text reads single-request and byte-ranged", async () => {
    const request = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) =>
        new Response("svg", {
          headers: {
            "content-range": "bytes 4-6/10",
            "content-type": "image/svg+xml",
          },
          status: 206,
        }),
    );
    vi.stubGlobal("fetch", request);

    const loaded = await readPrivateAssetText(
      { kind: "direct", uri: "https://assets.example/icon.svg" },
      null,
      { limit: 3, offset: 4 },
    );

    expect(loaded.nextOffset).toBe(7);
    expect(request).toHaveBeenCalledOnce();
    expect(new Headers(request.mock.calls[0]?.[1]?.headers).get("range")).toBe("bytes=4-6");
  });

  it("uses distinct transformed-image routes and cache identities", async () => {
    const getAccess = async () => ({
      authorization: "Bearer token",
      baseUrl: "https://companion.example",
      cacheScope: "saved-server",
      transport: urlTransport,
    });
    const scoped = { kind: "scoped" as const, path: "images/shot.png", rootId: "workspace" };
    const preview = await resolvePrivateAssetRequest(scoped, getAccess, {
      imageVariant: "preview",
    });
    const detail = await resolvePrivateAssetRequest(scoped, getAccess, { imageVariant: "detail" });
    const host = await resolvePrivateAssetRequest(
      { kind: "path", path: "/tmp/shot.png" },
      getAccess,
      { imageVariant: "preview" },
    );
    const contentId = "c".repeat(64);
    const content = await resolvePrivateAssetRequest(
      { id: contentId, kind: "content" },
      getAccess,
      { imageVariant: "detail" },
    );

    expect(preview.cacheIdentity).toBe("scoped:workspace:images/shot.png:0:image:preview");
    expect(detail.cacheIdentity).toBe("scoped:workspace:images/shot.png:0:image:detail");
    expect(preview.uri).toBe(
      "https://companion.example/v1/image-previews/file?rootId=workspace&path=images%2Fshot.png&variant=preview",
    );
    expect(detail.uri).toBe(
      "https://companion.example/v1/image-previews/file?rootId=workspace&path=images%2Fshot.png&variant=detail",
    );
    expect(host.uri).toBe(
      "https://companion.example/v1/image-previews/host-file?path=%2Ftmp%2Fshot.png&variant=preview",
    );
    expect(content.uri).toBe(
      `https://companion.example/v1/image-previews/content/${contentId}?variant=detail`,
    );
  });

  it.each(["preview", "detail", "original"] as const)(
    "reads %s using the opaque Companion media handle",
    async (variant) => {
      const mediaId = "aZ0_9-Cb".repeat(4);
      const request = vi.fn(async () => Response.json({ id: mediaId }));
      vi.stubGlobal("fetch", request);
      const resolved = await resolvePrivateAssetRequest(
        { kind: "remote", url: "https://images.example/shot.png" },
        async () => ({
          authorization: "Bearer token",
          baseUrl: "https://companion.example",
          transport: urlTransport,
        }),
        { imageVariant: variant },
      );

      expect(request).toHaveBeenCalledOnce();
      expect(String(request.mock.calls[0]?.[0])).toBe(
        "https://companion.example/v1/media/materialize",
      );
      const original = variant === "original";
      expect(resolved.cacheIdentity).toBe(
        original ? `media:${mediaId}` : `media:${mediaId}:image:${variant}`,
      );
      expect(resolved.uri).toBe(
        original
          ? `https://companion.example/v1/media/${mediaId}`
          : `https://companion.example/v1/image-previews/media/${mediaId}?variant=${variant}`,
      );
    },
  );

  it.each(["d".repeat(64), `${"a".repeat(31)}/`])(
    "rejects invalid handles from materialization",
    async (id) => {
      vi.stubGlobal("fetch", async () => Response.json({ id }));
      await expect(
        resolvePrivateAssetRequest(
          { kind: "remote", url: "https://images.example/shot.png" },
          async () => ({
            authorization: "Bearer token",
            baseUrl: "https://companion.example",
            transport: urlTransport,
          }),
        ),
      ).rejects.toThrow("Private asset response is invalid");
    },
  );

  it("downloads scoped files through the same authenticated reader", async () => {
    const request = vi.fn(async () => new Response("file", { status: 200 }));
    vi.stubGlobal("fetch", request);

    await fetchPrivateAsset(
      { kind: "scoped", path: "docs/readme.md", rootId: "workspace" },
      async () => ({
        authorization: "Bearer token",
        baseUrl: "https://companion.example",
        transport: urlTransport,
      }),
      { headers: { range: "bytes=0-3" } },
    );

    expect(request).toHaveBeenCalledOnce();
    expect(String(request.mock.calls[0]?.[0])).toBe(
      "https://companion.example/v1/files/download?rootId=workspace&path=docs%2Freadme.md",
    );
    expect(new Headers(request.mock.calls[0]?.[1]?.headers).get("authorization")).toBe(
      "Bearer token",
    );
    expect(new Headers(request.mock.calls[0]?.[1]?.headers).get("range")).toBe("bytes=0-3");
  });

  it("cache-busts an overwritten scoped draft image", async () => {
    const request = vi.fn(async () => new Response("file", { status: 200 }));
    vi.stubGlobal("fetch", request);

    await fetchPrivateAsset(
      { cacheRevision: "42", kind: "scoped", path: "drawing.png", rootId: "attachments" },
      async () => ({
        authorization: "Bearer token",
        baseUrl: "https://companion.example",
        transport: urlTransport,
      }),
    );

    expect(String(request.mock.calls[0]?.[0])).toBe(
      "https://companion.example/v1/files/download?rootId=attachments&path=drawing.png&v=42",
    );
  });

  it("refreshes authorization for resumable upload requests", async () => {
    const getAccess = vi.fn(async (forceRefresh = false) => ({
      authorization: forceRefresh ? "Bearer fresh" : "Bearer stale",
      baseUrl: "https://companion.example",
      transport: urlTransport,
    }));
    const request = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) =>
        new Response(null, {
          status: new Headers(init?.headers).get("authorization") === "Bearer stale" ? 401 : 204,
        }),
    );
    vi.stubGlobal("fetch", request);

    const response = await fetchScopedUpload("workspace", "image.png", getAccess, {
      method: "HEAD",
    });

    expect(response.status).toBe(204);
    expect(getAccess.mock.calls).toEqual([[false], [true]]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(String(request.mock.calls[1]?.[0])).toBe(
      "https://companion.example/v1/files/upload?rootId=workspace&path=image.png",
    );
  });

  it("passes absolute and parent-relative upload destinations to the host", async () => {
    const request = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", request);
    const getAccess = async () => ({
      authorization: "Bearer token",
      baseUrl: "https://companion.example",
      transport: urlTransport,
    });

    await fetchScopedUpload("workspace", "/tmp/image.png", getAccess, { method: "HEAD" });
    await fetchScopedUpload("workspace", "../image.png", getAccess, { method: "HEAD" });

    expect(request).toHaveBeenCalledTimes(2);
    expect(String(request.mock.calls[0]?.[0])).toBe(
      "https://companion.example/v1/files/upload?rootId=workspace&path=%2Ftmp%2Fimage.png",
    );
    expect(String(request.mock.calls[1]?.[0])).toBe(
      "https://companion.example/v1/files/upload?rootId=workspace&path=..%2Fimage.png",
    );
  });
});

describe("private asset recovery", () => {
  it("restores missing content once before retrying", async () => {
    const materialize = vi
      .fn()
      .mockRejectedValueOnce(new Error("Private attachment unavailable (404)"))
      .mockResolvedValueOnce({ headers: {}, uri: "file:///cache/image.bin" });
    const recover = vi.fn(async () => undefined);
    await expect(recoverPrivateAsset(materialize, recover)).resolves.toEqual({
      headers: {},
      uri: "file:///cache/image.bin",
    });
    expect(recover).toHaveBeenCalledOnce();
    expect(materialize).toHaveBeenCalledTimes(2);
  });

  it("does not hide an unrelated failure behind hydration", async () => {
    const materialize = vi.fn(async () => {
      throw new Error("Image decoder failed");
    });
    const recover = vi.fn(async () => undefined);
    await expect(recoverPrivateAsset(materialize, recover)).rejects.toThrow("Image decoder failed");
    expect(recover).not.toHaveBeenCalled();
  });

  it("refreshes authorization without changing the attachment identity", async () => {
    const materialize = vi.fn(async (refresh: boolean) => {
      if (!refresh) {
        throw new Error("Private attachment unavailable (401)");
      }
      return { headers: {}, uri: "file:///cache/image.bin" };
    });
    await expect(recoverPrivateAsset(materialize, null)).resolves.toEqual({
      headers: {},
      uri: "file:///cache/image.bin",
    });
    expect(materialize.mock.calls).toEqual([[false], [true]]);
  });
});
