import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { View } from "react-native";
import type { OpenMessageActionMenu } from "../src/ui/MessageActionMenu.types";
import { MessageActionRail } from "../src/features/conversation/turns/MessageActionRail";
import type { RenderBlock, RenderContentReference } from "@codewide/renderers";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { useState, type ReactNode } from "react";

import { ContentDocumentViewer } from "../src/features/conversation/content/ContentDocumentViewer";
import { LargeContentViewerContext } from "../src/features/conversation/content/contentViewerContext";
import { ProtocolBlock } from "../src/features/conversation/protocol/ProtocolBlock";
import { ActivityDetailSheet } from "../src/features/conversation/turns/ActivityDetailSheet";
import { ToolCardPlacementContext } from "../src/features/conversation/turns/turnContexts";
import type { TransferAccess } from "../src/data/private-transfer";
import type { LargeContentRouteRequest } from "../src/services/content/contentRouteSession";

// WHY: Node cannot mount the native bottom-sheet window. Keep the real Activity header and list.
jest.mock("@expo/ui/community/bottom-sheet", () => {
  const { ScrollView, View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    BottomSheet: ({ children }: { readonly children: ReactNode }) => <View>{children}</View>,
    BottomSheetScrollView: ScrollView,
    BottomSheetView: View,
  };
});

type ChunkRequest = {
  readonly limit: number | undefined;
  readonly offset: number | undefined;
  readonly signal?: AbortSignal;
};
type ChunkResult = {
  readonly nextOffset: number;
  readonly text: string;
  readonly totalBytes?: number;
};

const mockReadPrivateAssetText = jest.fn<Promise<ChunkResult>, [unknown, unknown, ChunkRequest]>();

// WHY: only the Companion read is replaced; the reader's chunk joining, paging and
// presentation run unchanged.
jest.mock("../src/data/private-transfer", () => ({
  ...jest.requireActual("../src/data/private-transfer"),
  readPrivateAssetText: async (source: unknown, access: unknown, options: ChunkRequest) =>
    mockReadPrivateAssetText(source, access, options),
}));

/** The viewer's connection; the replaced read never asks it for access. */
async function getTransferAccess(): Promise<TransferAccess> {
  throw new Error("The Companion read is replaced in this test");
}

function reference(byteLength: number): RenderContentReference {
  return {
    byteLength,
    contentType: "text/plain; charset=utf-8",
    encoding: "utf8",
    id: "c".repeat(64),
  };
}

/** A Claude `Read` call whose 20 KB result the Companion moved out of line. */
function readBlock(result: RenderContentReference): RenderBlock {
  return {
    body: null,
    collapsible: true,
    content: { fields: { "/contentItems/0/text": result }, whole: null },
    durationMs: null,
    key: "tool:read",
    kind: "dynamicToolCall",
    raw: {
      arguments: { file_path: "/repo/src/large.ts" },
      contentItems: [{ text: "line one\n…", type: "text" }],
      id: "read",
      tool: "Read",
    },
    status: "completed",
    title: "Read",
    tone: "success",
  };
}

/**
 * Activity rows as the sheet places them, opening the full-screen viewer in
 * their place. (The sheet itself is rendered separately: its native window
 * host does not take test presses.)
 */
function ActivityWithViewer({ blocks }: { readonly blocks: readonly RenderBlock[] }) {
  const [opened, setOpened] = useState<LargeContentRouteRequest | null>(null);
  if (opened?.kind === "document") {
    return (
      <ContentDocumentViewer
        onClose={() => {
          setOpened(null);
        }}
        request={opened}
      />
    );
  }
  return (
    <LargeContentViewerContext.Provider value={setOpened}>
      {blocks.map((block) => (
        <ToolCardPlacementContext.Provider
          key={block.key}
          value={{ description: block.title, kind: "sheet", openDetail: () => undefined }}
        >
          <ProtocolBlock block={block} getTransferAccess={getTransferAccess} />
        </ToolCardPlacementContext.Provider>
      ))}
    </LargeContentViewerContext.Provider>
  );
}

