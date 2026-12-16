import { useNavigationContainerRef } from "expo-router";
import { useSyncExternalStore } from "react";

import type { NavigationState, PartialState } from "expo-router/build/react-navigation/routers";
import type { SidebarProject } from "../features/projects/sidebarProjects";
import { useEvent } from "../react/useEvent";
import { projectListRouteSessions } from "../services/projects/projectListRouteSession";
import { routeSessionIdParam } from "../services/threads/threadRouteParams";
import { useAppNotice } from "../ui/useAppNotice";
import { workspaceThreadsCatalogState } from "./workspaceThreadsRouteState";

/** Reads catalog history independently of the workspace's focused conversation or overlay. */
function workspaceCatalogState(
  state: NavigationState | undefined,
): NavigationState | PartialState<NavigationState> | undefined {
  const catalog = workspaceThreadsCatalogState(state);
  return catalog.status === "ready" ? catalog.state : undefined;
}

/** Returns the active catalog payload; detail route parameters are not a second selection owner. */
export function workspaceProjectSessionId(state: NavigationState | undefined): string | null {
  const catalog = workspaceCatalogState(state);
  if (catalog === undefined) {
    return null;
  }
  const selected = catalog.routes[catalog.index ?? 0];
  if (selected?.name !== "project/[sessionId]") {
    return null;
  }
  return projectSessionParam(selected.params);
}

function projectSessionParam(params: NavigationState["routes"][number]["params"]): string | null {
  const id = params !== undefined && "sessionId" in params ? params.sessionId : undefined;
  const parsed = routeSessionIdParam(typeof id === "string" ? id : undefined);
  return parsed.status === "valid" ? parsed.value.value : null;
}

function currentRootState(
  navigation: ReturnType<typeof useNavigationContainerRef>,
): NavigationState | undefined {
  return navigation.isReady() ? navigation.getRootState() : undefined;
}

/** Subscribes to catalog changes even when a different workspace destination stays focused. */
export function useWorkspaceProjectSessionId(): string | null {
  const navigation = useNavigationContainerRef();
  const subscribe = useEvent((onChange: () => void) => navigation.addListener("state", onChange));
  const snapshot = () => workspaceProjectSessionId(currentRootState(navigation));
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Dispatches to the existing catalog stack without focusing or replacing the selected chat. */
export function useWorkspaceProjectNavigation(sessionId: string | null): {
  readonly closeSidebarProject: () => void;
  readonly openSidebarProject: (project: SidebarProject) => boolean;
  readonly sidebarProject: SidebarProject | null;
} {
  const navigation = useNavigationContainerRef();
  const notice = useAppNotice();
  const openSidebarProject = useEvent((project: SidebarProject): boolean => {
    const catalog = workspaceCatalogState(currentRootState(navigation));
    if (catalog?.key === undefined) {
      notice.show({ label: "Couldn’t open the project. Try again.", variant: "error" });
      return false;
    }
    const session = projectListRouteSessions.open(project);
    navigation.dispatch({
      payload: { name: "project/[sessionId]", params: { sessionId: session.id } },
      target: catalog.key,
      type: (catalog.index ?? 0) === 0 ? "PUSH" : "REPLACE",
    });
    return true;
  });
  const closeSidebarProject = useEvent((): void => {
    const catalog = workspaceCatalogState(currentRootState(navigation));
    if (catalog?.key === undefined) {
      return;
    }
    navigation.dispatch({ target: catalog.key, type: "POP_TO_TOP" });
  });
  return {
    closeSidebarProject,
    openSidebarProject,
    sidebarProject:
      sessionId === null ? null : (projectListRouteSessions.get(sessionId)?.project ?? null),
  };
}
