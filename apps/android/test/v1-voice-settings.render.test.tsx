import { fireEvent, render, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { VoiceAssistantSettings } from "../src/features/settings/VoiceAssistantSettings";
import { VoiceSettings } from "../src/features/settings/VoiceSettings";

// WHY: Node cannot host the external Compose runtime. Exercise the real voice settings and
// AppListRow adapter while replacing only the unavailable platform surface.
jest.mock("@expo/ui/jetpack-compose", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const {
    Pressable: NativePressable,
    Text: NativeText,
    View: NativeView,
  } = jest.requireActual<typeof import("react-native")>("react-native");
  const Slot = ({ children }: { readonly children?: ReactNode }) => (
    <NativeView>{children}</NativeView>
  );
  const ListItem = Object.assign(Slot, {
    HeadlineContent: Slot,
    LeadingContent: Slot,
    SupportingContent: Slot,
    TrailingContent: Slot,
  });
  const DropdownMenu = Object.assign(
    ({ children, expanded }: { readonly children?: ReactNode; readonly expanded: boolean }) => (
      <NativeView testID="agent-model-menu">{children}</NativeView>
    ),
    { Items: Slot, Trigger: Slot },
  );
  return {
    Button: NativePressable,
    CircularProgressIndicator: Slot,
    DropdownMenu,
    Host: Slot,
    Icon: Slot,
    ListItem,
    RNHostView: Slot,
    Row: Slot,
    Text: NativeText,
  };
});

const BACKGROUND_MODEL_PROPS = {
  backgroundModelCatalog: {
    connectionId: "server",
    models: [
      {
        defaultEffort: "high",
        efforts: ["high"],
        id: "gpt-default",
        isDefault: true,
        label: "GPT Default",
        supportsPersonality: false,
      },
      {
        defaultEffort: "high",
        efforts: ["high"],
        id: "gpt-background",
        isDefault: false,
        label: "GPT Background",
        supportsPersonality: false,
      },
    ],
    status: "ready" as const,
  },
  onRefreshBackgroundModels: async () => undefined,
  onSelectBackgroundModel: async () => undefined,
  selectedBackgroundEffort: "high",
  selectedBackgroundModel: null,
};

