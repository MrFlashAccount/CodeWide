import { fireEvent, render } from "@testing-library/react-native";

import { AttachmentListRow } from "../src/ui/AttachmentListRow.android";
import { listRowHeight } from "../src/ui/AppListRow.types";

it("keeps fixed cell geometry, synchronous icons and a labelled action", () => {
  const onPress = jest.fn();
  const view = render(
    <AttachmentListRow
      accessibilityLabel="Open attachment photo.png"
      description="You · image"
      leading="image"
      onPress={onPress}
      position="only"
      title="photo.png"
      trailing="open"
    />,
  );
  expect(view.getByRole("button", { name: "Open attachment photo.png" })).toHaveStyle({
    height: listRowHeight.double,
  });
  expect(view.getByText("photo.png").props["numberOfLines"]).toBe(1);
  expect(view.getByText("You · image").props["numberOfLines"]).toBe(1);
  expect(view.getByText("image-outline")).toBeVisible();
  expect(view.getByText("open-outline")).toBeVisible();
  fireEvent.press(view.getByText("photo.png"));
  fireEvent.press(view.getByText("image-outline"));
  expect(onPress).toHaveBeenCalledTimes(2);
});

it("rebinds the action and all display data when LegendList recycles a cell", () => {
  const first = jest.fn();
  const second = jest.fn();
  const view = render(
    <AttachmentListRow
      accessibilityLabel="First"
      description="You · image"
      leading="image"
      onPress={first}
      position="first"
      title="first.png"
      trailing="open"
    />,
  );
  fireEvent.press(view.getByRole("button", { name: "First" }));
  view.rerender(
    <AttachmentListRow
      accessibilityLabel="Second"
      description="Codex · audio"
      leading="audio"
      onPress={second}
      position="last"
      title="second.mp3"
    />,
  );
  expect(view.queryByText("first.png")).toBeNull();
  expect(view.queryByText("You · image")).toBeNull();
  expect(view.getByText("Codex · audio")).toBeVisible();
  expect(view.queryByText("image-outline")).toBeNull();
  expect(view.getByText("musical-note-outline")).toBeVisible();
  expect(view.queryByText("open-outline")).toBeNull();
  fireEvent.press(view.getByRole("button", { name: "Second" }));
  fireEvent.press(view.getByText("musical-note-outline"));
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(2);
});
