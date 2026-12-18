import { ComposerEditor } from "../src/features/composer/ComposerEditor";
import { act, fireEvent, render as renderNative } from "@testing-library/react-native";
import type { EnrichedMarkdownTextInputProps } from "react-native-enriched-markdown";
import { ComposerMarkdownInput } from "../src/features/composer/input/ComposerMarkdownInput.native";
import { colors, touchTarget, typeScale } from "../src/theme";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useComposerSession, useComposerValue } from "../src/features/composer/composerSession";
import { TEST_COMPOSER_PREFERENCES } from "./composer-session-fixture";

const mockEditor = {
  focus: jest.fn(),
  setValue: jest.fn(),
  setSelection: jest.fn(),
  startMention: jest.fn(),
  insertMention: jest.fn(),
  insertLink: jest.fn(),
  insertText: jest.fn(),
  insertCode: jest.fn(),
  toggleBold: jest.fn(),
  toggleItalic: jest.fn(),
  toggleUnorderedList: jest.fn(),
  toggleOrderedList: jest.fn(),
  getMarkdown: jest.fn<Promise<string>, []>(),
};

// WHY: Expo's filesystem bridge cannot initialize in Node. Icon-less composer
// fixtures still exercise the real popup, plugin-icon fallback and editor.
jest.mock("expo-file-system/legacy", () => ({ cacheDirectory: null }));

// WHY: The native editor requires Fabric and Android/iOS. This adapter test
// replaces only its platform API; it does not claim to test native editing.
jest.mock("react-native-enriched-markdown", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    EnrichedMarkdownTextInput: React.forwardRef(function Editor(
      props: EnrichedMarkdownTextInputProps,
      ref,
    ) {
      React.useImperativeHandle(ref, () => mockEditor);
      return <View {...props} testID="native-editor" />;
    }),
  };
});

