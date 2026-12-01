import { useQuestionReply } from "../src/features/requests/questionReplyContext";
import {
  QuestionConversationProvider,
  RpcQuestionCard,
  TimelineQuestion,
} from "../src/features/requests/QuestionFeature";
import { act, fireEvent, render, waitFor, within, userEvent } from "@testing-library/react-native";
import { QuestionCard } from "../src/features/requests/questions/QuestionCard";
import {
  answerText,
  questionReply,
  rpcQuestions,
  type QuestionInteraction,
} from "../src/features/requests/questions/questionContract";
import { loadQuestionSession } from "../src/features/requests/questions/questionSession";
import { readQuestionDraft, writeQuestionDraft } from "../src/data/questionDraftStorage";
import type { Turn } from "@codewide/codex-protocol/v0.155.1/v2";
import { Pressable, View } from "react-native";
import { ConversationBottomChrome } from "../src/features/conversation/ConversationBottomChrome";
import { projectTimelineTurns } from "../src/features/conversation/timeline/timelineProjection";
import { selectTurnRenderWindow } from "../src/rendering/thread-render-window";
import { createV1TestThread } from "./fixtures/v1Thread";

jest.mock("../src/data/questionDraftStorage", () => ({
  readQuestionDraft: jest.fn(async () => null),
  writeQuestionDraft: jest.fn(async () => undefined),
}));
let sequence = 0;
function interaction(secret = false): QuestionInteraction {
  sequence += 1;
  return {
    key: `form-${sequence}`,
    questions: [
      {
        id: "first",
        options: [
          { description: "Начать работу сейчас", label: "Сразу" },
          { description: "Дождаться результата", label: "Позже" },
        ],
        secret,
        title: "Как продолжить?",
      },
      { id: "second", options: [], secret: false, title: "Какие ограничения?" },
    ],
    transport: { itemId: "call", kind: "message", turnId: "turn" },
  };
}

it("retains choices and custom drafts across pages and remount, submits all answers only explicitly", async () => {
  const source = interaction();
  const send = jest.fn(async () => undefined);
  const props = {
    canSend: true,
    delivered: false,
    failed: false,
    interaction: source,
    send,
    statusText: "Агент продолжает работу",
  };
  const screen = render(<QuestionCard {...props} />);
  await screen.findByText("Как продолжить?");
  fireEvent(screen.getByPlaceholderText("Свой ответ"), "focus");
  fireEvent.changeText(screen.getByLabelText("Как продолжить?"), "После проверки");
  fireEvent.press(screen.getByText("Сразу"));
  fireEvent.press(screen.getByText("Далее"));
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Отправить ответы" })).toBeDisabled();
  fireEvent.changeText(screen.getByLabelText("Какие ограничения?"), "Без публикации");
  fireEvent.press(screen.getByText("Назад"));
  fireEvent(screen.getByPlaceholderText("Свой ответ"), "focus");
  expect(screen.getByDisplayValue("После проверки")).toBeOnTheScreen();
  screen.unmount();
  const restored = render(<QuestionCard {...props} />);
  expect(await restored.findByDisplayValue("После проверки")).toBeOnTheScreen();
  fireEvent.press(restored.getByText("Далее"));
  fireEvent.press(restored.getByText("Отправить ответы"));
  await waitFor(() => {
    expect(send).toHaveBeenCalledTimes(1);
  });
  expect(send.mock.calls[0]?.[0]).toEqual([
    { custom: "После проверки", selected: null },
    { custom: "Без публикации", selected: null },
  ]);
  expect(await restored.findByText("Ответ в очереди")).toBeOnTheScreen();
  expect(restored.queryByText("Ответы доставлены")).toBeNull();
  restored.rerender(<QuestionCard {...props} delivered />);
  await waitFor(() => {
    expect(restored.queryByTestId("question-card")).toBeNull();
  });
});

