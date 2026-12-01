import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { describe, expect, it } from "vitest";
import type { CommandOutputReference } from "@codewide/sync-client";

import { commandOutputRevision, readCommandOutput } from "../src/rendering/command-output-resource";
import { urlTransport } from "../src/native/urlTransport";

function reference(text: string): CommandOutputReference {
  return {
    id: createHash("sha256").update(text).digest("hex"),
    byteLength: Buffer.byteLength(text),
    contentType: "text/plain; charset=utf-8",
    encoding: "utf8",
  };
}

describe("lazy command output", () => {
  it("reads only the requested range, caches immutable bytes, and preserves repeated output", async () => {
    const first = reference("first\n");
    const second = reference("second\n");
    const bodies = new Map([
      [first.id, "first\n"],
      [second.id, "second\n"],
    ]);
    const requests: string[] = [];
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const pathParts = url.pathname.split("/");
      const id = pathParts.at(-2) ?? "";
      const body = bodies.get(id);
      if (body === undefined) {
        response.writeHead(404).end();
        return;
      }
      requests.push(id);
      const start = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? body.length);
      const end = Math.min(body.length, start + limit);
      response.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        "x-content-complete": String(end === body.length),
        "x-content-next-offset": String(end),
        "x-content-offset": String(start),
        "x-content-total-bytes": String(body.length),
      });
      response.end(body.slice(start, end));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Test listener has no TCP address");
    }
    const getTransferAccess = async () => ({
      authorization: "test",
      baseUrl: `http://127.0.0.1:${address.port}`,
      transport: urlTransport,
    });
    const request = {
      scope: crypto.randomUUID(),
      references: [first],
      byteLimit: 64 * 1024,
      getTransferAccess,
    };
    // React Native installs abort-controller 3: it supports cancellation but
    // does not implement the newer throwIfAborted convenience method.
    const signal = new AbortController().signal;
    Object.defineProperty(signal, "throwIfAborted", { value: undefined });
    try {
      expect(requests).toEqual([]);
      expect(await readCommandOutput(request, signal)).toEqual({ hasMore: false, text: "first\n" });
      const live = { ...request, references: [first, second, second] };
      expect(await readCommandOutput(live, new AbortController().signal)).toEqual({
        hasMore: false,
        text: "first\nsecond\nsecond\n",
      });
      expect(requests).toEqual([first.id, second.id]);
      expect(await readCommandOutput(live, new AbortController().signal)).toEqual({
        hasMore: false,
        text: "first\nsecond\nsecond\n",
      });
      expect(requests).toEqual([first.id, second.id]);
      expect(
        await readCommandOutput({ ...live, byteLimit: 3 }, new AbortController().signal),
      ).toEqual({ hasMore: true, text: "fir" });
      const cancelledDuringRead = new AbortController();
      Object.defineProperty(cancelledDuringRead.signal, "throwIfAborted", { value: undefined });
      await expect(
        readCommandOutput(
          {
            ...request,
            getTransferAccess: async () => {
              cancelledDuringRead.abort();
              return getTransferAccess();
            },
            scope: crypto.randomUUID(),
          },
          cancelledDuringRead.signal,
        ),
      ).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => {
          error === undefined ? resolve() : reject(error);
        }),
      );
    }
  });

  it("rejects cancellation without requiring throwIfAborted or starting a transfer", async () => {
    const controller = new AbortController();
    Object.defineProperty(controller.signal, "throwIfAborted", { value: undefined });
    controller.abort();
    let transfers = 0;
    await expect(
      readCommandOutput(
        {
          byteLimit: 1024,
          getTransferAccess: async () => {
            transfers += 1;
            return {
              authorization: "test",
              baseUrl: "http://unused.invalid",
              transport: urlTransport,
            };
          },
          references: [reference("cancelled")],
          scope: "cancelled-output",
        },
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(transfers).toBe(0);
  });

  it("does not reload the visible prefix for output beyond its boundary", () => {
    const first = reference("12345");
    const second = reference("6789");
    expect(commandOutputRevision([first], 3)).toBe(commandOutputRevision([first, second], 3));
    expect(commandOutputRevision([first], 5)).not.toBe(commandOutputRevision([first, second], 5));
    expect(commandOutputRevision([first], 10)).not.toBe(commandOutputRevision([first, second], 10));
  });
});
