import { createContext, use } from "react";

/** Only screens consuming persisted PR data wait for this process-owned restore. */
export const ForgeCacheRestoreContext = createContext<Promise<void> | null>(null);

/** Keeps a cold review or catalog read on the hydrated snapshot. */
export function useForgeCacheRestore(): void {
  const pending = use(ForgeCacheRestoreContext);
  if (pending !== null) {
    use(pending);
  }
}
