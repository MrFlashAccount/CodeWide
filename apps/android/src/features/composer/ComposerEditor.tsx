import { useComposerValue } from "./composerSession";
import { MAX_TURN_ATTACHMENTS } from "@codewide/sync-client";
import { PrivateImageAccessProvider } from "../../rendering/use-private-image-uri";
import { AUTO_ATTACH_PASTE_MIN_CHARS } from "./attachments/largePasteCapture";
import { styles } from "./ComposerEditor.styles";
import type { ComposerFeatureProps } from "./ComposerFeatureContract";
import { ComposerMarkdownInput } from "./input/ComposerMarkdownInput";
import { VoiceCaptureStatus } from "./voice/VoiceCaptureStatus";

type Props = Pick<
  ComposerFeatureProps,
  | "voicePhase"
  | "composerScope"
  | "getTransferAccess"
  | "getStableTransferAccess"
  | "composerInputRef"
  | "fileAttachmentEnabled"
  | "pastedAttachmentPending"
  | "attachments"
  | "handleComposerLargePaste"
  | "handleComposerTextChange"
  | "draftSelectionRef"
  | "pendingVoiceSelection"
  | "voiceController"
  | "searchComposerSuggestions"
  | "selectComposerMention"
  | "questionReplyActive"
  | "editingQueuedMessage"
  | "voiceBackend"
  | "voiceResource"
> & { draft: string };

type SessionEditorProps = Omit<Props, "draft"> & Pick<ComposerFeatureProps, "draftSession">;

/** Subscribes only the editor to text as it changes within the same draft. */
export function SessionComposerEditor(props: SessionEditorProps): React.JSX.Element {
  const { draftSession, ...editor } = props;
  const draft = useComposerValue(draftSession, (state) => state.plainText);
  return <ComposerEditor {...editor} draft={draft} />;
}

export function ComposerEditor({
  attachments,
  composerInputRef,
  composerScope,
  draft,
  draftSelectionRef,
  editingQueuedMessage,
  fileAttachmentEnabled,
  getStableTransferAccess,
  getTransferAccess,
  handleComposerLargePaste,
  handleComposerTextChange,
  pastedAttachmentPending,
  pendingVoiceSelection,
  questionReplyActive,
  searchComposerSuggestions,
  selectComposerMention,
  voiceBackend,
  voiceController,
  voicePhase,
  voiceResource,
}: Props) {
  return voicePhase === "idle" || voicePhase === "starting" ? (
    <PrivateImageAccessProvider
      scope={`${composerScope}:skill-suggestions`}
      {...(getTransferAccess === undefined ? {} : { getAccess: getStableTransferAccess })}
    >
      <ComposerMarkdownInput
        accessibilityLabel="Message the agent"
        ref={composerInputRef}
        {...(fileAttachmentEnabled &&
        !pastedAttachmentPending &&
        attachments.length < MAX_TURN_ATTACHMENTS
          ? {
              largePasteThreshold: AUTO_ATTACH_PASTE_MIN_CHARS,
              onLargePaste: handleComposerLargePaste,
            }
          : {})}
        onChangeValue={handleComposerTextChange}
        onSelectionChange={(selection) => {
          draftSelectionRef.current = selection;
          if (
            pendingVoiceSelection !== null &&
            pendingVoiceSelection.start === selection.start &&
            pendingVoiceSelection.end === selection.end
          ) {
            voiceController?.clearPendingSelection(composerScope);
          }
        }}
        value={draft}
        {...(pendingVoiceSelection === null ? {} : { selection: pendingVoiceSelection })}
        mentionIndicators={["/"]}
        search={searchComposerSuggestions}
        {...(getTransferAccess === undefined ? {} : { getTransferAccess: getStableTransferAccess })}
        onSelectMention={selectComposerMention}
        placeholder={
          editingQueuedMessage
            ? "Edit queued message…"
            : questionReplyActive === true
              ? "Ответить на вопрос…"
              : "Message the agent…"
        }
        style={styles.composerInput}
      />
    </PrivateImageAccessProvider>
  ) : (
    <VoiceCaptureStatus
      backend={voiceBackend}
      controller={voiceController}
      phase={voicePhase}
      scope={composerScope}
      startedAt={voiceResource?.updatedAt ?? 0}
    />
  );
}
