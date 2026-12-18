import { OpenForgeLinkContext } from "../services/threads/openForgeLink";
import { useOpenForgeLink } from "./useOpenForgeLink";
import { useSelector } from "@legendapp/state/react";
import { createElement, useEffect, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { newChatDefaultServer } from "../features/projects/newChatEntry";
import { RouteUnavailable } from "../components/navigation/RouteUnavailable";
import {
  closeInteractiveTerminalSession,
  focusInteractiveTerminalSession,
} from "../data/interactive-terminal-store";
import { refreshNativeTerminalInventory } from "../data/nativeTerminalInventory";
import {
  agentProviders,
  workspaceRuntime,
  type WorkspaceRuntimeSnapshot,
} from "../data/workspace-runtime";
import { useThreadListAccountRefresh } from "../features/accounts/threadListAccountRefresh";
import { useConnectionActions } from "../features/connections/connectionActions";
import { useConnectionProjection } from "../features/connections/connectionProjection";
import { useRenderRecovery } from "../features/diagnostics/renderRecovery";
import { globalSupervisorToggleState } from "../features/globalSupervisor/globalSupervisorToggle";
import { globalVoiceOrbStateForPhase } from "../features/globalSupervisor/globalVoiceOrbState";
import { useBrowserFeedbackSubmission } from "../features/browser/feedbackSubmission";
import { usePendingRequests } from "../features/requests/pendingRequests";
import { GlobalSearchScreen } from "../features/search/GlobalSearchScreen";
import { OverlayPresentation, type OverlayLifetime } from "../ui/OverlayPresentation";
import { DownloadsSheet } from "../features/downloads/DownloadsSheet";
import { ManageTerminalsSheet } from "../features/terminal/ManageTerminalsSheet";
import { useThreadListActions } from "../features/threadList/threadListActions";
import type { ThreadListSources } from "../features/threadList/threadListSources";
import { useV1WorkspaceDeepLinks } from "../features/workspace/useV1WorkspaceDeepLinks";
import { useWorkspaceListBindings } from "../features/workspace/workspaceListBindings";
import { useWorkspaceProjectBindings } from "../features/workspace/workspaceProjectBindings";
import { useWorkspaceRuntime } from "../features/workspace/useWorkspaceRuntime";
import { workspaceFeatures as features } from "../features/workspace/createWorkspaceFeatures";
import {
  ensureGlobalVoiceOverlayPermission,
  stageGlobalVoiceOrbLaunchOrigin,
  type GlobalVoiceOrbLaunchOrigin,
} from "../native/globalVoiceOverlayPermission";
import type { NativeTerminalSession } from "../native/native-transport";
import { browserRouteSessions } from "../services/browser/browserRouteSession";
import { pairingRouteSessions } from "../services/connections/pairingRouteSession";
import { searchRouteSessions } from "../services/search/searchRouteSession";
import type { ServerScope } from "../services/servers/serverScope";
import { terminalRouteSessions } from "../services/terminal/terminalRouteSession";
import { newThreadService } from "../services/threads/newThreadService";
import { useWorkspaceProjectNavigation } from "./workspaceProjectNavigation";
import type { SidebarProject } from "../features/projects/sidebarProjects";
import {
  v1ThreadRouteParams,
  type V1ThreadRouteParams,
  threadRouteSessionOwner,
  workspaceRouteSessionOwner,
} from "../services/threads/threadRouteParams";
import type { WorkspaceRouteResources } from "../services/workspace/workspaceRouteResources";
import { useEvent } from "../react/useEvent";
import { useAppNotice } from "../ui/useAppNotice";
import type { AppVoiceInputRuntime } from "../ui/VoiceInputRuntime";
import { useWorkspaceViewport } from "./useWorkspaceViewport";
import { WorkspaceListRouteShell } from "./WorkspaceListRoute";
import { ensureV1NewThreadRoute, useWorkspaceRouteModel } from "./WorkspaceRouteModel";
import { workspaceCapabilities } from "./workspaceCapabilities";
import { useAdaptiveSearchRoute } from "./useAdaptiveSearchRoute";
import { useWorkspaceSearchSessionRetention } from "./useWorkspaceSearchSessionRetention";

const SEARCH_REMOTE = {
  searchMessages: features.search.searchMessages.bind(features.search),
};
const VOICE_FAILURE_NOTICE_DURATION_MS = 3000;

function resolveSearchVoiceConnectionId(
  serverScope: ServerScope,
  servers: readonly { readonly id: string }[],
): string | null {
  return serverScope.kind === "connection" ? serverScope.connectionId : (servers[0]?.id ?? null);
}

function createSearchVoiceRuntime({
  connectionId,
  resources,
  searchEntry,
  startRemote,
}: {
  readonly connectionId: string | null;
  readonly resources: WorkspaceRuntimeSnapshot["resources"];
  readonly searchEntry: { readonly id: string } | null;
  readonly startRemote: NonNullable<AppVoiceInputRuntime["startRemote"]>;
}): AppVoiceInputRuntime | null {
  if (workspaceRuntime.voiceController === null || resources === null) {
    return null;
  }
  const runtime: AppVoiceInputRuntime = {
    controller: workspaceRuntime.voiceController,
    resources,
    scopePrefix: `search\u0000${searchEntry?.id ?? "inactive"}`,
    thread: null,
  };
  if (!workspaceRuntime.native || connectionId === null) {
    return runtime;
  }
  return { ...runtime, startRemote };
}

function useGlobalVoiceControl() {
  const showNotice = useAppNotice().show;
  const render = useSelector(() => features.globalSupervisor.render$.get());
  const state = globalSupervisorToggleState(render);
  const orbState = globalVoiceOrbStateForPhase(render.phase);
  useEffect(() => {
    if (render.phase !== "failed") {
      return;
    }
    showNotice({
      duration: VOICE_FAILURE_NOTICE_DURATION_MS,
      label: render.failureSummary,
      variant: "error",
    });
  }, [render, showNotice]);
  const showUnavailable = useEvent((): void => {
    const snapshot = features.globalSupervisor.render$.peek();
    if (snapshot.phase === "unbound") {
      showNotice({ label: "Global Voice Mode needs a home server.", variant: "warning" });
    }
  });
  const toggle = useEvent(async (): Promise<void> => {
    if (state === "idle") {
      const overlayPermission = await ensureGlobalVoiceOverlayPermission();
      if (overlayPermission === "requested") {
        showNotice({
          label: "Allow CodeWide to display the Voice Assistant over other apps.",
          variant: "warning",
        });
        return;
      }
    }
    await features.globalSupervisor.toggle();
    showUnavailable();
  });
  const onToggle = useEvent((origin: GlobalVoiceOrbLaunchOrigin | null): void => {
    if (state === "idle") {
      stageGlobalVoiceOrbLaunchOrigin(origin);
    }
    void toggle().catch(showUnavailable);
  });
  return { onToggle, orbState, state };
}

function sidebarSearchContent({
  closeGlobalSearch,
  resources,
  route,
  searchEntry,
  searchVoiceRuntime,
  visible,
}: {
  readonly closeGlobalSearch: () => void;
  readonly resources: WorkspaceRouteResources;
  readonly route: ReturnType<typeof useWorkspaceRouteModel>;
  readonly searchEntry: ReturnType<typeof searchRouteSessions.get>;
  readonly searchVoiceRuntime: AppVoiceInputRuntime | null;
  readonly visible: boolean;
}): React.JSX.Element | null {
  return !visible || route.globalSearchSessionId === null
    ? null
    : searchEntry === null
      ? createElement(RouteUnavailable, {
          message: "Open search again to start a new session.",
          onBack: closeGlobalSearch,
          title: "Search expired",
        })
      : createElement(GlobalSearchScreen, {
          onClose: closeGlobalSearch,
          onOpenThread: resources.list.openSearchThread,
          projects: resources.project.projectWorkspace.searchProjects,
          remote: SEARCH_REMOTE,
          servers: resources.list.servers,
          session: searchEntry.session,
          threads: resources.list.scopedThreads,
          voiceRuntime: searchVoiceRuntime,
        });
}

/** Composes the mounted V1 route resources, list chrome, and active destination slot. */
export function WorkspaceRouteComposition(): React.JSX.Element {
  const [terminalsVisible, setTerminalsVisible] = useState(false);
  const [downloadsOpenedAt, setDownloadsOpenedAt] = useState<number | null>(null);
  const [desktopSearchSessionId, setDesktopSearchSessionId] = useState<string | null | undefined>(
    undefined,
  );
  const { desktop, onWorkspaceLayout, viewportWidth } = useWorkspaceViewport();
  const route = useWorkspaceRouteModel(desktop, desktopSearchSessionId);
  useWorkspaceSearchSessionRetention();
  const searchEntry =
    route.globalSearchSessionId === null
      ? null
      : searchRouteSessions.get(route.globalSearchSessionId, workspaceRouteSessionOwner);
  const searchVisible = route.pathname === "/search" || (desktop && searchEntry !== null);
  const { closeGlobalSearch, openGlobalSearch } = useAdaptiveSearchRoute(
    desktop,
    route,
    setDesktopSearchSessionId,
  );
  const projectSelection = useWorkspaceProjectNavigation(route.projectListSessionId);
  const globalVoice = useGlobalVoiceControl();
  const insets = useSafeAreaInsets();
  const runtime = useWorkspaceRuntime();
  const connections = useConnectionProjection(runtime.connectionProfiles, runtime.connectionState);
  const pendingRequests = usePendingRequests(runtime.pendingRequests);
  const threadListSources: ThreadListSources = {
    accountRateLimitsDatabase: runtime.accountRateLimits,
    agentProviders,
    pendingRequests,
    threadSummaryDatabase: runtime.threadSummaries,
  };
  const list = useWorkspaceListBindings({
    connections,
    projectSelection,
    threadListSources,
    threadRouter: route.threadRouter,
  });
  const openForgeLink = useOpenForgeLink(list.settingsConnections);
  const project = useWorkspaceProjectBindings({
    connections,
    list,
    runtime,
    searchActive: searchVisible,
  });
  const browserFeedback = useBrowserFeedbackSubmission(
    connections,
    list.scopedThreads,
    list.servers,
    workspaceCapabilities.browserFeedback,
  );
  const { refreshThreadListAccountRateLimits } = useThreadListAccountRefresh(
    list.servers,
    list.serverScope,
    workspaceCapabilities.refreshAccountRateLimits,
  );
  const openNewThread = useEvent((connectionId: string, cwd: string | null): void => {
    newThreadService.resumeOrOpen(connectionId, cwd);
    ensureV1NewThreadRoute(route.router, route.pathname, route.projectListSessionId);
  });
  const createSidebarThread = (): void => {
    if (newThreadService.current() !== null) {
      ensureV1NewThreadRoute(route.router, route.pathname);
      return;
    }
    if (list.projectSelection.sidebarProject !== null) {
      openNewThread(
        list.projectSelection.sidebarProject.connectionId,
        list.projectSelection.sidebarProject.path,
      );
      return;
    }
    if (list.servers.length === 0) {
      route.router.push("/settings/servers/new");
      return;
    }
    const preferredId =
      list.serverScope.kind === "connection"
        ? list.serverScope.connectionId
        : route.currentThread?.connectionId.value;
    const connectionId = newChatDefaultServer(preferredId ?? null, list.servers);
    if (connectionId !== null) {
      openNewThread(connectionId, project.projectWorkspace.defaultProjectCwd(connectionId));
    }
  };
  const openSidebarProject = useEvent((selectedProject: SidebarProject): void => {
    if (!projectSelection.openSidebarProject(selectedProject)) {
      return;
    }
    list.listState.setMobileThreadQuery("");
    list.projectListState.setProjectListMode("active");
  });
  const openTerminals = useEvent((): void => {
    setTerminalsVisible(true);
    void refreshNativeTerminalInventory().catch(() => undefined);
  });
  const closeTerminals = useEvent((): void => {
    setTerminalsVisible(false);
  });
  const openDownloads = useEvent((): void => {
    setDownloadsOpenedAt(Date.now());
  });
  const closeDownloads = useEvent((): void => {
    setDownloadsOpenedAt(null);
  });
  const selectTerminal = useEvent((terminal: NativeTerminalSession): void => {
    const params = v1ThreadRouteParams({
      connectionId: terminal.connectionId,
      threadId: terminal.threadId,
    });
    if (params.status === "invalid") {
      return;
    }
    focusInteractiveTerminalSession(terminal);
    const session = terminalRouteSessions.open(threadRouteSessionOwner(params.value), {
      connectionId: terminal.connectionId,
      cwd: terminal.cwd,
      threadId: terminal.threadId,
    });
    setTerminalsVisible(false);
    route.router.push({
      params: {
        connectionId: terminal.connectionId,
        sessionId: session.id,
        threadId: terminal.threadId,
      },
      pathname: "/threads/[connectionId]/[threadId]/terminal",
    });
  });
  const closeTerminal = useEvent((sessionId: string): void => {
    closeInteractiveTerminalSession(sessionId);
  });
  const presentBrowserPage = useEvent(
    (
      destination: {
        readonly headers?: Readonly<Record<string, string>>;
        readonly title: string;
        readonly url: string;
      },
      thread: V1ThreadRouteParams | null,
    ) => {
      const session = browserRouteSessions.open(workspaceRouteSessionOwner, destination, thread);
      route.router.push({
        params: {
          sessionId: session.id,
          ...(thread === null
            ? {}
            : {
                connectionId: thread.connectionId.value,
                threadId: thread.threadId.value,
              }),
          ...(route.globalSearchSessionId === null
            ? {}
            : { globalSearchSessionId: route.globalSearchSessionId }),
        },
        pathname: "/browser/[sessionId]",
      });
    },
  );
  const openBrowser = useEvent<WorkspaceRouteResources["openBrowser"]>((title, url, headers) => {
    presentBrowserPage(
      { ...(headers === undefined ? {} : { headers }), title, url },
      route.currentThread,
    );
  });
  const openBrowserInThread = useEvent<WorkspaceRouteResources["openBrowserInThread"]>(
    (title, url, thread) => {
      presentBrowserPage({ title, url }, thread);
    },
  );
  const openBrowserTabs = useEvent<WorkspaceRouteResources["openBrowserTabs"]>((thread) => {
    const session = browserRouteSessions.resume(workspaceRouteSessionOwner, thread);
    route.router.push({
      params: {
        connectionId: thread.connectionId.value,
        sessionId: session.id,
        threadId: thread.threadId.value,
        ...(route.globalSearchSessionId === null
          ? {}
          : { globalSearchSessionId: route.globalSearchSessionId }),
      },
      pathname: "/browser/[sessionId]",
    });
  });
  const openPairingRoute = useEvent((initialCode: string): void => {
    const session = pairingRouteSessions.open(initialCode);
    route.router.push({
      params: { sessionId: session.id },
      pathname: "/settings/servers/new",
    });
  });
  useV1WorkspaceDeepLinks(openPairingRoute, list.selectThread);
  const openAddedConnection = useEvent((added: { readonly id: string }): void => {
    openNewThread(added.id, project.projectWorkspace.defaultProjectCwd(added.id));
  });
  const connectionActions = useConnectionActions(
    workspaceCapabilities.connection,
    list.settingsConnections,
    openAddedConnection,
  );
  const recovery = useRenderRecovery({
    actions: workspaceCapabilities.recovery,
    currentThread: route.currentThread,
    fallbackConnectionId:
      list.serverScope.kind === "connection" ? list.serverScope.connectionId : null,
    loadedThreadSummaries: list.loadedThreadSummaries,
    setActiveThreadId: list.selectThread,
  });
  const listActions = useThreadListActions(
    workspaceCapabilities.threadListActions,
    list.selectedThreadKey,
    list.selectThread,
  );
  const resources: WorkspaceRouteResources = {
    browserFeedback,
    connectionActions,
    connections,
    desktop,
    insets,
    list,
    listActions,
    openBrowser,
    openBrowserInThread,
    openBrowserTabs,
    openNewThread,
    pendingRequests,
    project,
    recovery,
    runtime,
    threadListSources,
    viewportWidth,
  };
  const searchVoiceConnectionId = resolveSearchVoiceConnectionId(list.serverScope, list.servers);
  const startSearchVoiceTranscription = useEvent<NonNullable<AppVoiceInputRuntime["startRemote"]>>(
    async (listener, options) => {
      if (searchVoiceConnectionId === null) {
        throw new Error("Connect a server to use voice input");
      }
      return features.composer.startVoiceTranscription(
        searchVoiceConnectionId,
        "",
        listener,
        options,
      );
    },
  );
  const searchVoiceRuntime = createSearchVoiceRuntime({
    connectionId: searchVoiceConnectionId,
    resources: runtime.resources,
    searchEntry,
    startRemote: startSearchVoiceTranscription,
  });
  const sidebarSearch = sidebarSearchContent({
    closeGlobalSearch,
    resources,
    route,
    searchEntry,
    searchVoiceRuntime,
    visible: searchVisible,
  });

  const threadListProps = {
    createSidebarThread,
    desktop,
    globalVoice,
    list,
    listActions,
    openDownloads,
    openGlobalSearch,
    openProjects: () => {
      route.router.push("/projects");
    },
    openSettings: () => {
      route.router.push("/settings");
    },
    openSidebarProject,
    openTerminals,
    project,
    refreshThreadListAccountRateLimits,
    sidebarSearch,
    threadListSources,
  };
  return (
    <OpenForgeLinkContext.Provider value={openForgeLink}>
      <WorkspaceListRouteShell
        listProps={threadListProps}
        onLayout={onWorkspaceLayout}
        resources={resources}
      />
      <WorkspaceTerminalSheet
        onClose={closeTerminals}
        onCloseTerminal={closeTerminal}
        onFocusTerminal={selectTerminal}
        servers={list.servers}
        threads={list.scopedThreads}
        visible={terminalsVisible}
      />
      <WorkspaceDownloadsSheet onClose={closeDownloads} openedAt={downloadsOpenedAt} />
    </OpenForgeLinkContext.Provider>
  );
}

type WorkspaceTerminalProps = Omit<
  Parameters<typeof ManageTerminalsSheet>[0],
  keyof OverlayLifetime
> & { readonly visible: boolean };
function WorkspaceTerminalSheet(props: WorkspaceTerminalProps) {
  const { visible, ...content } = props;
  return (
    <OverlayPresentation value={visible ? true : null}>
      {(_, lifetime) => <ManageTerminalsSheet {...content} {...lifetime} />}
    </OverlayPresentation>
  );
}

type WorkspaceDownloadsProps = { readonly onClose: () => void; readonly openedAt: number | null };

function WorkspaceDownloadsSheet(props: WorkspaceDownloadsProps) {
  return (
    <OverlayPresentation value={props.openedAt}>
      {(openedAt, lifetime) => (
        <DownloadsSheet {...lifetime} onClose={props.onClose} openedAt={openedAt} />
      )}
    </OverlayPresentation>
  );
}