function deferred(): {
  readonly promise: Promise<ChunkResult>;
  readonly reject: (error: Error) => void;
  readonly resolve: (value: ChunkResult) => void;
} {
  let resolve: (value: ChunkResult) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<ChunkResult>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function requestedOffsets(): readonly (number | undefined)[] {
  return mockReadPrivateAssetText.mock.calls.map(([, , options]) => options.offset);
}

const SIZE_TEXT = /\b\d[\d,.]*\s?(?:B|KB|MB|bytes)\b/u;

beforeEach(() => {
  mockReadPrivateAssetText.mockReset();
});

it("lists a referenced result as one Activity row without a separate content button", () => {
  const view = render(
    <LargeContentViewerContext.Provider value={jest.fn()}>
      <ActivityDetailSheet
        blocks={[readBlock(reference(20_480))]}
        getTransferAccess={getTransferAccess}
        onClose={() => undefined}
        turnKey="turn-1"
        turnStatus="completed"
        visible
      />
    </LargeContentViewerContext.Provider>,
  );

  expect(view.getAllByTestId("activity-step-row")).toHaveLength(1);
  expect(view.getByLabelText("Open Read output")).toBeOnTheScreen();
  expect(view.queryByText(/Open full content/u)).toBeNull();
  expect(view.queryByText(SIZE_TEXT)).toBeNull();
});

it("opens a referenced result's first chunk when its Activity row is pressed", async () => {
  mockReadPrivateAssetText.mockResolvedValueOnce({ nextOffset: 9, text: "line one\n" });
  const view = render(<ActivityWithViewer blocks={[readBlock(reference(20_480))]} />);

  fireEvent.press(view.getByLabelText("Open Read output"));

  expect(await view.findByText("line one")).toBeOnTheScreen();
  expect(view.getByText("contentItems › 0 › text")).toBeOnTheScreen();
  expect(requestedOffsets()).toEqual([0]);
  expect(mockReadPrivateAssetText.mock.calls[0]?.[2].limit).toBe(64 * 1024);
  expect(view.queryByText(SIZE_TEXT)).toBeNull();
  expect(view.queryByRole("button", { name: /output page/u })).toBeNull();
});

it("appends the next chunk at the end of the list without a visible boundary", async () => {
  const second = deferred();
  mockReadPrivateAssetText
    .mockResolvedValueOnce({ nextOffset: 16, text: "line one\nline tw" })
    .mockReturnValueOnce(second.promise);
  const view = render(<ActivityWithViewer blocks={[readBlock(reference(31))]} />);
  fireEvent.press(view.getByLabelText("Open Read output"));
  expect(await view.findByText("line tw")).toBeOnTheScreen();

  fireEvent(view.getByTestId("content-document-list"), "endReached", { distanceFromEnd: 0 });

  // The continued line shimmers in place while its next chunk loads.
  expect(view.getByTestId("content-document-loading-row")).toHaveTextContent("line tw");
  await act(async () => {
    second.resolve({ nextOffset: 31, text: "o\nline three\n" });
    await second.promise;
  });

  expect(view.getByText("line two\nline three")).toBeOnTheScreen();
  expect(view.queryByText("line tw")).toBeNull();
  expect(view.queryByTestId("content-document-loading-row")).toBeNull();
  expect(requestedOffsets()).toEqual([0, 16]);
});

it("continues at the Companion's character-aligned offset so a multibyte character stays whole", async () => {
  // The first range ends inside "é"; the Companion stops before it and names
  // where the next chunk starts.
  mockReadPrivateAssetText
    .mockResolvedValueOnce({ nextOffset: 10, text: "naïve caf" })
    .mockResolvedValueOnce({ nextOffset: 18, text: "é ☕\n" });
  const view = render(<ActivityWithViewer blocks={[readBlock(reference(18))]} />);
  fireEvent.press(view.getByLabelText("Open Read output"));
  expect(await view.findByText("naïve caf")).toBeOnTheScreen();

  fireEvent(view.getByTestId("content-document-list"), "endReached", { distanceFromEnd: 0 });

  expect(await view.findByText("naïve café ☕")).toBeOnTheScreen();
  expect(view.queryByText(/�/u)).toBeNull();
  expect(requestedOffsets()).toEqual([0, 10]);
});

it("shows a failed chunk's error at the tail and retries the same chunk", async () => {
  mockReadPrivateAssetText
    .mockResolvedValueOnce({ nextOffset: 6, text: "first\n" })
    .mockRejectedValueOnce(new Error("Private content unavailable (503)"))
    .mockResolvedValueOnce({ nextOffset: 13, text: "second\n" });
  const view = render(<ActivityWithViewer blocks={[readBlock(reference(13))]} />);
  fireEvent.press(view.getByLabelText("Open Read output"));
  expect(await view.findByText("first")).toBeOnTheScreen();

  fireEvent(view.getByTestId("content-document-list"), "endReached", { distanceFromEnd: 0 });

  expect(await view.findByText("Private content unavailable (503)")).toBeOnTheScreen();
  expect(view.getByText("first")).toBeOnTheScreen();

  fireEvent.press(view.getByRole("button", { name: "Retry" }));

  expect(await view.findByText("second")).toBeOnTheScreen();
  expect(view.queryByText("Private content unavailable (503)")).toBeNull();
  expect(requestedOffsets()).toEqual([0, 6, 6]);
});

it("reads nothing more once the last chunk arrived", async () => {
  mockReadPrivateAssetText.mockResolvedValueOnce({ nextOffset: 5, text: "done\n" });
  const view = render(<ActivityWithViewer blocks={[readBlock(reference(5))]} />);
  fireEvent.press(view.getByLabelText("Open Read output"));
  expect(await view.findByText("done")).toBeOnTheScreen();

  fireEvent(view.getByTestId("content-document-list"), "endReached", { distanceFromEnd: 0 });

  await waitFor(() => {
    expect(view.getByLabelText("Copy")).toBeOnTheScreen();
  });
  expect(requestedOffsets()).toEqual([0]);
});

function userBlock(source: string, text: RenderContentReference | null): RenderBlock {
  return {
    body: null,
    collapsible: false,
    content: text === null ? null : { fields: { "/content/1/text": text }, whole: null },
    durationMs: null,
    key: "user:item",
    kind: "userMessage",
    raw: {
      content: [
        { name: "Example", type: "mention" },
        { text: source, type: "text" },
      ],
      id: "item",
    },
    status: null,
    title: "",
    tone: "neutral",
  };
}

it("keeps all lines in a long inline user message without fetching or collapsing it", () => {
  const lines = 40;
  const source = "A long message\n".repeat(lines) + "last";
  const block = userBlock(source, null);
  const view = render(<ProtocolBlock block={block} getTransferAccess={getTransferAccess} />);
  expect(view.getByText(/last$/u).props["numberOfLines"]).toBeUndefined();
  expect(view.queryByText("Show full message")).toBeNull();
  expect(mockReadPrivateAssetText).not.toHaveBeenCalled();
});

it("shows a complete user message in its bubble and retains the document action", async () => {
  const opened: LargeContentRouteRequest[] = [];
  const source = "A long prompt with its missing middle and end";
  const text = reference(source.length);
  mockReadPrivateAssetText.mockResolvedValueOnce({
    nextOffset: source.length,
    text: source,
    totalBytes: source.length,
  });
  const block = userBlock("A long prompt…", text);
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <LargeContentViewerContext.Provider
        value={(request) => {
          opened.push(request);
        }}
      >
        <ProtocolBlock block={block} getTransferAccess={getTransferAccess} />
      </LargeContentViewerContext.Provider>
    </QueryClientProvider>,
  );

  expect(await view.findByText(source)).toBeOnTheScreen();
  expect(view.queryByText("A long prompt…")).toBeNull();
  expect(view.queryByText(/Open full content/u)).toBeNull();
  fireEvent.press(view.getByRole("button", { name: "Open full message" }));

  expect(opened).toEqual([
    {
      getTransferAccess,
      kind: "document",
      parts: [
        {
          kind: "reference",
          label: "content › 1 › text",
          presentation: "text",
          reference: text,
        },
      ],
      title: "Message",
    },
  ]);
});

