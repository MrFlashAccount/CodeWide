import { fireEvent, render } from "@testing-library/react-native";
import { BrowserAddressBar } from "../src/features/browser/BrowserAddressBar";

it("keeps typed text during redirects and resolves it against the latest page on Go", () => {
  const navigate = jest.fn();
  const view = render(
    <BrowserAddressBar onNavigate={navigate} url="http://127.0.0.1:43210/start" />,
  );
  fireEvent(view.getByLabelText("Browser address"), "focus");
  fireEvent.changeText(view.getByLabelText("Browser address"), "/settings");
  view.rerender(<BrowserAddressBar onNavigate={navigate} url="http://127.0.0.1:43210/redirect" />);
  expect(view.getByDisplayValue("/settings")).toBeTruthy();
  fireEvent.press(view.getByLabelText("Go to address"));
  expect(navigate).toHaveBeenCalledWith("http://127.0.0.1:43210/settings");
});

it("tracks back/forward URLs outside editing and cancels a draft", () => {
  const navigate = jest.fn();
  const view = render(<BrowserAddressBar onNavigate={navigate} url="https://example.com/first" />);
  view.rerender(<BrowserAddressBar onNavigate={navigate} url="https://example.com/second" />);
  expect(view.getByDisplayValue("example.com")).toBeTruthy();
  fireEvent.changeText(view.getByLabelText("Browser address"), "wrong address");
  fireEvent.press(view.getByLabelText("Cancel address editing"));
  expect(view.getByDisplayValue("example.com")).toBeTruthy();
  expect(navigate).not.toHaveBeenCalled();
});

it("displays the site and port while retaining the complete address for editing", () => {
  const url = "http://127.0.0.1:43000/preview?token=private#section";
  const view = render(<BrowserAddressBar onNavigate={jest.fn()} url={url} />);
  expect(view.getByDisplayValue("127.0.0.1:43000")).toBeTruthy();
  fireEvent(view.getByLabelText("Browser address"), "focus");
  expect(view.getByDisplayValue(url)).toBeTruthy();
  fireEvent.press(view.getByLabelText("Cancel address editing"));
  expect(view.getByDisplayValue("127.0.0.1:43000")).toBeTruthy();
});

it("keeps invalid text for correction and submits valid text with the keyboard", () => {
  const navigate = jest.fn();
  const view = render(<BrowserAddressBar onNavigate={navigate} url="https://example.com" />);
  fireEvent.changeText(view.getByLabelText("Browser address"), "javascript:alert(1)");
  fireEvent(view.getByLabelText("Browser address"), "submitEditing");
  expect(view.getByRole("alert")).toHaveTextContent(/valid HTTP or HTTPS/u);
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.changeText(view.getByLabelText("Browser address"), "example.org/page");
  fireEvent(view.getByLabelText("Browser address"), "submitEditing");
  expect(navigate).toHaveBeenCalledWith("https://example.org/page");
});

it("reports editing while the address field owns the browser toolbar", () => {
  const editing = jest.fn();
  const view = render(
    <BrowserAddressBar
      onEditingChange={editing}
      onNavigate={jest.fn()}
      url="https://example.com"
    />,
  );

  fireEvent(view.getByLabelText("Browser address"), "focus");
  expect(editing).toHaveBeenLastCalledWith(true);
  fireEvent.press(view.getByLabelText("Cancel address editing"));
  expect(editing).toHaveBeenLastCalledWith(false);
});
