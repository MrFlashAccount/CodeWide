import { useComposerDeliveryActions, useComposerSubmission } from "./submission";
import { useVoiceBinding } from "./voice";
/** Composes the existing ComposerDelivery owners without adding state or lifecycle policy. */
export function useComposerDelivery({
  attachments,
  cancelQueuedComposerEdit,
  captureControlsResource,
  captureDraftMutations,
  capturePreferenceUpdate,
  clearComposerText,
  clearContentReviewAttachmentId,
  composerInputRef,
  composerScope,
  composerSession,
  composerUploadScope,
  contentReviewAttachmentId,
  continuation,
  conversationOwner,
  currentTurnId,
  draftConnectionId,
  draftKind,
  draftSelectionRef,
  draftThreadId,
  goalSubmission,
  onEditQueued,
  onInterrupt,
  onListQueue,
  onSend,
  onStartVoiceTranscription,
  pastedAttachmentPending,
  pastedAttachmentPendingRef,
  pauseGoalBeforeInterrupt,
  queuedComposerEdit,
  queuedComposerEditBusy,
  remoteThread,
  saveDraft,
  saveDraftAttachments,
  saveQueuedComposerEdit,
  selectedEffort,
  selectedModel,
  selectedPermissions,
  selectedPersonality,
  selectedServiceTier,
  threadLifecycleActive,
  uploadsBlockSend,
  voiceController,
  voiceError,
  voicePhase,
  voiceRetryAvailable,
}: {
  attachments: Parameters<typeof useComposerDeliveryActions>[0]["attachments"];
  cancelQueuedComposerEdit: Parameters<
    typeof useComposerDeliveryActions
  >[0]["cancelQueuedComposerEdit"];
  captureControlsResource: Parameters<typeof useComposerSubmission>[0]["captureControlsResource"];
  captureDraftMutations: Parameters<typeof useVoiceBinding>[0]["captureDraftMutations"];
  capturePreferenceUpdate: Parameters<typeof useComposerSubmission>[0]["capturePreferenceUpdate"];
  clearComposerText: Parameters<typeof useComposerDeliveryActions>[0]["clearComposerText"];
  clearContentReviewAttachmentId: Parameters<
    typeof useComposerSubmission
  >[0]["clearContentReviewAttachmentId"];
  composerInputRef: Parameters<typeof useComposerSubmission>[0]["composerInputRef"];
  composerScope: Parameters<typeof useVoiceBinding>[0]["composerScope"];
  composerSession: Parameters<typeof useComposerSubmission>[0]["composerSession"];
  composerUploadScope: Parameters<typeof useComposerSubmission>[0]["composerUploadScope"];
  contentReviewAttachmentId: Parameters<
    typeof useComposerSubmission
  >[0]["contentReviewAttachmentId"];
  continuation: Parameters<typeof useComposerDeliveryActions>[0]["continuation"];
  conversationOwner: Parameters<typeof useComposerSubmission>[0]["conversationOwner"];
  currentTurnId: Parameters<typeof useComposerDeliveryActions>[0]["currentTurnId"];
  draftConnectionId: Parameters<typeof useComposerSubmission>[0]["draftConnectionId"];
  draftKind: Parameters<typeof useComposerDeliveryActions>[0]["draftKind"];
  draftSelectionRef: Parameters<typeof useVoiceBinding>[0]["draftSelectionRef"];
  draftThreadId: Parameters<typeof useComposerSubmission>[0]["draftThreadId"];
  goalSubmission: Parameters<typeof useComposerSubmission>[0]["goalSubmission"];
  onEditQueued: Parameters<typeof useComposerDeliveryActions>[0]["onEditQueued"];
  onInterrupt: Parameters<typeof useComposerDeliveryActions>[0]["onInterrupt"];
  onListQueue: Parameters<typeof useComposerSubmission>[0]["onListQueue"];
  onSend: Parameters<typeof useComposerSubmission>[0]["onSend"];
  onStartVoiceTranscription: Parameters<typeof useVoiceBinding>[0]["onStartVoiceTranscription"];
  pastedAttachmentPending: Parameters<
    typeof useComposerDeliveryActions
  >[0]["pastedAttachmentPending"];
  pastedAttachmentPendingRef: Parameters<
    typeof useComposerSubmission
  >[0]["pastedAttachmentPendingRef"];
  pauseGoalBeforeInterrupt: Parameters<
    typeof useComposerDeliveryActions
  >[0]["pauseGoalBeforeInterrupt"];
  queuedComposerEdit: Parameters<typeof useComposerDeliveryActions>[0]["queuedComposerEdit"];
  queuedComposerEditBusy: Parameters<
    typeof useComposerDeliveryActions
  >[0]["queuedComposerEditBusy"];
  remoteThread: Parameters<typeof useVoiceBinding>[0]["remoteThread"];
  saveDraft: Parameters<typeof useComposerSubmission>[0]["saveDraft"];
  saveDraftAttachments: Parameters<typeof useComposerSubmission>[0]["saveDraftAttachments"];
  saveQueuedComposerEdit: Parameters<
    typeof useComposerDeliveryActions
  >[0]["saveQueuedComposerEdit"];
  selectedEffort: Parameters<typeof useComposerSubmission>[0]["selectedEffort"];
  selectedModel: Parameters<typeof useComposerSubmission>[0]["selectedModel"];
  selectedPermissions: Parameters<typeof useComposerSubmission>[0]["selectedPermissions"];
  selectedPersonality: Parameters<typeof useComposerSubmission>[0]["selectedPersonality"];
  selectedServiceTier: Parameters<typeof useComposerSubmission>[0]["selectedServiceTier"];
  threadLifecycleActive: Parameters<typeof useComposerDeliveryActions>[0]["threadLifecycleActive"];
  uploadsBlockSend: Parameters<typeof useComposerDeliveryActions>[0]["uploadsBlockSend"];
  voiceController: Parameters<typeof useVoiceBinding>[0]["voiceController"];
  voiceError: Parameters<typeof useComposerDeliveryActions>[0]["voiceError"];
  voicePhase: Parameters<typeof useComposerDeliveryActions>[0]["voicePhase"];
  voiceRetryAvailable: Parameters<typeof useComposerDeliveryActions>[0]["voiceRetryAvailable"];
}) {
  const { captureSend, send } = useComposerSubmission({
    captureControlsResource,
    captureDraftMutations,
    capturePreferenceUpdate,
    clearContentReviewAttachmentId,
    composerInputRef,
    composerScope,
    composerSession,
    composerUploadScope,
    contentReviewAttachmentId,
    conversationOwner,
    currentTurnId,
    draftConnectionId,
    draftThreadId,
    goalSubmission,
    onListQueue,
    onSend,
    pastedAttachmentPendingRef,
    queuedComposerEdit,
    saveDraft,
    saveDraftAttachments,
    selectedEffort,
    selectedModel,
    selectedPermissions,
    selectedPersonality,
    selectedServiceTier,
    threadLifecycleActive,
  });
  const { discardVoice, finishVoice, microphoneAccess, retryVoice, toggleVoice } = useVoiceBinding({
    captureDraftMutations,
    captureSend,
    composerScope,
    composerSession,
    draftSelectionRef,
    onStartVoiceTranscription,
    remoteThread,
    voiceController,
  });
  const {
    activatePrimaryAction,
    composerDiscardEnabled,
    deliveryActions,
    discardComposer,
    editingQueuedMessage,
    handleDeliveryAction,
    resumeAction,
    sendDisabled,
    steerComposer,
    stopAction,
  } = useComposerDeliveryActions({
    attachments,
    cancelQueuedComposerEdit,
    clearComposerText,
    composerScope: composerUploadScope,
    continuation,
    currentTurnId,
    discardVoice,
    draftKind,
    finishVoice,
    goalSubmissionActive: goalSubmission !== null,
    onEditQueued,
    onInterrupt,
    pastedAttachmentPending,
    pauseGoalBeforeInterrupt,
    queuedComposerEdit,
    queuedComposerEditBusy,
    saveQueuedComposerEdit,
    send,
    sendAvailable: onSend !== undefined,
    threadLifecycleActive,
    uploadsBlockSend,
    voiceError,
    voicePhase,
    voiceRetryAvailable,
  });
  return {
    activatePrimaryAction,
    composerDiscardEnabled,
    deliveryActions,
    discardComposer,
    editingQueuedMessage,
    finishVoice,
    handleDeliveryAction,
    microphoneAccess,
    resumeAction,
    retryVoice,
    sendDisabled,
    steerComposer,
    stopAction,
    toggleVoice,
  };
}