it("locks duplicate submits and retries the exact answer after rejection", async () => {
  const source = interaction();
  const session = await loadQuestionSession(source);
  session.setDraft(0, { custom: "draft", selected: 0 });
  session.setDraft(1, { custom: "limit", selected: null });
  const failed = jest.fn(async () => {
    throw new Error("offline");
  });
  await session.submit(failed);
  expect(session.state$.peek().delivery.status).toBe("failed");
  const retried = jest.fn(async () => undefined);
  await session.submit(retried);
  await session.submit(retried);
  expect(retried).toHaveBeenCalledTimes(1);
  expect(retried).toHaveBeenCalledWith(session.state$.peek().drafts, true);
});

it("never writes or restores secret answers", async () => {
  const source = interaction(true);
  const session = await loadQuestionSession(source);
  session.setDraft(0, { custom: "private-secret", selected: null });
  session.setDraft(1, { custom: "ordinary", selected: null });
  await session.submit(async () => undefined);
  expect(
    jest
      .mocked(writeQuestionDraft)
      .mock.calls.filter(([key]) => key === source.key)
      .every(([, value]) => !value.includes("private-secret")),
  ).toBe(true);
  jest
    .mocked(readQuestionDraft)
    .mockResolvedValueOnce(JSON.stringify({ drafts: [{ custom: "private-secret", selected: 0 }] }));
  const restored = await loadQuestionSession(source);
  expect(restored.state$.peek().drafts[0]).toEqual({ custom: "", selected: null });
});

it("validates RPC ids and encodes question framing with bounded Unicode text", () => {
  const request = {
    connectionId: "server",
    createdAt: 0,
    method: "item/tool/requestUserInput",
    params: { questions: [{ id: "q", options: null, question: "Pick" }] },
    requestId: 1,
    requestKey: "key",
    state: "pending" as const,
  };
  expect(rpcQuestions(request)?.transport).toMatchObject({ blocking: true, kind: "rpc" });
  expect(
    rpcQuestions({ ...request, params: { questions: [{ question: "Missing id" }] } }),
  ).toBeNull();
  const question = { id: "q", title: "я".repeat(300), secret: false, options: [] };
  const draft = { custom: "Ответ", selected: null };
  expect(answerText(question, draft)).toBe("Ответ");
  expect(questionReply([question], [draft])).toBe(`> ${"я".repeat(256)}\n\nОтвет`);
});

