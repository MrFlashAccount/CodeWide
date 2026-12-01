import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render } from "@testing-library/react-native";
import { AttachmentCard } from "../src/rendering/AttachmentCard";

describe("attachment card presentation", () => {
  it("keeps the same local preview while progressing, failing and retrying", () => {
    const open = jest.fn(),
      remove = jest.fn(),
      retry = jest.fn();
    const props = {
      bytes: 100,
      label: "Drawing",
      name: "drawing.png",
      onOpen: open,
      onRemove: remove,
      onRetry: retry,
      uri: "file:///cache/drawing.png",
    };
    const view = render(
      <AttachmentCard
        {...props}
        state={{
          progress: { phase: "transferring", total: 100, transferred: 50 },
          status: "uploading",
        }}
      />,
    );
    expect(view.getByText("Uploading · 50%")).toBeTruthy();
    expect(view.getByRole("progressbar").props["accessibilityValue"]).toEqual({
      max: 100,
      min: 0,
      now: 50,
    });
    expect(view.getByLabelText("drawing.png").props["source"]).toEqual({ uri: props.uri });
    fireEvent.press(view.getByLabelText("Open drawing.png"));
    expect(open).toHaveBeenCalledTimes(1);
    view.rerender(
      <AttachmentCard {...props} state={{ message: "Upload unavailable", status: "error" }} />,
    );
    expect(view.getByText("Upload unavailable")).toBeTruthy();
    expect(view.getByText("Upload failed")).toBeTruthy();
    expect(view.queryByRole("progressbar")).toBeNull();
    fireEvent.press(view.getByLabelText("Retry drawing.png"));
    expect(retry).toHaveBeenCalledTimes(1);
    fireEvent.press(view.getByLabelText("Remove drawing.png"));
    expect(remove).toHaveBeenCalledTimes(1);
    view.rerender(<AttachmentCard {...props} state={{ progress: null, status: "uploading" }} />);
    expect(view.getByText("Preparing…")).toBeTruthy();
    expect(view.queryByLabelText("Retry drawing.png")).toBeNull();
    expect(view.queryByRole("progressbar")).toBeNull();
    view.rerender(<AttachmentCard {...props} state={{ status: "ready" }} />);
    expect(view.getByText("Ready · 100 B")).toBeTruthy();
    expect(view.getByLabelText("drawing.png").props["source"]).toEqual({ uri: props.uri });
  });
  it("keeps the image preview on failure and opens the complete error on demand", () => {
    const details = jest.fn();
    const view = render(
      <AttachmentCard
        label="Image"
        name="photo.jpg"
        onErrorDetails={details}
        state={{
          message: "Upload resume check failed (HTTP 503): workspace upload staging unavailable",
          status: "error",
        }}
        uri="file:///cache/photo.jpg"
      />,
    );
    expect(view.getByLabelText("photo.jpg").props["source"]).toEqual({
      uri: "file:///cache/photo.jpg",
    });
    fireEvent.press(view.getByLabelText("Upload error details for photo.jpg"));
    expect(details).toHaveBeenCalledTimes(1);
  });
  it("distinguishes preparation and verification from upload progress", () => {
    const view = render(
      <AttachmentCard
        label="Video"
        name="video.mp4"
        state={{ progress: { phase: "hashing", total: 100, transferred: 25 }, status: "uploading" }}
      />,
    );
    expect(view.getByText("Preparing · 25%")).toBeTruthy();
    view.rerender(
      <AttachmentCard
        label="Video"
        name="video.mp4"
        state={{
          progress: { phase: "verifying", total: 100, transferred: 100 },
          status: "uploading",
        }}
      />,
    );
    expect(view.getByText("Verifying · 100%")).toBeTruthy();
    expect(view.queryByText(/Ready/)).toBeNull();
  });
  it("uses file names, metadata and excerpts instead of a raw attachment payload", () => {
    const open = jest.fn();
    const view = render(
      <AttachmentCard
        bytes={1024}
        excerpt="A short plan"
        label="markdown"
        name="plan.md"
        onOpen={open}
      />,
    );
    expect(view.getByText("A short plan")).toBeTruthy();
    expect(view.getByText("markdown · 1 KB")).toBeTruthy();
    fireEvent.press(view.getByLabelText("Open plan.md"));
    expect(open).toHaveBeenCalledTimes(1);
  });
});
