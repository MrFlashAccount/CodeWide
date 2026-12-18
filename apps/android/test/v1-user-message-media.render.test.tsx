import { DownloadManagerProvider } from "../src/data/DownloadManagerProvider";
import { createTestDownloadManager } from "./downloads.fixture";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { UserMessageContent } from "../src/features/conversation/turns/UserMessageContent";
import { ImagePreviewHost } from "../src/rendering/ImagePreviewHost";
import { DocumentPreviewHost } from "../src/rendering/DocumentPreviewHost";
import { AppFullscreenOverlayProvider } from "../src/ui/AppFullscreenOverlay";
import { AppNoticeProvider } from "../src/ui/AppNotice";
import { MessageAttachmentCard } from "../src/rendering/MessageAttachmentCard";
import { ThreadCodeDocumentContext } from "../src/rendering/ThreadCodeDocumentContext";
import { urlTransport } from "../src/native/urlTransport";

// Native private-file downloads are outside this layout test; retain the real
// image resource lifecycle and supply the resulting local preview URI.
jest.mock("../src/rendering/private-asset", () => ({
  ...jest.requireActual("../src/rendering/private-asset"),
  materializePrivateAsset: async () => ({ uri: "file:///preview.png" }),
}));

it("keeps file cards at the left while centering the image inside its cover preview", async () => {
  const view = render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { height: 800, width: 400, x: 0, y: 0 },
        insets: { bottom: 0, left: 0, right: 0, top: 24 },
      }}
    >
      <DownloadManagerProvider manager={createTestDownloadManager()}>
        <AppNoticeProvider>
          <AppFullscreenOverlayProvider>
            <ImagePreviewHost>
              <DocumentPreviewHost>
                <UserMessageContent
                  content={[
                    { type: "image", url: "data:image/png;base64,iVBORw0KGgo=" },
                    { name: "plan.md", path: "/tmp/plan.md", type: "mention" },
                    { text: "Проверь картинку и план.", text_elements: [], type: "text" },
                  ]}
                />
              </DocumentPreviewHost>
            </ImagePreviewHost>
          </AppFullscreenOverlayProvider>
        </AppNoticeProvider>
      </DownloadManagerProvider>
    </SafeAreaProvider>,
  );

  expect(view.getByText("Проверь картинку и план.")).toBeTruthy();
  expect(view.getByLabelText("Open plan.md")).toBeTruthy();
  expect(view.getByTestId("message-attachment-grid")).toHaveStyle({ alignSelf: "flex-start" });
  await waitFor(() => {
    expect(view.getByLabelText("Open Image 1")).toHaveStyle({
      alignItems: "center",
      height: "100%",
      justifyContent: "center",
      width: "100%",
    });
  });
  expect(view.getByLabelText("Image 1").props["resizeMode"]).toBe("cover");
});

it("shows an attached SVG in the image gallery", async () => {
  const view = render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { height: 800, width: 400, x: 0, y: 0 },
        insets: { bottom: 0, left: 0, right: 0, top: 24 },
      }}
    >
      <DownloadManagerProvider manager={createTestDownloadManager()}>
        <AppNoticeProvider>
          <AppFullscreenOverlayProvider>
            <ImagePreviewHost>
              <DocumentPreviewHost>
                <UserMessageContent
                  content={[{ name: "drawing.svg", path: "/tmp/drawing.svg", type: "mention" }]}
                  getTransferAccess={async () => ({
                    authorization: "test",
                    baseUrl: "https://example.test",
                    transport: urlTransport,
                  })}
                />
              </DocumentPreviewHost>
            </ImagePreviewHost>
          </AppFullscreenOverlayProvider>
        </AppNoticeProvider>
      </DownloadManagerProvider>
    </SafeAreaProvider>,
  );

  await waitFor(() => {
    expect(view.getByTestId("user-image-gallery")).toBeTruthy();
    expect(view.getByLabelText("Open Image drawing.svg")).toBeTruthy();
  });
});

it("opens a trace card in its owning conversation with the original scoped file", () => {
  const open = jest.fn();
  const access = async () => ({
    authorization: "fixture",
    baseUrl: "https://example.test",
    transport: urlTransport,
  });
  const view = render(
    <DownloadManagerProvider manager={createTestDownloadManager()}>
      <AppNoticeProvider>
        <AppFullscreenOverlayProvider>
          <ImagePreviewHost>
            <DocumentPreviewHost>
              <ThreadCodeDocumentContext.Provider value={open}>
                <MessageAttachmentCard
                  attachment={{
                    kind: "file",
                    name: "capture.pftrace",
                    source: { path: "uploads/opaque", rootId: "attachments", type: "scoped" },
                  }}
                  getAccess={access}
                />
              </ThreadCodeDocumentContext.Provider>
            </DocumentPreviewHost>
          </ImagePreviewHost>
        </AppFullscreenOverlayProvider>
      </AppNoticeProvider>
    </DownloadManagerProvider>,
  );
  fireEvent.press(view.getByLabelText("Open capture.pftrace"));
  expect(open).toHaveBeenCalledWith({
    getTransferAccess: access,
    kind: "perfetto",
    name: "capture.pftrace",
    path: "uploads/opaque",
    source: { kind: "scoped", path: "uploads/opaque", rootId: "attachments" },
  });
});
