import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import { useState, type ReactNode } from "react";
import { Image, Pressable, Text } from "react-native";
import { setZoomChildSize, tapZoomChild } from "./mocks/ZoomToolkit";
import { ContentReviewHost, useContentReviewRuntime } from "../src/rendering/ContentReviewHost";
import {
  ImagePreviewHost,
  useImagePreview,
  useImagePreviewAnnotationHandler,
} from "../src/rendering/ImagePreviewHost";
import { MediaPreviewPosition } from "../src/rendering/MediaPreviewChrome";
import { useMediaChrome } from "../src/rendering/mediaPreviewChromeState";
import { OpenableImage } from "../src/features/conversation/protocol/ImageProtocolBlock";
import { styles as userMessageStyles } from "../src/features/conversation/turns/UserMessageContent.styles";
import { ProgressiveImageFrames } from "../src/rendering/ProgressiveImageLayer";
import {
  AppFullscreenOverlayProvider,
  type AppFullscreenOverlayController,
} from "../src/ui/AppFullscreenOverlay";
// Use the real permission-dialog context, not the legacy callable dialog mock.
import { AppDialogProvider } from "../src/ui/AppDialog.tsx";

// WHY: Insets are provided by a native view, unavailable in the Node renderer.
jest.mock(
  "react-native-safe-area-context",
  () => require("react-native-safe-area-context/jest/mock").default,
);
// WHY: The native portal host is unused by the in-process fullscreen adapter.

const annotate = jest.fn(async () => undefined);
const attach = jest.fn(async (_markdown: string) => "review-attachment");
const image = {
  draft: { attachmentId: "photo", scope: "thread" },
  id: "photo",
  label: "Photo",
  reference: "scoped:attachments:photo.png",
  source: { uri: "file:///photo.png" },
};

function Preview({
  item = image,
}: {
  readonly item?: typeof image & { download?: () => Promise<void> };
}) {
  const [overlay, setOverlay] = useState<ReactNode>(null);
  const open = useImagePreview();
  useImagePreviewAnnotationHandler(annotate);
  useContentReviewRuntime({
    attach,
    attachmentId: null,
    resources: null,
    thread: null,
    voiceController: null,
    voiceScope: "thread",
  });
  const close = () => {
    setOverlay(null);
  };
  const fullscreen: AppFullscreenOverlayController = {
    dismissAll: close,
    dismissScope: close,
    present: (content) => {
      setOverlay(content({ close }));
      return { close, id: "preview" };
    },
  };
  return (
    <>
      <Pressable
        onPress={() => {
          open(item, fullscreen);
        }}
      >
        <Text>Open photo</Text>
      </Pressable>
      {overlay}
    </>
  );
}

it("lets the bubble frame own preview width instead of retaining the legacy 220dp width", async () => {
  const view = render(
    <AppFullscreenOverlayProvider>
      <ImagePreviewHost>
        <OpenableImage
          containerStyle={userMessageStyles.userImageFill}
          label="Tall screenshot"
          source={{ uri: "file:///tall-screenshot.png" }}
          variant="user"
        />
      </ImagePreviewHost>
    </AppFullscreenOverlayProvider>,
  );

  await waitFor(() => {
    expect(view.getByLabelText("Open Tall screenshot")).toHaveStyle({
      alignSelf: "stretch",
      flex: 1,
      height: "100%",
      width: "100%",
    });
  });
  expect(view.getByLabelText("Open Tall screenshot")).not.toHaveStyle({ width: 220 });
  expect(view.getByLabelText("Open Tall screenshot")).not.toHaveStyle({ aspectRatio: 4 / 3 });
  expect(view.getByLabelText("Tall screenshot").props["resizeMode"]).toBe("cover");
});

it("keeps the decoded preview above detail until the replacement frame loads", () => {
  const view = render(
    <ProgressiveImageFrames
      detail={{ uri: "file:///detail.webp" }}
      label="Photo"
      onDecodeStateChange={() => undefined}
      onDimensions={() => undefined}
      preview={{ uri: "file:///preview.webp" }}
    />,
  );

  expect(view.UNSAFE_getAllByType(Image).map((node) => node.props["accessibilityLabel"])).toEqual([
    "Photo high quality",
    "Photo full screen",
  ]);
  const detail = view.getByLabelText("Photo high quality");
  expect(detail).not.toHaveStyle({ opacity: 0 });
  fireEvent(detail, "load", { nativeEvent: { source: { height: 100, width: 200 } } });
  expect(view.queryByLabelText("Photo full screen")).toBeNull();
  expect(view.getByLabelText("Photo high quality")).toBeTruthy();
});

it("keeps the preview when the detail frame fails", () => {
  const view = render(
    <ProgressiveImageFrames
      detail={{ uri: "file:///detail.webp" }}
      label="Photo"
      onDecodeStateChange={() => undefined}
      onDimensions={() => undefined}
      preview={{ uri: "file:///preview.webp" }}
    />,
  );

  fireEvent(view.getByLabelText("Photo high quality"), "error");
  expect(view.queryByLabelText("Photo high quality")).toBeNull();
  expect(view.getByLabelText("Photo full screen")).toBeTruthy();
});

