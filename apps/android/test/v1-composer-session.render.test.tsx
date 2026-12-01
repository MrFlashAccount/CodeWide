import { useLayoutEffect } from "react";
import { createThreadUiStateDatabase } from "../src/data/thread-ui-state-database.web";
import { useThreadUiState } from "../src/data/use-thread-ui-state";
import { useComposerDraftState } from "../src/features/composer/draft";
import { act, renderHook } from "@testing-library/react-native";

import type { StoredDraftAttachment } from "../src/data/thread-ui-state-types";
import {
  composerTextKind,
  useComposerValue,
  useComposerSession,
} from "../src/features/composer/composerSession";
import { TEST_COMPOSER_PREFERENCES } from "./composer-session-fixture";

const attachment: StoredDraftAttachment = {
  id: "attachment",
  kind: "file",
  name: "notes.txt",
  path: "thread/notes.txt",
  rootId: "attachments",
};

function projection(plainText: string, attachments: StoredDraftAttachment[] = []) {
  return { attachments, plainText, preferences: TEST_COMPOSER_PREFERENCES };
}

it("keeps local text until persistence acknowledges it, then accepts later projections", () => {
  const hook = renderHook(
    (value: ReturnType<typeof projection>) => useComposerSession("thread", value),
    {
      initialProps: projection("persisted"),
    },
  );

  act(() => {
    hook.result.current.updateText({ markdown: "**local**", plainText: "local" });
  });
  hook.rerender(projection("stale"));
  expect(hook.result.current.read()).toEqual(
    expect.objectContaining({ markdown: "**local**", plainText: "local" }),
  );

  hook.rerender(projection("local"));
  hook.rerender(projection("remote"));
  expect(hook.result.current.read()).toEqual(
    expect.objectContaining({ markdown: "remote", plainText: "remote" }),
  );
});

it("retains explicit standard routing distinct from an inherited default", () => {
  const hook = renderHook(() => useComposerSession("tier-thread", projection("")));

  act(() => {
    hook.result.current.updatePreferences((current) => ({ ...current, serviceTier: "default" }));
  });

  expect(hook.result.current.read().preferences.serviceTier).toBe("default");
});

it("applies paired native text and markdown changes without leaving Send disabled", () => {
  const hook = renderHook(() => {
    const composer = useComposerSession("thread", projection(""));
    return {
      composer,
      sendDisabled: useComposerValue(composer, composerTextKind) !== "content",
    };
  });

  act(() => {
    hook.result.current.composer.updateText({ markdown: "message", plainText: "message" });
    hook.result.current.composer.updateText({ markdown: "**message**", plainText: "message" });
  });

  expect(hook.result.current.sendDisabled).toBe(false);
  expect(hook.result.current.composer.read()).toEqual(
    expect.objectContaining({ markdown: "**message**", plainText: "message" }),
  );
});

it("keeps a local attachment set through a stale durable projection", () => {
  const hook = renderHook(
    (value: ReturnType<typeof projection>) => useComposerSession("thread", value),
    {
      initialProps: projection(""),
    },
  );

  act(() => {
    hook.result.current.updateAttachments([attachment]);
  });
  hook.rerender(projection("", []));
  expect(hook.result.current.read().attachments).toEqual([attachment]);

  hook.rerender(projection("", [attachment]));
  hook.rerender(projection("", []));
  expect(hook.result.current.read().attachments).toEqual([]);
});

it("keeps ordinary typing and its durable acknowledgements out of conversation commits while updating the editor", async () => {
  const database = createThreadUiStateDatabase();
  const server = "server";
  const thread = "active";
  const row = {
    ...(await database.getOrCreate(server, thread)),
    draftText: "seed",
    preferences: TEST_COMPOSER_PREFERENCES,
  };
  const row$ = database.row$(server, thread);
  row$.set(row);
  jest.spyOn(database, "get").mockImplementation(() => row$.peek());
  const commits = jest.fn();
  const frame = renderHook(() => {
    const stored = useThreadUiState(database, server, thread);
    const draft = useComposerDraftState(thread, stored, null);
    useLayoutEffect(() => {
      commits();
    });
    return { draft, stored };
  });
  const session = frame.result.current.draft.composerSession;
  const editor = renderHook(() => useComposerValue(session, (state) => state.plainText));
  commits.mockClear();
  for (let i = 1; i <= 20; i++) {
    const text = "seed" + "x".repeat(i);
    act(() => session.updateText({ plainText: text, markdown: "**" + text + "**" }));
    act(() =>
      row$.set({
        ...row,
        attachments: [],
        preferences: { ...row.preferences },
        draftText: text,
        updatedAt: i,
      }),
    );
    expect(editor.result.current).toBe(text);
    expect(session.read().markdown).toBe("**" + text + "**");
  }
  expect(commits).not.toHaveBeenCalled();
  act(() => row$.set({ ...row, draftText: "restored elsewhere" }));
  expect(editor.result.current).toBe("restored elsewhere");
  expect(commits).not.toHaveBeenCalled();
  act(() => session.updateText({ plainText: " ", markdown: " " }));
  expect(frame.result.current.draft.draftKind).toBe("whitespace");
  act(() => row$.set({ ...row, historyAnchorTurnId: "turn", historyAnchorOffsetPx: -24 }));
  expect(frame.result.current.stored).toMatchObject({
    value: { historyAnchorTurnId: "turn", historyAnchorOffsetPx: -24 },
  });
  editor.unmount();
  frame.unmount();
  database.close();
});
