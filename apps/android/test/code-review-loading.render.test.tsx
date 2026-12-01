import { act, fireEvent, render } from "@testing-library/react-native";

import { CodeReviewEditor } from "../src/features/review/editor/CodeReviewEditor.native";
import { latestWebViewProps, webViewPostedMessages } from "./mocks/ReactNativeWebView";

const props = {
  document: null,
  loading: true,
  loadError: null,
  files: ["file.ts", "next.ts"].map((path) => ({
    path,
    treePath: path,
    status: "modified" as const,
    additions: 1,
    deletions: 0,
  })),
  workspaceRevision: "workspace",
  selectedPath: "file.ts",
  sidebarOpen: true,
  compact: false,
  wrapLines: false,
  mode: "unified" as const,
  comments: [],
  selectedReference: null,
  revealReference: null,
  onLinePress: jest.fn(),
  onFileSelect: jest.fn(),
  onRetryLoad: jest.fn(),
};

it("hands loading to the diff pane once the WebView is ready", () => {
  const view = render(<CodeReviewEditor {...props} />);
  expect(view.getByText("Loading file…")).toBeVisible();
  act(() =>
    latestWebViewProps?.onMessage?.({
      nativeEvent: { data: JSON.stringify({ version: 1, type: "ready" }) },
    }),
  );
  expect(view.queryByText("Loading file…")).toBeNull();
  view.rerender(<CodeReviewEditor {...props} selectedPath="next.ts" />);
  expect(view.queryByText("Loading file…")).toBeNull();
  act(() =>
    latestWebViewProps?.onMessage?.({
      nativeEvent: {
        data: JSON.stringify({ version: 1, type: "fileSelect", path: "file.ts", requestId: 0 }),
      },
    }),
  );
  expect(props.onFileSelect).toHaveBeenCalledWith("file.ts");
  view.rerender(
    <CodeReviewEditor
      {...props}
      loading={false}
      document={{ path: "file.ts", source: "const value = 1;", patches: [], revision: "loaded" }}
    />,
  );
  expect(view.queryByText("Loading file…")).toBeNull();
  view.rerender(<CodeReviewEditor {...props} loading={false} loadError="File could not be read" />);
  expect(view.getByText("Code preview failed")).toBeVisible();
  expect(view.getByText("File could not be read")).toBeVisible();
  expect(view.queryByText("Loading file…")).toBeNull();
  fireEvent.press(view.getByRole("button", { name: "Retry" }));
  expect(props.onRetryLoad).toHaveBeenCalledTimes(1);
});

it("sends one file snapshot, incremental view changes, and a fresh snapshot after reload or badge changes", () => {
  webViewPostedMessages.length = 0;
  const files = Array.from({ length: 1000 }, (_, index) => ({
    additions: 1,
    deletions: 0,
    status: "modified" as const,
    path: `file-${index}.ts`,
    treePath: `file-${index}.ts`,
  }));
  const view = render(<CodeReviewEditor {...props} files={files} />);
  const ready = (workspaceView: boolean) =>
    act(() =>
      latestWebViewProps?.onMessage?.({
        nativeEvent: { data: JSON.stringify({ version: 1, type: "ready", workspaceView }) },
      }),
    );
  function lastWorkspace() {
    return webViewPostedMessages
      .map((sent) => JSON.parse(sent))
      .filter((event) => event.command.startsWith("workspace"))
      .at(-1);
  }
  ready(true);
  expect(lastWorkspace().payload.files).toHaveLength(1000);
  view.rerender(
    <CodeReviewEditor {...props} files={files} selectedPath="file-2.ts" sidebarOpen={false} />,
  );
  const update = lastWorkspace();
  expect(update.command).toBe("workspaceView");
  expect(update.payload).toEqual({ compact: false, selectedPath: "file-2.ts", sidebarOpen: false });
  const changed = files.map((row, i) => (i === 1 ? { ...row, review: { drafts: 2 } } : row));
  view.rerender(<CodeReviewEditor {...props} files={changed} />);
  expect(lastWorkspace().payload.files[1].review.drafts).toBe(2);
  ready(true);
  expect(lastWorkspace().payload.files).toHaveLength(1000);
  ready(false);
  view.rerender(<CodeReviewEditor {...props} files={changed} compact />);
  expect(lastWorkspace().payload.files).toHaveLength(1000);
});