it("offers both drawing and pins, saves the image comment and restores its point on reopen", async () => {
  const view = render(
    <AppDialogProvider>
      <AppFullscreenOverlayProvider>
        <ContentReviewHost>
          <ImagePreviewHost>
            <Preview />
          </ImagePreviewHost>
        </ContentReviewHost>
      </AppFullscreenOverlayProvider>
    </AppDialogProvider>,
  );
  fireEvent.press(view.getByText("Open photo"));
  expect(view.queryByLabelText("Photo full screen")).toBeNull();
  fireEvent(view.getByTestId("image-preview-viewport"), "layout", {
    nativeEvent: { layout: { height: 300, width: 300 } },
  });
  expect(view.getByLabelText("Photo full screen").props["resizeMethod"]).toBe("resize");
  fireEvent.press(view.getByLabelText("Annotate image in QuickDraw"));
  await waitFor(() => {
    expect(annotate).toHaveBeenCalledWith(image, expect.any(Function));
  });
  fireEvent(view.getByTestId("image-preview-viewport"), "layout", {
    nativeEvent: { layout: { height: 300, width: 300 } },
  });
  fireEvent(view.getByLabelText("Photo full screen"), "load", {
    nativeEvent: { source: { height: 100, width: 200 } },
  });
  fireEvent.press(view.getByLabelText("Pin a comment on image"));
  // The 200x100 photo fits the 300x300 viewport as 300x150; a tap at its centre pins 50%/50%.
  setZoomChildSize({ height: 150, width: 300 });
  act(() => {
    tapZoomChild(150, 75);
  });
  fireEvent.changeText(view.getByPlaceholderText("What should change here?"), "Change the center");
  fireEvent.press(view.getByLabelText("Save review comment"));
  await waitFor(() => {
    expect(attach).toHaveBeenCalledWith(expect.stringContaining("Change the center"));
  });
  expect(attach).toHaveBeenCalledWith(expect.stringContaining("(50.0%, 50.0%)"));
  fireEvent.press(view.getByLabelText("Close image"));
  fireEvent.press(view.getByText("Open photo"));
  fireEvent(view.getByTestId("image-preview-viewport"), "layout", {
    nativeEvent: { layout: { height: 300, width: 300 } },
  });
  expect(view.getByText("1")).toBeTruthy();
  expect(view.queryByPlaceholderText("What should change here?")).toBeNull();
});

it("keeps the actions menu at the trailing edge of the top bar", () => {
  const view = render(
    <AppDialogProvider>
      <AppFullscreenOverlayProvider>
        <ContentReviewHost>
          <ImagePreviewHost>
            <Preview item={{ ...image, download: async () => undefined }} />
          </ImagePreviewHost>
        </ContentReviewHost>
      </AppFullscreenOverlayProvider>
    </AppDialogProvider>,
  );
  fireEvent.press(view.getByText("Open photo"));
  const labels = within(view.getByTestId("image-preview-controls"))
    .getAllByRole("button")
    .map((button) => String(button.props["accessibilityLabel"]));
  expect(labels.at(-1)).toBe("Image actions");
  expect(labels.indexOf("Annotate image in QuickDraw")).toBeLessThan(
    labels.indexOf("Image actions"),
  );
});

it("titles the viewer with the image name and hides its chrome on a tap", () => {
  const view = render(
    <AppDialogProvider>
      <AppFullscreenOverlayProvider>
        <ContentReviewHost>
          <ImagePreviewHost>
            <Preview />
          </ImagePreviewHost>
        </ContentReviewHost>
      </AppFullscreenOverlayProvider>
    </AppDialogProvider>,
  );
  fireEvent.press(view.getByText("Open photo"));
  fireEvent(view.getByTestId("image-preview-viewport"), "layout", {
    nativeEvent: { layout: { height: 300, width: 300 } },
  });
  const controls = () => view.getByTestId("image-preview-controls");
  expect(within(controls()).getByText("Photo")).toBeTruthy();
  // A single image has no position to show.
  expect(view.queryByTestId("media-preview-position")).toBeNull();
  expect(controls().props["pointerEvents"]).toBe("box-none");

  act(() => {
    tapZoomChild(10, 10);
  });
  expect(controls().props["pointerEvents"]).toBe("none");
  act(() => {
    tapZoomChild(10, 10);
  });
  expect(controls().props["pointerEvents"]).toBe("box-none");
});

it("shows a gallery position only for more than one item", () => {
  function Position({ count }: { readonly count: number }) {
    const chrome = useMediaChrome();
    return <MediaPreviewPosition bottom={0} chrome={chrome} count={count} index={1} />;
  }
  const view = render(<Position count={1} />);
  expect(view.queryByTestId("media-preview-position")).toBeNull();
  view.rerender(<Position count={3} />);
  expect(within(view.getByTestId("media-preview-position")).getByText("2 / 3")).toBeTruthy();
});
