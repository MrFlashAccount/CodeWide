import type { composerTextKind } from "./composerSession";
import type { StoredDraftAttachment } from "../../data/thread-ui-state-types";
import type { VoiceInputRow } from "../../data/workspace-resource-database";
import type { QueuedComposerEdit } from "./composerTypes";
import type { ComposerSendPreference } from "./deliveryMode";
/** Primary and alternate activation dispatch only to their existing command owners. */
export type ComposerDeliveryCapabilities = {
  attachments: StoredDraftAttachment[];
  cancelQueuedComposerEdit: () => void;
  clearComposerText: () => void;
  composerScope: string;
  continuation: {
    readonly activate: () => void;
    readonly disabled: boolean;
    readonly label: "Resume goal" | "Continue response";
  } | null;
  currentTurnId: string | null;
  discardVoice: () => Promise<void>;
  draftKind: ReturnType<typeof composerTextKind>;
  finishVoice: (sendAfter: boolean, preference?: ComposerSendPreference) => Promise<void>;
  goalSubmissionActive: boolean;
  onEditQueued:
    | ((commandId: string, text: string, attachments: StoredDraftAttachment[]) => Promise<void>)
    | undefined;
  onInterrupt: ((turnId: string) => Promise<void>) | undefined;
  pastedAttachmentPending: boolean;
  pauseGoalBeforeInterrupt: (() => Promise<void>) | undefined;
  queuedComposerEdit: QueuedComposerEdit | null;
  queuedComposerEditBusy: boolean;
  saveQueuedComposerEdit: () => void;
  send: (textOverride?: string, preference?: ComposerSendPreference) => Promise<void>;
  /** Whether the scope can send at all; a hosted draft cannot until its project is chosen. */
  sendAvailable: boolean;
  threadLifecycleActive: boolean;
  uploadsBlockSend: boolean;
  voiceError: string | null;
  voicePhase: VoiceInputRow["phase"];
  voiceRetryAvailable: boolean;
};
