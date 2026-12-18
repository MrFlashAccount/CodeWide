import type {
  PortForwardingManagerProps,
  PortForwardingProfile,
} from "../src/features/ports/portForwardingContract";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { PortForwardingManager } from "../src/features/ports/PortForwardingManager";
import { AppList } from "../src/ui/AppList";
import { AppListRow } from "../src/ui/AppListRow";
import { listRowHeight } from "../src/ui/AppListRow.types";

function discoveredPort(port: number): PortForwardingManagerProps["discoveredPorts"][number] {
  return {
    port,
    name: "Dev server",
    group: "Development",
    details: "",
    process: "node",
    pid: 42,
    cwd: null,
    kind: "node",
    forwardingKey: port.toString(16).padStart(64, "0"),
    defaultForwardingEnabled: true,
  };
}

const profile: PortForwardingProfile = {
  enabled: true,
  error: null,
  id: "profile",
  label: "Dev server",
  localPort: 43_000,
  preference: "included",
  preferredLocalPort: null,
  previewUrl: "http://127.0.0.1:43000/",
  remoteHost: "127.0.0.1",
  remotePort: 3000,
  serviceKey: null,
  status: "live",
};
const defaults: PortForwardingManagerProps = {
  serverName: "Test",
  profiles: [profile],
  discoveredPorts: [discoveredPort(3000)],
  discoveryStatus: "ready",
  discoveryError: null,
  onOpenBrowser: jest.fn(),
  onSelectPort: jest.fn(),
  onExcludePort: jest.fn(),
  onAdd: jest.fn(),
  onEdit: jest.fn(),
  onStart: jest.fn(),
  onStop: jest.fn(),
  onReconnect: jest.fn(),
  onRemove: jest.fn(),
  onSetPreference: jest.fn(),
};

it("virtualizes individual ports and headers through the standard list", () => {
  const view = render(<PortForwardingManager {...defaults} />);
  const list = view.UNSAFE_getByType(AppList);
  expect(list.props["virtualized"]).toBe(true);
  expect(list.props["data"]).toHaveLength(2);
  expect(view.UNSAFE_getByType(AppListRow).props["fixedHeight"]).toBe(listRowHeight.double);
  fireEvent.press(view.getByLabelText("Dev server, Live"));
  expect(defaults.onOpenBrowser).toHaveBeenCalledWith(profile.label, profile.previewUrl);
});

it("rounds only the outer rows in a port group", () => {
  const profiles = [
    { ...profile, id: "first", label: "First", remotePort: 3001 },
    { ...profile, id: "middle", label: "Middle", remotePort: 3002 },
    { ...profile, id: "last", label: "Last", remotePort: 3003 },
  ];
  const view = render(
    <PortForwardingManager
      {...defaults}
      discoveredPorts={profiles.map((entry) => discoveredPort(entry.remotePort))}
      profiles={profiles}
    />,
  );
  expect(view.UNSAFE_getAllByType(AppListRow).map((row) => row.props["position"])).toEqual([
    "first",
    "middle",
    "last",
  ]);
});

it("reserves a fixed two-line error area and updates it when a port recovers", () => {
  const view = render(
    <PortForwardingManager
      {...defaults}
      profiles={[{ ...profile, error: "Upstream closed", status: "error" }]}
    />,
  );
  expect(view.getByText("Upstream closed")).toBeVisible();
  view.rerender(<PortForwardingManager {...defaults} />);
  expect(view.queryByText("Upstream closed")).toBeNull();
});

it("removes disappeared services from the visible list even when a stale profile remains", () => {
  const view = render(<PortForwardingManager {...defaults} />);
  expect(view.getByLabelText("Dev server, Live")).toBeVisible();
  view.rerender(<PortForwardingManager {...defaults} discoveredPorts={[]} />);
  expect(view.queryByLabelText("Dev server, Live")).toBeNull();
  expect(view.queryByText("Saved ports")).toBeNull();
  expect(view.getByText("Active 0")).toBeVisible();
});

it("hides an unavailable forward until it recovers without listing it as available", () => {
  const unavailable = { ...profile, error: "Service changed", status: "unavailable" as const };
  const view = render(<PortForwardingManager {...defaults} profiles={[unavailable]} />);
  expect(view.queryByLabelText("Dev server, Unavailable")).toBeNull();
  expect(view.queryByText("Service changed")).toBeNull();
  expect(view.getByText("Active 0")).toBeVisible();
  expect(view.getByText("Available 0")).toBeVisible();

  view.rerender(<PortForwardingManager {...defaults} />);
  expect(view.getByLabelText("Dev server, Live")).toBeVisible();
  expect(view.getByText("Active 1")).toBeVisible();
});

it("keeps exclusion separate from forwarding and restores both actions after failure", async () => {
  const candidate = { ...discoveredPort(3000), defaultForwardingEnabled: false };
  let rejectExclusion = (_cause: Error): void => {};
  const exclusion = new Promise<void>((_resolve, reject) => {
    rejectExclusion = reject;
  });
  const onSelectPort = jest.fn(async () => {});
  const onExcludePort = jest.fn(() => exclusion);
  const view = render(
    <PortForwardingManager
      {...defaults}
      discoveredPorts={[candidate]}
      onExcludePort={onExcludePort}
      onSelectPort={onSelectPort}
      profiles={[]}
    />,
  );
  fireEvent.press(view.getByText("Available 1"));
  fireEvent.press(view.getByLabelText("Exclude Dev server port 3000"));
  expect(onExcludePort).toHaveBeenCalledWith(candidate);
  expect(onSelectPort).not.toHaveBeenCalled();
  expect(view.getByLabelText("Forward Dev server port 3000")).toBeDisabled();
  expect(view.queryByLabelText("Exclude Dev server port 3000")).toBeNull();
  await act(async () => {
    rejectExclusion(new Error("Exclusion failed"));
  });
  expect(view.getByLabelText("Exclude Dev server port 3000")).toBeVisible();
  expect(view.getByText("Exclusion failed")).toBeVisible();
  fireEvent.press(view.getByLabelText("Forward Dev server port 3000"));
  await waitFor(() => {
    expect(onSelectPort).toHaveBeenCalledWith(candidate);
  });
  expect(onExcludePort).toHaveBeenCalledTimes(1);
});

it("opens the anchored profile actions without opening the preview", async () => {
  const onOpenBrowser = jest.fn();
  const onStop = jest.fn(async () => {});
  const view = render(
    <PortForwardingManager {...defaults} onOpenBrowser={onOpenBrowser} onStop={onStop} />,
  );
  fireEvent.press(view.getByLabelText("Forwarding actions Dev server"));
  expect(onOpenBrowser).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText("Forwarding actions Dev server: Stop"));
  await waitFor(() => {
    expect(onStop).toHaveBeenCalledWith(profile.id);
  });
  expect(onOpenBrowser).not.toHaveBeenCalled();
});
