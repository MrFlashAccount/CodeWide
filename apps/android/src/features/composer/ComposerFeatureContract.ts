import type { ThreadCatalogControls } from "../../data/threadCatalogControls";
import type { Personality } from "@codewide/codex-protocol/v0.155.1";
import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";
import type { Observable } from "@legendapp/state";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import type { View } from "react-native";
import type { GetTransferAccess } from "../../data/private-transfer";
import type { StoredDraftAttachment } from "../../data/thread-ui-state-types";
import type { LoadTurnControls } from "../../data/turn-controls-types";
import type { DraftSelection } from "../../data/voice-draft";
import type { VoiceInputController } from "../../data/voice-input-controller";
import type {
  VoiceInputRow,
  WorkspaceResourceDatabase,
} from "../../data/workspace-resource-database";
import type { LargePasteEvent } from "../../native/large-paste";
import type { ActionMenuItem } from "../../ui/ActionMenu";
import type { ModelSettingsChoice } from "../../ui/TurnControlMenus.types";
import type { GoalDialogProps } from "../goal/goalDialogContract";
import type {
  ComposerAccessoryAction,
  ComposerMenuPage,
  QueuedComposerEdit,
} from "./composerTypes";
import type { ComposerSendPreference } from "./deliveryMode";
import type { ComposerMarkdownInputHandle } from "./input/ComposerMarkdownInput.types";
import type { ComposerMention } from "./input/composer-mentions";
import type { ComposerSessionBinding, ComposerTextSnapshot } from "./composerSession";
import type { ComposerControlsState } from "./settings/controlsOverlay";

/** Capabilities and state required by the complete V1 composer surface. */
export type ComposerFeatureProps = {
  activatePrimaryAction: () => void;
  anchoredComposerActions: ActionMenuItem[];
  applyModelSettings: (choice: ModelSettingsChoice) => void;
  attachments: StoredDraftAttachment[];
  cancelQueuedComposerEdit: () => void;
  catalogControls?: ThreadCatalogControls | null;
  closeGoalAttachment: () => void;
  closeQuickControlMenu: (_scope: "model-menu" | "permissions-menu") => undefined;
  composerDiscardEnabled: boolean;
  composerInputRef: { current: ComposerMarkdownInputHandle | null };
  composerScope: string;
  composerTrayVisible: boolean;
  composerUploadScope: string;
  controlError: string | null;
  /** The settings owner's state; `null` on a read-only surface. */
  controls$: Observable<ComposerControlsState> | null;
  controlsResourceId: string | null;
  currentTurnId: string | null;
  cwd: string;
  deliveryActions: ActionMenuItem[];
  detailCursor?: number;
  discardComposer: () => void;
  dismissComposerKeyboardForOverlay: () => void;
  draftConnectionId: string | null;
  draftSelectionRef: { current: DraftSelection };
  draftSession: Pick<ComposerSessionBinding, "read" | "subscribe">;
  draftThreadId: string | null;
  editingQueuedMessage: boolean;
  fileAttachmentEnabled: boolean;
  finishVoice: (sendAfter: boolean, preference?: ComposerSendPreference) => Promise<void>;
  getStableTransferAccess: GetTransferAccess;
  getTransferAccess: GetTransferAccess | undefined;
  goalAttachmentVisible: boolean;
  handleAnchoredComposerAction: (id: string) => void;
  handleComposerLargePaste: (event: LargePasteEvent) => void;
  handleComposerTextChange: (next: ComposerTextSnapshot) => void;
  handleDeliveryAction: (id: string) => void;
  leadingContextChips?: ReactNode;
  microphoneAccess: { allowCapture: () => boolean; granted: boolean };
  microphoneButtonRef: RefObject<View | null>;
  newChat: boolean;
  onLoadControls: LoadTurnControls | undefined;
  onSetGoal: GoalDialogProps["onSet"] | undefined;
  openAccessoryAction: (action: ComposerAccessoryAction) => void;
  openControls: (initialPage: ComposerMenuPage) => void;
  openQuickControlMenu: (_scope: "model-menu" | "permissions-menu") => void;
  pastedAttachmentPending: boolean;
  pendingVoiceSelection: { end: number; start: number } | null;
  questionReplyActive?: boolean;
  queuedComposerEdit: QueuedComposerEdit | null;
  queuedComposerEditBusy: boolean;
  queuedComposerEditError: string | null;
  readOnly: boolean;
  remoteThread: Thread | null | undefined;
  removeComposerAttachment: (attachmentId: string) => void;
  restoringDraft?: boolean;
  resumeAction: "Resume goal" | "Continue response" | null;
  retryVoice: () => Promise<void>;
  searchComposerSuggestions: (query: {
    readonly indicator: "/" | "@";
    readonly text: string;
  }) => Promise<ComposerMention[]>;
  selectComposerMention: (mention: ComposerMention) => void;
  selectedEffort: string | null;
  selectedModel: string | null;
  selectedPermissions: string | null;
  selectedPersonality: Personality | null;
  selectedServiceTier: string | null | undefined;
  selectEffort: (effort: string) => void;
  selectModel: (model: string, effort: string | null) => void;
  selectPermissions: (permissions: string | null) => void;
  selectServiceTier: (serviceTier: string) => void;
  sendDisabled: boolean;
  setComposerTrayVisible: Dispatch<SetStateAction<boolean>>;
  setSelectedPersonality: (value: Personality | null) => void;
  skillsEnabled: boolean;
  steerComposer: () => void;
  stopAction: "goalAndResponse" | "response" | null;
  terminalEnabled: boolean;
  threadLifecycleActive: boolean;
  toggleVoice: () => Promise<void>;
  toolContextChips: ReactNode;
  useAnchoredComposerMenu: boolean;
  voiceBackend: "android" | "remote";
  voiceController: VoiceInputController | null;
  voiceDisabled: boolean;
  voiceError: string | null;
  voicePhase: "idle" | "starting" | "recording" | "finishing";
  voiceResource: VoiceInputRow | null;
  voiceRetryAvailable: boolean;
  workspaceResources: WorkspaceResourceDatabase | null;
};