it("routes Astra answers as a steer and hides the dock after the conversation moves on", async () => {
  const turn = {
    completedAt: null,
    durationMs: null,
    error: null,
    id: "async-turn",
    items: [
      {
        delivery: "async" as const,
        id: "async-call",
        memoryCitation: null,
        phase: "final_answer" as const,
        questions: [{ options: ["Сохранить", "Пропустить"], title: "Выбери способ" }],
        text: "Выбери способ",
        type: "agentMessage" as const,
      },
    ],
    itemsView: "full" as const,
    startedAt: null,
    status: "inProgress" as const,
  };
  const sendAnswer = jest.fn(
    async (
      _request: Parameters<
        import("../src/features/requests/workspaceCapabilities").RequestsWorkspaceCapabilities["sendQuestionAnswer"]
      >[0],
    ) => undefined,
  );
  const value = {
    activeTurnId: turn.id,
    connectionId: "server",
    entries: [{ kind: "turn" as const, turn }],
    latestHistoryPresent: true,
    onRespond: undefined,
    pendingRequest: null,
    sendAnswer,
    threadId: "async-thread",
  };
  const screen = render(
    <QuestionConversationProvider value={value}>
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  await screen.findByText("Сохранить");
  fireEvent.press(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(() => {
    expect(sendAnswer).toHaveBeenCalledTimes(1);
  });
  const command = sendAnswer.mock.calls[0]?.[0];
  expect(command).toMatchObject({
    mode: { expectedTurnId: "async-turn", type: "steer" },
    text: "> Выбери способ\n\nСохранить",
  });
  const unrelatedTurn = {
    ...turn,
    id: "unrelated",
    items: [
      {
        clientId: "unrelated-client",
        content: [{ text: "Продолжай", text_elements: [], type: "text" as const }],
        id: "unrelated-message",
        type: "userMessage" as const,
      },
    ],
  };
  const completed = { ...turn, status: "completed" as const };
  screen.rerender(
    <QuestionConversationProvider
      value={{
        ...value,
        activeTurnId: null,
        entries: [
          { kind: "turn", turn: completed },
          { kind: "turn", turn: unrelatedTurn },
        ],
      }}
    >
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  expect(screen.queryByText("Ответ доставлен")).toBeNull();
  const receipt = {
    ...unrelatedTurn,
    items: [{ ...unrelatedTurn.items[0], clientId: command?.commandId }],
  };
  screen.rerender(
    <QuestionConversationProvider
      value={{
        ...value,
        entries: [
          { kind: "turn", turn: completed },
          { kind: "turn", turn: receipt },
        ],
      }}
    >
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  expect(screen.queryByText(/Ответ записан/)).toBeNull();
  expect(screen.queryByText(/Вопрос в истории/)).toBeNull();
  expect(screen.queryByText("Продолжай")).toBeNull();
});

it("keeps an active-turn question visible when older activity is collapsed", async () => {
  const turn: Turn = {
    completedAt: null,
    durationMs: null,
    error: null,
    id: "busy-turn",
    items: [
      { clientId: null, content: [], id: "prompt", type: "userMessage" },
      ...Array.from({ length: 20 }, (_, index) => ({
        id: `activity-${index}`,
        text: `Step ${index}`,
        type: "plan" as const,
      })),
      {
        delivery: "async",
        id: "question",
        memoryCitation: null,
        phase: "final_answer",
        questions: [{ options: ["Здесь", "Там"], title: "Куда продолжить?" }],
        text: "Choose",
        type: "agentMessage",
      },
    ],
    itemsView: "full",
    startedAt: null,
    status: "inProgress",
  };
  const window = selectTurnRenderWindow(turn);
  expect(window.collapsedActivityIndexes).toHaveLength(4);
  expect(window.collapsedActivityIndexes).not.toContain(turn.items.length - 1);
  const thread = createV1TestThread("busy-thread", null, 1, [turn]);
  const timeline = projectTimelineTurns([turn], "scope", "server", thread.id);
  const chrome = (
    <>
      <TimelineQuestion />
      <ConversationBottomChrome
        composerContent={<View />}
        currentOutcome={null}
        failureNotice={null}
        readOnly={false}
        remoteThread={thread}
        reportBottomChromeHeight={jest.fn()}
        requestPrompt={null}
        timeline={timeline}
      />
    </>
  );
  const value = {
    latestHistoryPresent: true,
    connectionId: "server",
    threadId: thread.id,
    activeTurnId: turn.id,
    entries: [{ kind: "turn" as const, turn }],
    pendingRequest: null,
    onRespond: undefined,
    sendAnswer: jest.fn(async () => undefined),
  };
  const screen = render(
    <QuestionConversationProvider value={value}>{chrome}</QuestionConversationProvider>,
  );
  expect(await screen.findByText("Куда продолжить?")).toBeOnTheScreen();
  expect(
    within(screen.getByTestId("conversation-bottom-chrome")).queryByTestId("question-card"),
  ).toBeNull();

  const request = {
    connectionId: "server",
    createdAt: 1,
    method: "item/tool/requestUserInput",
    params: {
      itemId: "activity-0",
      questions: [{ id: "q", options: null, question: "Как действовать?" }],
      threadId: thread.id,
      turnId: turn.id,
    },
    requestId: "rpc",
    requestKey: "rpc",
    state: "pending" as const,
  };
  screen.rerender(
    <QuestionConversationProvider value={{ ...value, pendingRequest: request }}>
      {chrome}
    </QuestionConversationProvider>,
  );
  expect(await screen.findByText("Как действовать?")).toBeOnTheScreen();
  expect(screen.getAllByTestId("question-card")).toHaveLength(1);
});

it("returns legacy answers to the original RPC request with question ids", async () => {
  const request = {
    connectionId: "server",
    createdAt: 0,
    method: "item/tool/requestUserInput",
    params: {
      isBlocking: true,
      questions: [
        {
          id: "where",
          options: [{ description: "На этом устройстве", label: "Локально" }],
          question: "Где сохранить?",
        },
      ],
    },
    requestId: "rpc-23",
    requestKey: "rpc-test",
    state: "pending" as const,
  };
  const respond = jest.fn(async () => undefined);
  const screen = render(<RpcQuestionCard onRespond={respond} request={request} />);
  expect(await screen.findByLabelText("Агент ждёт ответа")).toBeOnTheScreen();
  fireEvent.press(screen.getByRole("button", { name: "Ответить" }));
  await waitFor(() => {
    expect(respond).toHaveBeenCalledWith(request, {
      answers: { where: { answers: ["Локально"] } },
    });
  });
});

it("publishes every typed character and option immediately without waiting for storage", async () => {
  const source = interaction();
  const screen = render(
    <QuestionCard
      canSend
      delivered={false}
      failed={false}
      interaction={source}
      send={async () => undefined}
      statusText="Можно ответить"
    />,
  );
  await screen.findByText("Как продолжить?");
  fireEvent(screen.getByPlaceholderText("Свой ответ"), "focus");
  for (const text of ["П", "Пр", "Про", "Произвольный ответ"]) {
    fireEvent.changeText(screen.getByLabelText("Как продолжить?"), text);
    expect(screen.getByLabelText("Как продолжить?").props["value"]).toBe(text);
  }
  fireEvent.press(screen.getByText("Позже"));
  expect(screen.getByRole("radio", { checked: true, name: /Позже/ })).toBeOnTheScreen();
  fireEvent(screen.getByPlaceholderText("Свой ответ"), "focus");
  expect(screen.getByDisplayValue("Произвольный ответ")).toBeOnTheScreen();
});

it("retires the live RPC form from rollout evidence even while its pending request remains", async () => {
  const request = {
    connectionId: "server",
    createdAt: 1,
    method: "item/tool/requestUserInput",
    params: {
      itemId: "rollout-call",
      questions: [
        {
          id: "q",
          options: [{ description: "Локально", label: "На диск" }],
          question: "Куда записать?",
        },
      ],
      turnId: "rollout-turn",
    },
    requestId: "rollout-rpc",
    requestKey: "rollout-rpc",
    state: "pending" as const,
  };
  const source = {
    itemId: "rollout-call",
    outcome: { status: "unconfirmed" as const },
    questions: [
      {
        id: "q",
        options: [{ description: "Локально", label: "На диск" }],
        secret: false,
        title: "Куда записать?",
      },
    ],
  };
  const turn = {
    codewide: { questions: [source] },
    completedAt: null,
    durationMs: null,
    error: null,
    id: "rollout-turn",
    items: [],
    itemsView: "summary" as const,
    startedAt: null,
    status: "inProgress" as const,
  };
  const value = {
    latestHistoryPresent: true,
    connectionId: "server",
    threadId: "rollout-thread",
    activeTurnId: turn.id,
    entries: [{ kind: "turn" as const, turn }],
    pendingRequest: request,
    onRespond: jest.fn(async () => undefined),
    sendAnswer: undefined,
  };
  const screen = render(
    <QuestionConversationProvider value={value}>
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  await screen.findByText("Куда записать?");
  expect(screen.getAllByTestId("question-card")).toHaveLength(1);
  expect(screen.queryByTestId("question-history-card")).toBeNull();
  const closed = { ...turn, status: "completed" as const };
  screen.rerender(
    <QuestionConversationProvider value={{ ...value, entries: [{ kind: "turn", turn: closed }] }}>
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  expect(screen.queryByTestId("question-card")).toBeNull();
  expect(screen.queryByText(/Вопрос в истории/)).toBeNull();
  const answered = {
    ...turn,
    codewide: {
      questions: [
        {
          ...source,
          outcome: {
            answers: [
              { answer: { kind: "text", values: ["Ответ с другого устройства"] }, questionId: "q" },
            ],
            status: "answered",
          },
        },
      ],
    },
  };
  screen.rerender(
    <QuestionConversationProvider value={{ ...value, entries: [{ kind: "turn", turn: answered }] }}>
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  expect(screen.queryByTestId("question-card")).toBeNull();
  expect(screen.queryByTestId("question-history-card")).toBeNull();
  expect(screen.queryByText(/Ответ записан/)).toBeNull();
  expect(screen.queryByText(/Вопрос в истории/)).toBeNull();
  expect(screen.queryByText("Ответ с другого устройства")).toBeNull();
  screen.unmount();
  const restored = render(
    <QuestionConversationProvider value={{ ...value, entries: [{ kind: "turn", turn: answered }] }}>
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  expect(restored.queryByTestId("question-card")).toBeNull();
  expect(restored.queryByText("Ответ с другого устройства")).toBeNull();
});

it("does not show a question dock for interrupted rollout history", () => {
  const turn = {
    codewide: {
      questions: [
        {
          itemId: "cancelled-call",
          outcome: { status: "unconfirmed" },
          questions: [{ id: "q", options: [], secret: false, title: "Продолжить?" }],
        },
      ],
    },
    completedAt: null,
    durationMs: null,
    error: null,
    id: "cancelled-turn",
    items: [],
    itemsView: "summary" as const,
    startedAt: null,
    status: "interrupted" as const,
  };
  const value = {
    activeTurnId: null,
    connectionId: "server",
    entries: [{ kind: "turn" as const, turn }],
    latestHistoryPresent: true,
    onRespond: undefined,
    pendingRequest: null,
    sendAnswer: undefined,
    threadId: "thread",
  };
  const screen = render(
    <QuestionConversationProvider value={value}>
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  expect(screen.queryByTestId("question-card")).toBeNull();
  expect(screen.queryByText(/Вопрос в истории/)).toBeNull();
  expect(screen.queryByText("Ответ доставлен")).toBeNull();
  expect(screen.queryByRole("button", { name: "Ответить" })).toBeNull();
});

it("retires an unanswered old message when the conversation moves on without marking it answered", async () => {
  const turn = {
    completedAt: null,
    durationMs: null,
    error: null,
    id: "old-question-turn",
    items: [
      {
        delivery: "async" as const,
        id: "old-question",
        memoryCitation: null,
        phase: null,
        questions: [{ options: ["Здесь", "Там"], title: "Выбери место" }],
        text: "Pick",
        type: "agentMessage" as const,
      },
    ],
    itemsView: "full" as const,
    startedAt: null,
    status: "inProgress" as const,
  };
  const value = {
    activeTurnId: null,
    connectionId: "server",
    entries: [{ kind: "turn" as const, turn }],
    latestHistoryPresent: true,
    onRespond: undefined,
    pendingRequest: null,
    sendAnswer: jest.fn(async () => undefined),
    threadId: "expiry-thread",
  };
  const content = <TimelineQuestion />;
  const screen = render(
    <QuestionConversationProvider value={value}>{content}</QuestionConversationProvider>,
  );
  expect(await screen.findByRole("button", { name: /Здесь/ })).toBeOnTheScreen();
  expect(screen.getAllByTestId("question-card")).toHaveLength(1);
  screen.rerender(
    <QuestionConversationProvider value={{ ...value, latestHistoryPresent: false }}>
      {content}
    </QuestionConversationProvider>,
  );
  expect(screen.queryByTestId("question-card")).toBeNull();
  const next = { ...turn, id: "newer-turn", items: [] };
  screen.rerender(
    <QuestionConversationProvider
      value={{ ...value, entries: [...value.entries, { kind: "turn", turn: next }] }}
    >
      {content}
    </QuestionConversationProvider>,
  );
  expect(screen.queryByTestId("question-card")).toBeNull();
  expect(screen.queryByText(/Вопрос в истории/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Ответить" })).toBeNull();
  expect(value.sendAnswer).not.toHaveBeenCalled();
});

it("keeps a pending submission bound to its original RPC when the dock switches questions", async () => {
  const first = {
    connectionId: "server",
    createdAt: 1,
    method: "item/tool/requestUserInput",
    params: {
      questions: [
        {
          id: "q",
          options: [{ description: "", label: "Первый ответ" }],
          question: "Первый вопрос",
        },
      ],
      turnId: "first-turn",
    },
    requestId: "first",
    requestKey: "scope-first",
    state: "pending" as const,
  };
  const second = {
    ...first,
    params: {
      ...first.params,
      questions: [
        {
          id: "q",
          options: [{ description: "", label: "Второй ответ" }],
          question: "Второй вопрос",
        },
      ],
    },
    requestId: "second",
    requestKey: "scope-second",
  };
  const respond = jest.fn(async () => undefined);
  const value = {
    activeTurnId: "first-turn",
    connectionId: "server",
    entries: [],
    latestHistoryPresent: true,
    onRespond: respond,
    pendingRequest: first,
    sendAnswer: undefined,
    threadId: "scope-thread",
  };
  const screen = render(
    <QuestionConversationProvider value={value}>
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  await screen.findByText("Первый вопрос");
  const persistence = Promise.withResolvers<void>();
  jest.mocked(writeQuestionDraft).mockImplementationOnce(() => persistence.promise);
  fireEvent.press(screen.getByRole("button", { name: "Первый ответ" }));
  screen.rerender(
    <QuestionConversationProvider value={{ ...value, pendingRequest: second }}>
      <TimelineQuestion />
    </QuestionConversationProvider>,
  );
  await screen.findByText("Второй вопрос");
  await act(async () => {
    persistence.resolve();
  });
  await waitFor(() => {
    expect(respond).toHaveBeenCalledWith(first, { answers: { q: { answers: ["Первый ответ"] } } });
  });
});

it.each(["completed", "final-message"])(
  "skips an unanswered dock at %s without sending a default answer",
  async (ending) => {
    const turn = {
      completedAt: null,
      durationMs: null,
      error: null,
      id: "finish-turn",
      items: [
        {
          delivery: "async" as const,
          id: "finish-q",
          memoryCitation: null,
          phase: null,
          questions: [{ options: ["Yes", "No"], title: "Still needed?" }],
          text: "Question",
          type: "agentMessage" as const,
        },
      ],
      itemsView: "full" as const,
      startedAt: null,
      status: "inProgress" as const,
    };
    const sendAnswer = jest.fn(async () => undefined);
    const value = {
      activeTurnId: turn.id,
      connectionId: "server",
      entries: [{ kind: "turn" as const, turn }],
      latestHistoryPresent: true,
      onRespond: undefined,
      pendingRequest: null,
      sendAnswer,
      threadId: "finish-thread",
    };
    const view = render(
      <QuestionConversationProvider value={value}>
        <TimelineQuestion />
      </QuestionConversationProvider>,
    );
    await view.findByText("Still needed?");
    const completed =
      ending === "completed"
        ? { ...turn, status: "completed" as const }
        : {
            ...turn,
            items: [
              ...turn.items,
              {
                delivery: null,
                id: "final",
                memoryCitation: null,
                phase: "final_answer" as const,
                questions: null,
                text: "Done",
                type: "agentMessage" as const,
              },
            ],
          };
    view.rerender(
      <QuestionConversationProvider
        value={{ ...value, entries: [{ kind: "turn", turn: completed }] }}
      >
        <TimelineQuestion />
      </QuestionConversationProvider>,
    );
    expect(view.queryByTestId("question-card")).toBeNull();
    expect(sendAnswer).not.toHaveBeenCalled();
    view.unmount();
    const restored = render(
      <QuestionConversationProvider
        value={{ ...value, activeTurnId: null, entries: [{ kind: "turn", turn: completed }] }}
      >
        <TimelineQuestion />
      </QuestionConversationProvider>,
    );
    expect(restored.queryByTestId("question-card")).toBeNull();
  },
);

it.each(["Пропустить вопрос", "Пропустить"])(
  "%s closes the card without submitting the selected option",
  async (label) => {
    const onSkip = jest.fn(async () => undefined);
    const send = jest.fn(async () => undefined);
    const source = interaction();
    const view = render(
      <QuestionCard
        canSend
        delivered={false}
        failed={false}
        interaction={source}
        onSkip={onSkip}
        send={send}
        statusText="Можно ответить"
      />,
    );
    await view.findByText("Как продолжить?");
    fireEvent.press(view.getByRole("button", { exact: true, name: label }));
    await waitFor(() => {
      expect(view.queryByTestId("question-card")).toBeNull();
    });
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  },
);

it("keeps the draft and retry controls when skipping fails", async () => {
  const onSkip = jest.fn(async () => {
    throw new Error("storage unavailable");
  });
  const view = render(
    <QuestionCard
      canSend
      delivered={false}
      failed={false}
      interaction={interaction()}
      onSkip={onSkip}
      send={async () => undefined}
      statusText="Можно ответить"
    />,
  );
  await view.findByText("Как продолжить?");
  fireEvent.changeText(view.getByPlaceholderText("Свой ответ"), "Мой черновик");
  fireEvent.press(view.getByRole("button", { exact: true, name: "Пропустить" }));
  await view.findByText("Не удалось пропустить вопрос. Попробуй ещё раз.");
  expect(view.getByDisplayValue("Мой черновик")).toBeOnTheScreen();
});

it("skips a blocking RPC using an empty answer map", async () => {
  const request = {
    connectionId: "server",
    createdAt: 1,
    method: "item/tool/requestUserInput",
    params: {
      questions: [
        { id: "q", options: [{ description: "", label: "Default" }], question: "Need input?" },
      ],
    },
    requestId: "skip-rpc",
    requestKey: "skip-rpc",
    state: "pending" as const,
  };
  const onRespond = jest.fn(async () => undefined);
  const view = render(<RpcQuestionCard onRespond={onRespond} request={request} />);
  await view.findByText("Need input?");
  fireEvent.press(view.getByRole("button", { exact: true, name: "Пропустить" }));
  await waitFor(() => {
    expect(onRespond).toHaveBeenCalledWith(request, { answers: {} });
  });
  await waitFor(() => {
    expect(view.queryByTestId("question-card")).toBeNull();
  });
});

it("cannot submit a selected answer while dismissal is pending or already complete", async () => {
  const session = await loadQuestionSession(interaction());
  session.setDraft(1, { custom: "Ready", selected: null });
  const dismissal = Promise.withResolvers<void>();
  const pending = session.skip(() => dismissal.promise);
  const send = jest.fn(async () => undefined);
  await session.submit(send);
  expect(send).not.toHaveBeenCalled();
  dismissal.resolve();
  await pending;
  await session.submit(send);
  expect(send).not.toHaveBeenCalled();
});

it("holds a suggested answer to edit, then submits only the edited answer and its attachment", async () => {
  const label = "Сначала показать все упавшие проверки";
  const request = {
    connectionId: "editing-server",
    createdAt: 1,
    method: "item/tool/requestUserInput",
    params: {
      questions: [
        {
          id: "checks",
          options: [{ description: "Подробнее о порядке", label }],
          question: "Как расположить проверки?",
        },
      ],
    },
    requestId: "hold",
    requestKey: "hold",
    state: "pending" as const,
  };
  const file = {
    id: "image",
    kind: "image" as const,
    name: "checks.png",
    path: "sessions/one/checks.png",
    rootId: "attachments",
  };
  const edited = label + ", сначала сборку.";
  const respond = jest.fn(async () => undefined);
  const insertOption = jest.fn();
  function Send() {
    const reply = useQuestionReply();
    return (
      <Pressable
        accessibilityLabel="Send edited"
        accessibilityRole="button"
        onPress={() => void reply?.(edited, { attachments: [file] })}
      />
    );
  }
  const screen = render(
    <QuestionConversationProvider
      value={{
        activeTurnId: null,
        connectionId: "editing-server",
        entries: [],
        insertOption,
        latestHistoryPresent: true,
        onRespond: respond,
        pendingRequest: request,
        sendAnswer: undefined,
        threadId: "thread",
      }}
    >
      <TimelineQuestion />
      <Send />
    </QuestionConversationProvider>,
  );
  const option = await screen.findByRole("button", { name: label });
  await userEvent.setup().longPress(option);
  expect(insertOption).toHaveBeenCalledTimes(1);
  expect(insertOption).toHaveBeenCalledWith(label);
  expect(respond).not.toHaveBeenCalled();
  expect(option).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText("Send edited"));
  await waitFor(() => {
    expect(respond).toHaveBeenCalledWith(request, {
      answers: { checks: { answers: [{ files: [file], text: edited }] } },
    });
  });
});