it("selects a ChatGPT voice and previews the selected GPT Live voice once", async () => {
  const select = jest.fn(async () => undefined);
  const previewCompletion = Promise.withResolvers<void>();
  const preview = jest.fn(() => previewCompletion.promise);
  const view = render(<VoiceSettings onPreview={preview} onSelect={select} selectedVoice="cove" />);

  expect(view.getByRole("radio", { checked: true, name: "Select Cove voice" })).toBeTruthy();
  expect(view.getByText("Composed and direct")).toBeTruthy();
  expect(view.getByRole("button", { name: "Play Cove voice sample" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Play Juniper voice sample" })).toBeNull();
  expect(view.queryByText("Play sample")).toBeNull();
  fireEvent.press(view.getByRole("radio", { name: "Select Juniper voice" }));
  await waitFor(() => {
    expect(select).toHaveBeenCalledWith("juniper");
  });
  await waitFor(() => {
    expect(preview).toHaveBeenCalledWith("juniper");
  });

  view.rerender(<VoiceSettings onPreview={preview} onSelect={select} selectedVoice="juniper" />);
  const sample = view.getByRole("button", { name: "Play Juniper voice sample" });
  expect(view.queryByRole("button", { name: "Play Cove voice sample" })).toBeNull();
  fireEvent.press(sample);
  fireEvent.press(sample);
  expect(preview).toHaveBeenCalledTimes(1);
  expect(sample.props["accessibilityState"]).toMatchObject({ busy: true, disabled: true });

  previewCompletion.resolve();
  await waitFor(() => {
    expect(
      view.getByRole("button", { name: "Play Juniper voice sample" }).props["accessibilityState"],
    ).toMatchObject({ busy: false, disabled: false });
  });
});

it("surfaces preview failure without changing the selected voice", async () => {
  const view = render(
    <VoiceSettings
      onPreview={async () => {
        throw new Error("transport failed");
      }}
      onSelect={async () => undefined}
      selectedVoice="spruce"
    />,
  );

  fireEvent.press(view.getByRole("radio", { checked: true, name: "Select Spruce voice" }));
  await waitFor(() => {
    expect(view.getByText("Could not play this voice sample.")).toBeTruthy();
  });
  expect(view.getByRole("radio", { checked: true, name: "Select Spruce voice" })).toBeTruthy();
});

it("surfaces the Companion API-key requirement without waiting for a generic timeout", async () => {
  const view = render(
    <VoiceSettings
      onPreview={async () => {
        throw new Error("realtime conversation requires API key auth");
      }}
      onSelect={async () => undefined}
      selectedVoice="cove"
    />,
  );

  fireEvent.press(view.getByRole("button", { name: "Play Cove voice sample" }));
  await waitFor(() => {
    expect(
      view.getByText("Voice samples require OpenAI API key authentication on Companion."),
    ).toBeTruthy();
  });
});

it("saves one unlabeled personality without changing the synthesized voice", async () => {
  const selectVoice = jest.fn(async () => undefined);
  const previewVoice = jest.fn(async () => undefined);
  const savePersonality = jest.fn(async () => undefined);
  const view = render(
    <VoiceAssistantSettings
      {...BACKGROUND_MODEL_PROPS}
      onEnrollPersonalVoice={async () => undefined}
      onPreviewVoice={previewVoice}
      onSavePersonality={savePersonality}
      onSelectOrbStyle={async () => undefined}
      onSelectVoice={selectVoice}
      onSetPersonalVoiceFilterEnabled={async () => undefined}
      personality={{ character: "", communicationStyle: "", rules: "" }}
      personalVoiceFilterEnabled={false}
      personalVoiceProfileAvailable={false}
      selectedOrbStyle="nebula"
      selectedVoice="cove"
    />,
  );

  const saveButton = view.getByRole("button", { name: "Save Voice Assistant personality" });
  expect(saveButton).toHaveStyle({ alignSelf: "stretch" });
  expect(saveButton.props["accessibilityState"]).toMatchObject({
    disabled: true,
  });
  expect(view.queryByText("Character")).toBeNull();
  expect(view.queryByText("Communication style")).toBeNull();
  expect(view.queryByText("Rules")).toBeNull();
  fireEvent.changeText(view.getByLabelText("Voice Assistant personality"), "  Calm and candid  ");
  fireEvent.press(view.getByRole("button", { name: "Save Voice Assistant personality" }));

  await waitFor(() => {
    expect(savePersonality).toHaveBeenCalledWith({
      character: "Calm and candid",
      communicationStyle: "",
      rules: "",
    });
  });
  expect(selectVoice).not.toHaveBeenCalled();
  expect(previewVoice).not.toHaveBeenCalled();
  expect(
    view.getByText("Personality saved. It will apply the next time Voice Assistant starts."),
  ).toBeTruthy();
});

it("opens the ordinary model and thinking picker from one compact Agent model row", async () => {
  const selectBackgroundModel = jest.fn(async () => undefined);
  const refresh = jest.fn(async () => undefined);
  const view = render(
    <VoiceAssistantSettings
      {...BACKGROUND_MODEL_PROPS}
      onEnrollPersonalVoice={async () => undefined}
      onPreviewVoice={async () => undefined}
      onRefreshBackgroundModels={refresh}
      onSavePersonality={async () => undefined}
      onSelectBackgroundModel={selectBackgroundModel}
      onSelectOrbStyle={async () => undefined}
      onSelectVoice={async () => undefined}
      onSetPersonalVoiceFilterEnabled={async () => undefined}
      personality={{ character: "", communicationStyle: "", rules: "" }}
      personalVoiceFilterEnabled={false}
      personalVoiceProfileAvailable={false}
      selectedBackgroundModel="gpt-default"
      selectedOrbStyle="nebula"
      selectedVoice="cove"
    />,
  );

  expect(view.getByText("Agent model")).toBeTruthy();
  expect(view.getByText("GPT Default · High")).toBeTruthy();
  expect(view.queryByText("Refresh available models")).toBeNull();
  fireEvent.press(view.getByRole("button", { name: "Agent model: GPT Default · High" }));
  expect(refresh).toHaveBeenCalledTimes(1);
  fireEvent.press(view.getByRole("button", { name: "Choose model, GPT Default" }));
  fireEvent.press(view.getByRole("button", { name: "GPT Background" }));
  fireEvent.press(view.getByRole("button", { name: "Apply model settings" }));

  await waitFor(() => {
    expect(selectBackgroundModel).toHaveBeenCalledWith({
      effort: "high",
      model: "gpt-background",
    });
  });
});

it("keeps an unsaved personality draft visible when persistence fails", async () => {
  const view = render(
    <VoiceAssistantSettings
      {...BACKGROUND_MODEL_PROPS}
      onEnrollPersonalVoice={async () => undefined}
      onPreviewVoice={async () => undefined}
      onSavePersonality={async () => {
        throw new Error("disk unavailable");
      }}
      onSelectOrbStyle={async () => undefined}
      onSelectVoice={async () => undefined}
      onSetPersonalVoiceFilterEnabled={async () => undefined}
      personality={{ character: "", communicationStyle: "", rules: "" }}
      personalVoiceFilterEnabled={false}
      personalVoiceProfileAvailable={false}
      selectedOrbStyle="nebula"
      selectedVoice="cove"
    />,
  );

  fireEvent.changeText(
    view.getByLabelText("Voice Assistant personality"),
    "Never pretend certainty",
  );
  fireEvent.press(view.getByRole("button", { name: "Save Voice Assistant personality" }));

  await waitFor(() => {
    expect(view.getByText("Could not save the Voice Assistant personality.")).toBeTruthy();
  });
  expect(view.getByDisplayValue("Never pretend certainty")).toBeTruthy();
});

it("shows deterministic orb previews and switches only the visual preference", async () => {
  const selectOrbStyle = jest.fn(async () => undefined);
  const selectVoice = jest.fn(async () => undefined);
  const savePersonality = jest.fn(async () => undefined);
  const view = render(
    <VoiceAssistantSettings
      {...BACKGROUND_MODEL_PROPS}
      onEnrollPersonalVoice={async () => undefined}
      onPreviewVoice={async () => undefined}
      onSavePersonality={savePersonality}
      onSelectOrbStyle={selectOrbStyle}
      onSelectVoice={selectVoice}
      onSetPersonalVoiceFilterEnabled={async () => undefined}
      personality={{ character: "", communicationStyle: "", rules: "" }}
      personalVoiceFilterEnabled={false}
      personalVoiceProfileAvailable={false}
      selectedOrbStyle="nebula"
      selectedVoice="cove"
    />,
  );

  expect(
    view.getByRole("radio", { checked: true, name: "Use Nebula Voice Assistant orb" }),
  ).toBeTruthy();
  expect(view.getByText("◉  Nebula")).toBeTruthy();
  expect(view.getByText("·••·  Particles")).toBeTruthy();
  expect(
    view
      .getAllByRole("radio")
      .map((row) => row.props["accessibilityLabel"])
      .filter((label) => label.endsWith(" Voice Assistant orb")),
  ).toEqual(["Use Particles Voice Assistant orb", "Use Nebula Voice Assistant orb"]);

  fireEvent.press(view.getByRole("radio", { name: "Use Particles Voice Assistant orb" }));

  await waitFor(() => {
    expect(selectOrbStyle).toHaveBeenCalledWith("particles");
  });
  expect(selectVoice).not.toHaveBeenCalled();
  expect(savePersonality).not.toHaveBeenCalled();
});

it("omits audio input and labels microphone filtering as experimental", () => {
  const view = render(
    <VoiceAssistantSettings
      {...BACKGROUND_MODEL_PROPS}
      onEnrollPersonalVoice={async () => undefined}
      onPreviewVoice={async () => undefined}
      onSavePersonality={async () => undefined}
      onSelectOrbStyle={async () => undefined}
      onSelectVoice={async () => undefined}
      onSetPersonalVoiceFilterEnabled={async () => undefined}
      personality={{ character: "", communicationStyle: "", rules: "" }}
      personalVoiceFilterEnabled={false}
      personalVoiceProfileAvailable={false}
      selectedOrbStyle="nebula"
      selectedVoice="cove"
    />,
  );

  expect(view.queryByText("Audio input")).toBeNull();
  expect(view.getByText("Microphone filtering (Experimental)")).toBeTruthy();
});

it("records and enables the experimental personal voice filter explicitly", async () => {
  const enroll = jest.fn(async () => undefined);
  const setEnabled = jest.fn(async () => undefined);
  const baseProps = {
    ...BACKGROUND_MODEL_PROPS,
    onEnrollPersonalVoice: enroll,
    onPreviewVoice: async () => undefined,
    onSavePersonality: async () => undefined,
    onSelectOrbStyle: async () => undefined,
    onSelectVoice: async () => undefined,
    onSetPersonalVoiceFilterEnabled: setEnabled,
    personality: { character: "", communicationStyle: "", rules: "" },
    personalVoiceFilterEnabled: false,
    selectedOrbStyle: "nebula" as const,
    selectedVoice: "cove" as const,
  };
  const view = render(
    <VoiceAssistantSettings {...baseProps} personalVoiceProfileAvailable={false} />,
  );

  const disabledFilter = view.getByTestId("personal-voice-filter-switch");
  expect(disabledFilter).toBeDisabled();
  fireEvent.press(view.getByRole("button", { name: "Record personal voice profile" }));
  await waitFor(() => {
    expect(enroll).toHaveBeenCalledTimes(1);
  });

  view.rerender(<VoiceAssistantSettings {...baseProps} personalVoiceProfileAvailable={true} />);
  const enabledFilter = view.getByTestId("personal-voice-filter-switch");
  fireEvent(enabledFilter, "valueChange", true);
  await waitFor(() => {
    expect(setEnabled).toHaveBeenCalledWith(true);
  });
  expect(view.getByText(/opens new local voice segments optimistically/iu)).toBeTruthy();
});