// WHY: Compose's popup window needs Android. Keep the actual CodeWideMenu and
// replace only its native host; closing a popup must still remove its items.
jest.mock("@expo/ui/jetpack-compose", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { Text, View } = jest.requireActual<typeof import("react-native")>("react-native");
  const Expanded = React.createContext(false);
  const Host = (props: { children?: ReactNode }) => <View>{props.children}</View>;
  const Menu = (props: { children?: ReactNode; expanded: boolean }) => (
    <Expanded.Provider value={props.expanded}>{props.children}</Expanded.Provider>
  );
  const Items = (props: { children?: ReactNode }) =>
    React.useContext(Expanded) ? <View>{props.children}</View> : null;
  const Item = (props: { children?: ReactNode; onClick?(): void }) => (
    <View onTouchEnd={props.onClick}>{props.children}</View>
  );
  return {
    Box: Host,
    Column: Host,
    Host,
    HorizontalDivider: Host,
    Icon: Host,
    RNHostView: Host,
    Text,
    DropdownMenu: Object.assign(Menu, { Items, Trigger: Host }),
    DropdownMenuItem: Object.assign(Item, { LeadingIcon: Host, Text: Host, TrailingIcon: Host }),
  };
});
jest.mock("@expo/ui/jetpack-compose/modifiers", () => ({
  size: jest.fn(),
  width: jest.fn(),
  height: jest.fn(),
  padding: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.useRealTimers());

function render(node: ReactNode) {
  return renderNative(node);
}

const reviewSuggestion = {
  description: "Review code",
  group: "Built-in",
  id: "review",
  insertText: "$review",
  kind: "skill",
  label: "Review",
  name: "review",
  path: "/review",
  plugin: null,
  url: "codewide-skill://%2Fdemo%2Freview",
} as const;

function mountEditor() {
  return render(
    <ComposerMarkdownInput
      accessibilityLabel="Message the agent"
      mentionIndicators={["/", "@"]}
      onChangeValue={jest.fn()}
      placeholder="Message the agent…"
      search={async (query) =>
        query.text === "" || reviewSuggestion.label.toLowerCase().includes(query.text.toLowerCase())
          ? [reviewSuggestion]
          : []
      }
      style={{ maxHeight: touchTarget + 4 * typeScale.composerInput.lineHeight }}
      value="**Initial**"
    />,
  );
}

it("uses the dark composer palette", () => {
  const view = mountEditor();
  const editor = view.getByTestId("native-editor");
  // V1's input envelope is the explicit visual contract, not a measured text snapshot.
  expect(editor).toHaveStyle({
    color: colors.text,
    maxHeight: touchTarget + 4 * typeScale.composerInput.lineHeight,
  });
  expect(editor.props["markdownStyle"].h1.color).toBe(colors.text);
  expect(editor.props["markdownStyle"].h2.color).toBe(colors.text);
  expect(editor.props["markdownStyle"].h5.color).toBe(colors.textMuted);
  expect(editor.props["markdownStyle"].strong.color).toBe(colors.text);
  expect(editor.props["markdownStyle"].em.color).toBe(colors.text);
  expect(editor.props["markdownStyle"].link.color).toBe(colors.text);
  expect(editor.props["markdownStyle"].spoiler.backgroundColor).toBe(colors.surfaceContainerHigh);
  expect(editor.props["cursorColor"]).toBe(colors.text);
  expect(view.getByTestId("native-editor").props["defaultValue"]).toBe("**Initial**");
});

it("fills the composer shell, grows intrinsically and keeps the empty-state placeholder visible", () => {
  const view = render(
    <ComposerMarkdownInput
      accessibilityLabel="Main composer"
      mentionIndicators={["/"]}
      onChangeValue={jest.fn()}
      placeholder="Message the agent…"
      search={async () => []}
      style={{ flex: 1, flexBasis: 0, maxHeight: 132, minWidth: 0, width: 0 }}
      value=""
    />,
  );

  const editor = view.getByTestId("native-editor");
  expect(editor).toHaveStyle({
    alignSelf: "stretch",
    flexBasis: "auto",
    flexGrow: 0,
    flexShrink: 1,
    maxHeight: 132,
    width: "100%",
  });
  // The native editor draws text from its top and sizes one line by font
  // metrics: the root owns the touch-target height and centres the editor in
  // it, so the editor itself has no taller minimum to leave space under text.
  expect(StyleSheet.flatten(editor.props["style"]).minHeight).toBeUndefined();
  expect(view.getByTestId("composer-input-layout")).toHaveStyle({
    justifyContent: "center",
    minHeight: touchTarget,
  });
  expect(editor.props["placeholder"]).toBe("Message the agent…");
  expect(editor.props["placeholderTextColor"]).toBe(colors.textDim);
  expect(editor.props["scrollEnabled"]).toBe(true);
});

it("publishes one coherent text snapshot after native Markdown compilation", () => {
  const onChangeValue = jest.fn();
  const view = render(
    <ComposerMarkdownInput
      accessibilityLabel="Main composer"
      mentionIndicators={["/"]}
      onChangeValue={onChangeValue}
      placeholder="Message"
      search={async () => []}
      value="before"
    />,
  );

  fireEvent(view.getByTestId("native-editor"), "changeText", "after");
  expect(onChangeValue).not.toHaveBeenCalled();
  fireEvent(view.getByTestId("native-editor"), "changeMarkdown", "**after**");
  expect(onChangeValue).toHaveBeenCalledTimes(1);
  expect(onChangeValue).toHaveBeenCalledWith({
    markdown: "**after**",
    plainText: "after",
  });
});

it("publishes the pasted plain text when Android emits Markdown before text", () => {
  const onChangeValue = jest.fn();
  const view = render(
    <ComposerMarkdownInput
      accessibilityLabel="New chat composer"
      mentionIndicators={["/"]}
      onChangeValue={onChangeValue}
      placeholder="Message"
      search={async () => []}
      value=""
    />,
  );

  fireEvent(view.getByTestId("native-editor"), "changeMarkdown", "**pasted**");
  fireEvent(view.getByTestId("native-editor"), "changeText", "pasted");

  expect(onChangeValue).toHaveBeenLastCalledWith({
    markdown: "**pasted**",
    plainText: "pasted",
  });
});

it("filters suggestions and inserts the selected display name and URL", async () => {
  jest.useFakeTimers();
  const view = mountEditor();
  fireEvent(view.getByTestId("native-editor"), "changeMention", { indicator: "/", text: "rev" });
  await act(async () => {
    await jest.runAllTimersAsync();
  });
  expect(view.getByTestId("composer-input-layout")).toHaveStyle({ position: "relative" });
  expect(
    view.getByTestId("composer-suggestions-anchor", { includeHiddenElements: true }),
  ).toHaveStyle({ bottom: "100%", left: 0, position: "absolute", right: 0 });
  expect(view.queryByLabelText("Insert Tests")).toBeNull();
  expect(view.getByLabelText("Composer suggestions")).toHaveStyle({ width: "100%" });
  expect(view.getByTestId("composer-suggestions-scroll").props["nestedScrollEnabled"]).toBe(true);
  expect(view.queryByText("Built-in")).toBeNull();
  fireEvent.press(view.getByLabelText("Insert Review"));
  expect(mockEditor.insertMention).toHaveBeenCalledWith(
    "$review",
    "codewide-skill://%2Fdemo%2Freview",
  );
  expect(view.queryByLabelText("Composer suggestions")).toBeNull();
});

it("dismisses suggestions on blur, including a still scheduled search", async () => {
  jest.useFakeTimers();
  const view = mountEditor();
  fireEvent(view.getByTestId("native-editor"), "startMention", { indicator: "@" });
  fireEvent(view.getByTestId("native-editor"), "blur");
  await act(async () => {
    await jest.runAllTimersAsync();
  });
  expect(view.queryByLabelText("Composer suggestions")).toBeNull();
});

it("returns a large paste to the attachment owner without committing it to the draft", () => {
  const onChangeValue = jest.fn();
  const onLargePaste = jest.fn();
  const view = render(
    <ComposerMarkdownInput
      accessibilityLabel="Large paste composer"
      largePasteThreshold={10}
      mentionIndicators={["/"]}
      onChangeValue={onChangeValue}
      onLargePaste={onLargePaste}
      placeholder="Message"
      search={async () => []}
      value="before after"
    />,
  );
  fireEvent(view.getByTestId("native-editor"), "changeText", "before 01234567890after");
  expect(onChangeValue).not.toHaveBeenCalled();
  expect(onLargePaste).toHaveBeenCalledWith({ end: 7, start: 7, text: "01234567890" });
  expect(mockEditor.setValue).toHaveBeenCalledWith("before after");
  expect(mockEditor.setSelection).toHaveBeenCalledWith(7, 7);
});

it("keeps the resident composer editor mounted while a new chat restores its draft", () => {
  const editorProps: Parameters<typeof ComposerEditor>[0] = {
    attachments: [],
    composerInputRef: { current: null },
    composerScope: "server:first",
    draft: "First draft",
    draftSelectionRef: { current: { end: 0, start: 0 } },
    editingQueuedMessage: false,
    fileAttachmentEnabled: false,
    getStableTransferAccess: async () => {
      throw new Error("No attachment read expected");
    },
    getTransferAccess: undefined,
    handleComposerLargePaste: () => undefined,
    handleComposerTextChange: () => undefined,
    pastedAttachmentPending: false,
    pendingVoiceSelection: null,
    searchComposerSuggestions: async () => [],
    selectComposerMention: () => undefined,
    voiceBackend: "remote",
    voiceController: null,
    voicePhase: "idle",
    voiceResource: null,
  };
  const wrapper = (props: Parameters<typeof ComposerEditor>[0]) => <ComposerEditor {...props} />;
  const view = renderNative(wrapper(editorProps));
  const residentEditor = view.getByTestId("native-editor");
  const nextProps = {
    ...editorProps,
    composerInputRef: { current: null },
    composerScope: "server:second",
    draft: "Restored second draft",
  };
  view.rerender(wrapper(nextProps));
  expect(view.getByTestId("native-editor")).toBe(residentEditor);
  expect(mockEditor.setValue).toHaveBeenLastCalledWith("Restored second draft");
});

it("centres one composer line box on the bottom-aligned controls' centre line", () => {
  const view = renderNative(
    <ComposerEditor
      attachments={[]}
      composerInputRef={{ current: null }}
      composerScope="server:centre"
      draft=""
      draftSelectionRef={{ current: { end: 0, start: 0 } }}
      editingQueuedMessage={false}
      fileAttachmentEnabled={false}
      getStableTransferAccess={async () => {
        throw new Error("No attachment read expected");
      }}
      getTransferAccess={undefined}
      handleComposerLargePaste={() => undefined}
      handleComposerTextChange={() => undefined}
      pastedAttachmentPending={false}
      pendingVoiceSelection={null}
      searchComposerSuggestions={async () => []}
      selectComposerMention={() => undefined}
      voiceBackend="remote"
      voiceController={null}
      voicePhase="idle"
      voiceResource={null}
    />,
  );
  const editor = StyleSheet.flatten(view.getByTestId("native-editor").props["style"]);
  // The + / mic / send controls are touch-target squares aligned to the
  // composer's bottom; the editor's insets put one line box (the placeholder,
  // a single line, or the last line of a grown draft) on their centre line.
  expect(editor.lineHeight).toBe(typeScale.composerInput.lineHeight);
  expect(editor.paddingTop).toBeUndefined();
  expect(editor.paddingBottom).toBeUndefined();
  expect(Number(editor.paddingVertical) * 2 + Number(editor.lineHeight)).toBe(touchTarget);
});

function PasteSendHarness({
  onSend,
  scope,
}: {
  readonly onSend: (text: string) => void;
  readonly scope: string;
}) {
  const session = useComposerSession(scope, {
    attachments: [],
    plainText: "",
    preferences: TEST_COMPOSER_PREFERENCES,
  });
  return (
    <View>
      <ComposerMarkdownInput
        accessibilityLabel="Message"
        mentionIndicators={["/"]}
        onChangeValue={session.updateText}
        placeholder="Message"
        search={async () => []}
        value={useComposerValue(session, (state) => state.plainText)}
      />
      <Pressable
        accessibilityLabel="Send"
        accessibilityRole="button"
        disabled={useComposerValue(session, (state) => state.plainText.trim() === "")}
        onPress={() => {
          onSend(session.read().markdown);
          session.updateText({ markdown: "", plainText: "" });
        }}
      >
        <Text>Send</Text>
      </Pressable>
    </View>
  );
}

it("allows the same short link and text after Send and in another chat without editing a character", () => {
  const onSend = jest.fn();
  const message = "https://example.test/post?s=20 Объясни, что хотел сказать";
  const view = render(<PasteSendHarness onSend={onSend} scope="server:first" />);
  const editor = view.getByTestId("native-editor");

  for (const scope of ["server:first", "server:first", "server:second"]) {
    view.rerender(<PasteSendHarness onSend={onSend} scope={scope} />);
    expect(view.getByTestId("native-editor")).toBe(editor);
    fireEvent(editor, "changeText", message);
    fireEvent(editor, "changeMarkdown", message);
    expect(view.getByLabelText("Send")).toBeEnabled();
    fireEvent.press(view.getByLabelText("Send"));
    expect(view.getByLabelText("Send")).toBeDisabled();
  }
  expect(onSend.mock.calls.map(([text]) => text)).toEqual([message, message, message]);
});
