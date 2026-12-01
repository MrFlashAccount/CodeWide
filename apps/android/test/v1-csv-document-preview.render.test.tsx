import { fireEvent, render } from "@testing-library/react-native";

import { CsvDocumentPreview } from "../src/rendering/CsvDocumentPreview";
import { attachmentPresentationTarget } from "../src/features/attachments/threadAttachmentRouteActions";
import { urlTransport } from "../src/native/urlTransport";

it("routes opaque filenames with CSV display names through the thread attachment viewer", () => {
  const item = {
    itemId: "item",
    key: "attachment",
    kind: "file" as const,
    name: "Quarterly.CSV",
    origin: "agent" as const,
    path: "artifacts/opaque",
    turnId: "turn",
    url: null,
  };
  const access = async () => ({
    authorization: "fixture",
    baseUrl: "https://example.test",
    transport: urlTransport,
  });
  expect(attachmentPresentationTarget(item, "/work", access)).toMatchObject({
    kind: "document",
    request: { getTransferAccess: access, kind: "csv", path: "/work/artifacts/opaque" },
  });
});

it("lets the reader reach cells beyond the first row page and column group, then go back", () => {
  const source = Array.from({ length: 103 }, (_, row) =>
    Array.from({ length: 28 }, (_, col) => `r${row + 1}c${col + 1}`).join(","),
  ).join("\n");
  const view = render(<CsvDocumentPreview source={source} truncated={false} />);
  expect(view.getByText("r1c1")).toBeTruthy();
  fireEvent.press(view.getByLabelText("Next columns"));
  expect(view.getByText("r1c28")).toBeTruthy();
  fireEvent.press(view.getByLabelText("Next rows"));
  expect(view.getByText("Rows 101–103")).toBeTruthy();
  expect(view.getByText("r103c28")).toBeTruthy();
  fireEvent.press(view.getByLabelText("Previous columns"));
  expect(view.getByText("r103c1")).toBeTruthy();
  fireEvent.press(view.getByLabelText("Previous rows"));
  expect(view.getByText("r1c1")).toBeTruthy();
});

it("distinguishes an empty file from a truncated file with no complete records", () => {
  const view = render(<CsvDocumentPreview source="" truncated={false} />);
  expect(view.getByText("This CSV is empty.")).toBeTruthy();
  view.rerender(<CsvDocumentPreview source='"cut' truncated />);
  expect(view.getByText("No complete rows in this preview.")).toBeTruthy();
});
