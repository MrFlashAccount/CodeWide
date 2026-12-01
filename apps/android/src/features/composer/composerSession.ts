import { sameComposerAttachments, sameComposerPreferences } from "../../data/threadUiStateEquality";
import type {
  StoredComposerPreferences,
  StoredDraftAttachment,
  ThreadUiStateRow,
} from "../../data/thread-ui-state-types";
import type { Observable } from "@legendapp/state";
import { useSyncExternalStore } from "react";
import { useEvent } from "../../react/useEvent";
import { useConversationState } from "../../ui/use-conversation-scope";

/** Text representations emitted together by the resident composer editor. */
export type ComposerTextSnapshot = {
  readonly markdown: string;
  readonly plainText: string;
};

/** Complete live composer state for one normal-draft or queue-edit scope. */
export type ComposerSessionSnapshot = ComposerTextSnapshot & {
  readonly attachments: StoredDraftAttachment[];
  readonly preferences: StoredComposerPreferences;
};

type ProjectedComposerState = {
  readonly attachments: StoredDraftAttachment[];
  readonly plainText: string;
  readonly preferences: StoredComposerPreferences;
};

type ComposerSessionState = ComposerSessionSnapshot & {
  readonly projected: ProjectedComposerState;
};

class ComposerSessionModel {
  private state: ComposerSessionState;
  private projectedSource: ComposerSessionSource;
  private persistedRow$: Observable<ThreadUiStateRow | null> | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(projection: ProjectedComposerState) {
    this.state = createSession(projection);
    this.projectedSource = this.source(undefined);
  }

  readonly read = (): ComposerSessionSnapshot => this.state;

  // A new source makes memoized leaves read a changed render projection immediately.
  // Local edits keep the source and notify only selectors whose value has changed.
  project(
    projection: ProjectedComposerState,
    row$: Observable<ThreadUiStateRow | null> | undefined,
  ): ComposerSessionSource {
    const previous = this.state;
    const plainText = row$?.peek()?.draftText ?? projection.plainText;
    this.state = reconcileSession(
      previous,
      plainText === projection.plainText ? projection : { ...projection, plainText },
    );
    if (this.persistedRow$ !== row$ || projectionChanged(previous, this.state)) {
      this.persistedRow$ = row$;
      this.projectedSource = this.source(row$);
    }
    return this.projectedSource;
  }

  private source(row$: Observable<ThreadUiStateRow | null> | undefined): ComposerSessionSource {
    let count = 0;
    let disconnect: (() => void) | undefined;
    const sync = () => {
      const plainText = row$?.peek()?.draftText;
      const previous = this.state;
      if (plainText === undefined || previous.projected.plainText === plainText) {
        return;
      }
      this.state = reconcileSession(previous, { ...previous.projected, plainText });
      if (this.state.plainText !== previous.plainText) {
        this.notifySubscribers();
      }
    };
    return {
      read: () => this.state,
      subscribe: (listener) => {
        this.listeners.add(listener);
        count += 1;
        if (count === 1) {
          disconnect = row$?.onChange(sync);
          sync();
        }
        return () => {
          this.listeners.delete(listener);
          count -= 1;
          if (count === 0) {
            disconnect?.();
          }
        };
      },
    };
  }

  updateAttachments(attachments: StoredDraftAttachment[]): void {
    if (sameComposerAttachments(this.state.attachments, attachments)) {
      return;
    }
    this.state = { ...this.state, attachments };
    this.notifySubscribers();
  }

  updatePreferences(
    apply: (current: StoredComposerPreferences) => StoredComposerPreferences,
  ): void {
    const preferences = apply(this.state.preferences);
    if (sameComposerPreferences(this.state.preferences, preferences)) {
      return;
    }
    this.state = { ...this.state, preferences };
    this.notifySubscribers();
  }

  updateText(text: ComposerTextSnapshot): void {
    if (this.state.plainText === text.plainText && this.state.markdown === text.markdown) {
      return;
    }
    this.state = { ...this.state, ...text };
    this.notifySubscribers();
  }

