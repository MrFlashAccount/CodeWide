import { Fragment, useState, type ReactNode } from "react";

import { useEvent } from "../react/useEvent";

/** The native surface releases this particular presentation when dismissal finishes. */
export type OverlayLifetime = {
  readonly isOpen: boolean;
  readonly onDismissed: () => void;
};

type OverlayPresentationProps<Value> = {
  readonly children: (value: Value, lifetime: OverlayLifetime) => ReactNode;
  readonly value: Value | null;
};

/** Opens on the first render, retaining the session's input until its exit animation finishes. */
export function OverlayPresentation<Value>(props: OverlayPresentationProps<Value>): ReactNode {
  const { children, value } = props;
  const [session, setSession] = useState({ generation: 0, retained: value, value });
  const release = useEvent((generation: number) => {
    setSession((current) =>
      current.generation === generation && current.retained !== null
        ? { ...current, retained: null }
        : current,
    );
  });
  if (value !== session.value) {
    setSession({
      generation: session.generation + (session.value === null ? 1 : 0),
      retained: value ?? session.retained,
      value,
    });
    return null;
  }
  const retained = value ?? session.retained;
  return retained === null ? null : (
    <Fragment key={session.generation}>
      {children(retained, {
        isOpen: value !== null,
        onDismissed: () => {
          release(session.generation);
        },
      })}
    </Fragment>
  );
}
