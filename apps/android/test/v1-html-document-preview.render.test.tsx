import { render } from "@testing-library/react-native";

import { attachmentPresentationTarget } from "../src/features/attachments/threadAttachmentRouteActions";
import { documentPreviewSurface, interactiveHtmlDocument } from "../src/rendering/document-preview";
import { HtmlDocumentPreview, loadDocumentPreview } from "../src/rendering/DocumentPreviewHost";
import { latestWebViewProps, webViewPostedMessages } from "./mocks/ReactNativeWebView";
import { urlTransport } from "../src/native/urlTransport";

const getTransferAccess = () =>
  Promise.resolve({
    authorization: "Bearer test",
    baseUrl: "https://example.test",
    transport: urlTransport,
  });

it("keeps interactive HTML scrolling inside its WebView gesture boundary", () => {
  render(<HtmlDocumentPreview source="<iframe srcdoc='<main>Visualization</main>'></iframe>" />);

  expect(latestWebViewProps?.nestedScrollEnabled).toBe(true);
});

function documentRequest(fetch: typeof urlTransport.fetch) {
  return {
    getTransferAccess: async () => ({
      ...(await getTransferAccess()),
      transport: { ...urlTransport, fetch },
    }),
    kind: "html" as const,
    name: "report.html",
    path: "/report.html",
  };
}

function textPage(text: string, offset: number, total: number): Response {
  const end = offset + new TextEncoder().encode(text).length;
  return new Response(text, {
    headers: {
      etag: "v1",
      "x-content-complete": String(end === total),
      "x-content-offset": String(offset),
      "x-content-total-bytes": String(total),
      ...(end < total ? { "x-content-next-offset": String(end) } : {}),
    },
  });
}

it("reads HTML through the last script while keeping ordinary text previews bounded", async () => {
  const pageBytes = 2_097_152;
  const prefix = "<html><body>";
  const first = prefix + "a".repeat(pageBytes - prefix.length - 1) + "📄";
  const last = "<script>document.title = 'Готово'</script></body></html>";
  const total = new TextEncoder().encode(first + last).length;
  const next = new TextEncoder().encode(first).length;
  const fetchPage = jest
    .fn<Promise<Response>, [string]>()
    .mockResolvedValueOnce(textPage(first, 0, total))
    .mockResolvedValueOnce(textPage(last, next, total))
    .mockResolvedValueOnce(textPage(first, 0, total));
  const request = documentRequest(fetchPage);
  const { signal } = new AbortController();
  const html = await loadDocumentPreview(request, signal);
  expect(html.truncated).toBe(false);
  const [lastUrl] = fetchPage.mock.calls.at(-1) ?? [];
  expect(new URL(lastUrl ?? "").searchParams.get("offset")).toBe(String(next));
  expect(html.source).toBe(first + last);
  render(<HtmlDocumentPreview source={html.source} />);
  latestWebViewProps?.onLoad?.();
  latestWebViewProps?.onLoad?.();
  expect(webViewPostedMessages.at(-1)).toBe("");
  expect(webViewPostedMessages.join("")).toBe(interactiveHtmlDocument(html.source));

  const text = await loadDocumentPreview({ ...request, kind: "text" }, signal);
  expect(text.truncated).toBe(true);
  expect(text.source).toBe(first);
});

it("rejects a stalled page or a changed revision instead of opening incomplete HTML", async () => {
  const { signal } = new AbortController();
  const total = 2;
  const changed = textPage("b", 1, total);
  changed.headers.set("etag", "v2");
  for (const second of [textPage("", 1, total), changed, textPage("bc", 1, "abc".length)]) {
    const fetchPage = jest
      .fn<Promise<Response>, [string]>()
      .mockResolvedValueOnce(textPage("a", 0, total))
      .mockResolvedValueOnce(second);
    await expect(loadDocumentPreview(documentRequest(fetchPage), signal)).rejects.toThrow(
      /Incomplete document|Document changed/u,
    );
  }
});

it("stops reading HTML when the preview is closed", async () => {
  const controller = new AbortController();
  const total = 2;
  const fetchPage = jest.fn<Promise<Response>, [string]>().mockImplementation(async () => {
    const first = textPage("a", 0, total);
    await Promise.resolve();
    controller.abort();
    return first;
  });
  await expect(
    loadDocumentPreview(documentRequest(fetchPage), controller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(fetchPage).toHaveBeenCalledTimes(1);
});

it("opens every text-backed attachment on a page rather than in a sheet", () => {
  expect(documentPreviewSurface("html")).toBe("fullscreen");
  expect(documentPreviewSurface("markdown")).toBe("fullscreen");
  expect(documentPreviewSurface("text")).toBe("fullscreen");
});

it("dispatches attachment URLs and typed files to their dedicated presentations", () => {
  const shared = {
    itemId: "item-1",
    key: "attachment-1",
    kind: "file" as const,
    origin: "agent" as const,
    turnId: "turn-1",
  };

  expect(
    attachmentPresentationTarget(
      { ...shared, name: "Project dashboard", path: null, url: "https://example.test/dashboard" },
      "/workspace",
      getTransferAccess,
    ),
  ).toEqual({
    kind: "browser",
    title: "Project dashboard",
    url: "https://example.test/dashboard",
  });
  expect(
    attachmentPresentationTarget(
      { ...shared, name: "visualization.html", path: null, url: "https://example.test/view" },
      "/workspace",
      getTransferAccess,
    ),
  ).toMatchObject({ kind: "document", request: { kind: "html" } });
  expect(
    attachmentPresentationTarget(
      { ...shared, name: "README.md", path: "docs/README.md", url: null },
      "/workspace",
      getTransferAccess,
    ),
  ).toMatchObject({
    kind: "document",
    request: { kind: "markdown", path: "/workspace/docs/README.md" },
  });
  expect(
    attachmentPresentationTarget(
      {
        ...shared,
        name: "Composer.tsx:41",
        path: "src/Composer.tsx:41:7",
        url: null,
      },
      "/workspace",
      getTransferAccess,
    ),
  ).toMatchObject({
    kind: "codeDocument",
    request: { column: 7, kind: "text", line: 41, path: "/workspace/src/Composer.tsx" },
  });
  expect(
    attachmentPresentationTarget(
      { ...shared, name: "package.json", path: "package.json:12", url: null },
      "/workspace",
      getTransferAccess,
    ),
  ).toMatchObject({
    kind: "codeDocument",
    request: { kind: "text", line: 12, path: "/workspace/package.json" },
  });
  expect(
    attachmentPresentationTarget(
      {
        ...shared,
        kind: "image",
        name: "screenshot",
        path: "artifacts/screenshot",
        url: null,
      },
      "/workspace",
      getTransferAccess,
    ),
  ).toMatchObject({ kind: "document", request: { kind: "image" } });
  expect(
    attachmentPresentationTarget(
      { ...shared, name: "demo.mp4", path: "artifacts/demo.mp4", url: null },
      "/workspace",
      getTransferAccess,
    ),
  ).toMatchObject({ kind: "document", request: { kind: "download" } });
  expect(
    attachmentPresentationTarget(
      { ...shared, name: "archive.zip", path: "artifacts/archive.zip", url: null },
      "/workspace",
      getTransferAccess,
    ),
  ).toMatchObject({ kind: "download", request: { kind: "download" } });
});