const transportPreview = "start … [24779 bytes; full content available] end";

const previewRequest = { copyText: transportPreview };

function agentBlock(text: RenderContentReference): RenderBlock {
  return {
    body: transportPreview,
    collapsible: false,
    content: { fields: { "/text": text }, whole: null },
    durationMs: null,
    key: "agent:item",
    kind: "agentMessage",
    raw: { id: "agent", text: transportPreview },
    status: null,
    title: "",
    tone: "neutral",
  };
}

it("joins UTF-8 ranges for display and Copy without ever showing the cached splice", async () => {
  const start = "начало ";
  const end = "середина 🦀 конец";
  const offset = new TextEncoder().encode(start).length;
  const totalBytes = new TextEncoder().encode(start + end).length;
  const text = reference(totalBytes);
  const last = deferred();
  mockReadPrivateAssetText
    .mockResolvedValueOnce({ nextOffset: offset, text: start, totalBytes })
    .mockReturnValueOnce(last.promise);
  const open = jest.fn<ReturnType<OpenMessageActionMenu>, Parameters<OpenMessageActionMenu>>();
  const menu = jest
    .spyOn(
      jest.requireActual<{ useMessageActionMenu: () => OpenMessageActionMenu }>(
        "../src/ui/MessageActionMenu",
      ),
      "useMessageActionMenu",
    )
    .mockReturnValue(open);
  const measure = jest.spyOn(View.prototype, "measureInWindow").mockImplementation((receive) => {
    receive(0, 0, 1, 1);
  });
  const client = new QueryClient();
  const block = agentBlock(text);
  const bubble = (
    <QueryClientProvider client={client}>
      <ProtocolBlock block={block} getTransferAccess={getTransferAccess} />
      <MessageActionRail
        getTransferAccess={getTransferAccess}
        reference={text}
        request={previewRequest}
      />
    </QueryClientProvider>
  );
  const view = render(bubble, { createNodeMock: () => ({ measureInWindow: measure }) });
  try {
    await waitFor(() => {
      expect(requestedOffsets()).toEqual([0, offset]);
    });
    expect(view.queryByText(transportPreview)).toBeNull();
    expect(view.queryByText(start.trim())).toBeNull();
    fireEvent.press(view.getByLabelText("Message actions"));
    expect(open).toHaveBeenLastCalledWith(
      expect.objectContaining({ copyText: "" }),
      expect.anything(),
    );
    await act(async () => {
      last.resolve({ nextOffset: totalBytes, text: end, totalBytes });
      await last.promise;
    });
    expect(await view.findByText(start + end)).toBeOnTheScreen();
    fireEvent.press(view.getByLabelText("Message actions"));
    expect(menu).toHaveBeenCalled();
    expect(measure).toHaveBeenCalled();
    expect(open).toHaveBeenLastCalledWith(
      expect.objectContaining({ copyText: start + end }),
      expect.anything(),
    );
    view.unmount();
    const reopened = render(bubble);
    expect(reopened.getByText(start + end)).toBeOnTheScreen();
    expect(requestedOffsets()).toEqual([0, offset]);
  } finally {
    menu.mockRestore();
    measure.mockRestore();
  }
});

