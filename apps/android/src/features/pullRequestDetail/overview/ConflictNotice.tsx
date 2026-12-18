import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, StyleSheet, View, type PressableStateCallbackType } from "react-native";

import type { ActionDescriptor } from "../../../data/forgeActionCatalog";
import type { PullRequestOverview } from "../../../data/forgePullRequestContract";
import type { ThreadId } from "../../../data/reviewContract";
import { useEvent } from "../../../react/useEvent";
import {
  colors,
  controlHitSlop,
  controlSize,
  disabledOpacity,
  iconSize,
  radii,
  spacing,
  typeScale,
  typeWeight,
} from "../../../theme";
import { AppText } from "../../../ui/AppText";
import { CatalogActionButton } from "../actions/CatalogActionButton";
import { useScenarioView } from "../actions/ScenarioViewsContext";

type ConflictNoticeProps = {
  readonly actions: readonly ActionDescriptor[];
  readonly onOpenChat: (threadId: ThreadId) => void;
  readonly onRun: (action: ActionDescriptor) => void;
  readonly overview: PullRequestOverview;
  readonly pending: Readonly<Record<string, true>>;
  readonly readingScenarios: boolean;
};

/** Keeps merge conflicts and the action to resolve them inline beneath the PR branches. */
export function ConflictNotice(props: ConflictNoticeProps): React.JSX.Element | null {
  const { overview } = props;
  if (
    overview.merge.state !== "conflicts" ||
    overview.state === "closed" ||
    overview.state === "merged"
  ) {
    return null;
  }
  const message = (
    <AppText style={styles.message}>
      Conflicts with <AppText style={styles.branch}>{overview.baseBranch}</AppText>
    </AppText>
  );
  const rebase = props.actions.find((action) => action.kind === "rebase");
  return (
    <View style={styles.banner} testID="pull-request-conflict-notice">
      <View style={styles.row}>
        <Ionicons color={colors.warning} name="warning-outline" size={iconSize.action} />
        {message}
        {rebase === undefined ? null : (
          <ResolveButton
            action={rebase}
            onOpenChat={props.onOpenChat}
            onRun={props.onRun}
            pending={props.readingScenarios || props.pending[rebase.actionId] === true}
          />
        )}
      </View>
      {props.actions.map((action) =>
        action === rebase ? null : (
          <CatalogActionButton
            action={action}
            key={action.actionId}
            onPress={props.onRun}
            pending={props.pending[action.actionId] === true}
            variant="raised"
          />
        ),
      )}
    </View>
  );
}

type ResolveButtonProps = Pick<ConflictNoticeProps, "onOpenChat" | "onRun"> & {
  readonly action: ActionDescriptor;
  readonly pending: boolean;
};

function ResolveButton(props: ResolveButtonProps): React.JSX.Element {
  const view = useScenarioView(props.action.actionId);
  const started = view.kind !== "idle";
  const label = started ? "Open chat" : "Resolve";
  const availability = props.action.availability;
  const busy = props.pending && !started;
  const unavailable = !started && availability.state === "disabled";
  const press = useEvent(() => {
    if (view.kind !== "idle") {
      props.onOpenChat(view.threadId);
    } else {
      props.onRun(props.action);
    }
  });
  return (
    <Pressable
      accessibilityHint={conflictHint(started, availability)}
      accessibilityLabel={label}
      accessibilityRole="button"
      aria-busy={busy}
      disabled={busy || unavailable}
      hitSlop={controlHitSlop.compact}
      onPress={press}
      style={unavailable ? mutedButtonStyle : pressableButtonStyle}
      testID={`catalog-action-${props.action.actionId}`}
    >
      <Ionicons
        color={colors.onPrimary}
        name={started ? "chatbubble-outline" : "sparkles-outline"}
        size={iconSize.inline}
      />
      <AppText shimmering={busy} style={styles.buttonLabel}>
        {label}
      </AppText>
    </Pressable>
  );
}

function pressableButtonStyle(state: PressableStateCallbackType) {
  return state.pressed ? mutedButtonStyle : styles.button;
}

function conflictHint(started: boolean, availability: ActionDescriptor["availability"]): string {
  if (started) {
    return "Opens the chat for this conflict";
  }
  return availability.state === "disabled"
    ? availability.reason
    : "Asks the agent to resolve conflicts in this pull request’s chat";
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: colors.warningContainer,
    borderRadius: radii.notice,
    paddingLeft: spacing.sm,
    paddingRight: spacing.xs,
    rowGap: spacing.xs,
  },
  branch: {
    ...typeScale.code,
    fontWeight: typeWeight.medium,
  },
  button: {
    alignItems: "center",
    backgroundColor: colors.warning,
    borderRadius: radii.pill,
    columnGap: spacing.compact,
    flexDirection: "row",
    justifyContent: "center",
    minHeight: controlSize.compact,
    paddingHorizontal: spacing.sm,
  },
  buttonLabel: {
    ...typeScale.voiceLabel,
    color: colors.onPrimary,
    fontWeight: typeWeight.semibold,
  },
  dimmed: { opacity: disabledOpacity },
  message: {
    ...typeScale.body,
    color: colors.text,
    flex: 1,
    fontWeight: typeWeight.medium,
    minWidth: 0,
  },
  row: {
    alignItems: "center",
    columnGap: spacing.inputInset,
    flexDirection: "row",
    minHeight: controlSize.touch,
    paddingVertical: spacing.compact,
  },
});

const mutedButtonStyle = [styles.button, styles.dimmed];