  private notifySubscribers(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/** Mutation authority captured for one composer scope activation. */
export type ComposerSessionOwner = {
  read: () => ComposerSessionSnapshot;
  updateAttachments: (attachments: StoredDraftAttachment[]) => void;
  updatePreferences: (
    apply: (current: StoredComposerPreferences) => StoredComposerPreferences,
  ) => void;
  updateText: (text: ComposerTextSnapshot) => void;
};

/** Snapshot and subscription scoped to a single composer projection. */
type ComposerSessionSource = {
  readonly read: () => ComposerSessionSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
};

/** Current UI binding plus an activation-safe owner capture. */
export type ComposerSessionBinding = ComposerSessionOwner &
  ComposerSessionSource & {
    capture: () => ComposerSessionOwner;
  };

/** Reconciles durable projections into the single live composer session. */
export function useComposerSession(
  scope: string,
  projection: ProjectedComposerState,
  persistedRow$?: Observable<ThreadUiStateRow | null>,
): ComposerSessionBinding {
  const [model] = useConversationState(scope, () => new ComposerSessionModel(projection));
  const source = model.project(projection, persistedRow$);
  const owner: ComposerSessionOwner = {
    read: model.read,
    updateAttachments: (attachments) => {
      model.updateAttachments(attachments);
    },
    updatePreferences: (apply) => {
      model.updatePreferences(apply);
    },
    updateText: (text) => {
      model.updateText(text);
    },
  };
  const updateAttachments = useEvent(owner.updateAttachments);
  const updatePreferences = useEvent(owner.updatePreferences);
  const updateText = useEvent(owner.updateText);
  const capture = useEvent(() => owner);
  return {
    capture,
    read: source.read,
    subscribe: source.subscribe,
    updateAttachments,
    updatePreferences,
    updateText,
  };
}

/** Reads one render dependency from the active session. */
export function useComposerValue<Value>(
  session: Pick<ComposerSessionBinding, "read" | "subscribe">,
  select: (state: ComposerSessionSnapshot) => Value,
): Value {
  const snapshot = () => select(session.read());
  return useSyncExternalStore(session.subscribe, snapshot, snapshot);
}

/** Send ignores whitespace, while Discard also acts on a whitespace-only draft. */
export function composerTextKind({
  plainText,
}: ComposerSessionSnapshot): "empty" | "whitespace" | "content" {
  if (plainText.length === 0) {
    return "empty";
  }
  return plainText.trim().length === 0 ? "whitespace" : "content";
}

function projectionChanged(
  previous: ComposerSessionSnapshot,
  current: ComposerSessionSnapshot,
): boolean {
  return (
    previous.plainText !== current.plainText ||
    previous.preferences !== current.preferences ||
    previous.attachments !== current.attachments
  );
}

function createSession(projection: ProjectedComposerState): ComposerSessionState {
  return {
    ...projection,
    markdown: projection.plainText,
    projected: projection,
  };
}

function reconcileSession(
  current: ComposerSessionState,
  projection: ProjectedComposerState,
): ComposerSessionState {
  if (
    current.projected.plainText === projection.plainText &&
    sameComposerAttachments(current.projected.attachments, projection.attachments) &&
    sameComposerPreferences(current.projected.preferences, projection.preferences)
  ) {
    return current;
  }
  const acceptText = current.plainText === current.projected.plainText;
  const acceptAttachments = sameComposerAttachments(
    current.attachments,
    current.projected.attachments,
  );
  const acceptPreferences = sameComposerPreferences(
    current.preferences,
    current.projected.preferences,
  );
  const plainText = acceptText ? projection.plainText : current.plainText;
  const attachments = acceptAttachments ? projection.attachments : current.attachments;
  const preferences = acceptPreferences ? projection.preferences : current.preferences;
  return {
    attachments,
    markdown: plainText === current.plainText ? current.markdown : plainText,
    plainText,
    preferences,
    projected: projection,
  };
}