it("offers retry for invalid ranges without displaying the abbreviated body", async () => {
  const source = "start middle end";
  const text = reference(source.length);
  mockReadPrivateAssetText
    .mockResolvedValueOnce({ nextOffset: 0, text: "", totalBytes: source.length })
    .mockResolvedValueOnce({ nextOffset: source.length, text: source, totalBytes: source.length });
  const client = new QueryClient();
  const block = agentBlock(text);
  const view = render(
    <QueryClientProvider client={client}>
      <ProtocolBlock block={block} getTransferAccess={getTransferAccess} />
    </QueryClientProvider>,
  );
  fireEvent.press(await view.findByText(/Retry/u));
  expect(view.queryByText(transportPreview)).toBeNull();
  expect(await view.findByText(source)).toBeOnTheScreen();
  expect(requestedOffsets()).toEqual([0, 0]);
});

it("stops paging when the last bubble leaves the window", async () => {
  const page = deferred();
  mockReadPrivateAssetText.mockReturnValueOnce(page.promise);
  const client = new QueryClient();
  const totalBytes = transportPreview.length;
  const block = agentBlock(reference(totalBytes));
  const view = render(
    <QueryClientProvider client={client}>
      <ProtocolBlock block={block} getTransferAccess={getTransferAccess} />
    </QueryClientProvider>,
  );
  const signal = mockReadPrivateAssetText.mock.calls[0]?.[2].signal;
  expect(signal?.aborted).toBe(false);
  view.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    page.resolve({ nextOffset: 1, text: "a", totalBytes });
    await page.promise;
  });
  expect(requestedOffsets()).toEqual([0]);
});
