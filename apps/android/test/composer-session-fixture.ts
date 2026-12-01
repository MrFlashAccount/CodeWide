import type {
  ComposerSessionBinding,
  ComposerSessionOwner,
  ComposerSessionSnapshot,
} from "../src/features/composer/composerSession";
import type {
  StoredComposerPreferences,
  StoredDraftAttachment,
} from "../src/data/thread-ui-state-types";

export const TEST_COMPOSER_PREFERENCES: StoredComposerPreferences = {
  effort: null,
  model: null,
  permissions: null,
  personality: null,
  sendMode: "start",
  serviceTier: undefined,
  skillPaths: [],
};

export function composerSessionFixture(
  plainText: string,
  preferences: StoredComposerPreferences = TEST_COMPOSER_PREFERENCES,
): ComposerSessionBinding {
  let current: ComposerSessionSnapshot = {
    attachments: [],
    markdown: plainText,
    plainText,
    preferences,
  };
  const listeners = new Set<() => void>();
  const publish = (next: ComposerSessionSnapshot) => {
    current = next;
    for (const listener of listeners) listener();
  };
  const owner: ComposerSessionOwner = {
    read: () => current,
    updateAttachments: (attachments: StoredDraftAttachment[]) => {
      publish({ ...current, attachments });
    },
    updatePreferences: (apply) => {
      publish({ ...current, preferences: apply(current.preferences) });
    },
    updateText: (text) => {
      publish({ ...current, ...text });
    },
  };
  return {
    ...owner,
    capture: () => owner,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
