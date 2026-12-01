import { render as renderNative } from "@testing-library/react-native";
import type { ReactElement, ReactNode } from "react";
import type { SidebarProject } from "../src/features/projects/sidebarProjects";

export const project: SidebarProject = {
  connectionId: "server",
  key: "server:/repo",
  lastUsedAt: 1,
  name: "Repo",
  path: "/repo",
  pinned: true,
  serverLabel: null,
  subtitle: "/repo",
  unread: true,
};

export const management = {
  servers: [{ id: "server", name: "Buddy" }],
  onMove: jest.fn(async () => undefined),
  onBrowse: jest.fn(),
};

function TestProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function render(element: ReactElement) {
  return renderNative(element, { wrapper: TestProvider });
}
