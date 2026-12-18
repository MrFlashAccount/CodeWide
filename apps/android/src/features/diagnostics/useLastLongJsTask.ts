import { useSyncExternalStore } from "react";
import { useConstant } from "../../react/useConstant";

type TaskEntries = { readonly getEntries: () => readonly { readonly duration: number }[] };
type TaskFilter = { readonly type: "longtask" };
type TaskObserver = {
  readonly disconnect: () => void;
  readonly observe: (options: TaskFilter) => void;
};

type TaskObserverConstructor = {
  new (receive: (entries: TaskEntries) => void): TaskObserver;
  readonly supportedEntryTypes: readonly string[];
};

// RN installs the standard observer on the runtime. Its native TS declarations omit this global.
declare const PerformanceObserver: TaskObserverConstructor;
function createLongTaskMonitor() {
  const Observer = "PerformanceObserver" in globalThis ? PerformanceObserver : undefined;
  const available = Observer?.supportedEntryTypes.includes("longtask") === true;
  let duration: number | null = available ? 0 : null;
  return {
    read: () => duration,
    subscribe: (notify: () => void) => {
      if (Observer === undefined || !available) {
        return () => undefined;
      }
      const observer = new Observer((entries) => {
        const last = entries.getEntries().at(-1);
        if (last !== undefined) {
          duration = last.duration;
          notify();
        }
      });
      observer.observe({ type: "longtask" });
      return () => {
        observer.disconnect();
      };
    },
  };
}

/** Duration of the last JS long task observed while this panel was open, zero before the first. */
export function useLastLongJsTask(): number | null {
  const monitor = useConstant(createLongTaskMonitor);
  return useSyncExternalStore(monitor.subscribe, monitor.read, monitor.read);
}
