import type { Observable } from "@legendapp/state";
import { useObservable, useSelector } from "@legendapp/state/react";
import type { ReactElement, RefObject } from "react";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { useEvent } from "../../react/useEvent";
import { styles } from "./ThreadRow.styles";
import { ThreadSwipePlaceholder } from "./ThreadSwipeActions";

type SwipeableThreadRowProps = {
  readonly children: ReactElement;
  readonly renderActions: () => ReactElement;
  readonly swipeableRef: RefObject<SwipeableMethods | null>;
};

/** Reserves the measured gesture width before the first drag without mounting hidden buttons. */
export function SwipeableThreadRow(props: SwipeableThreadRowProps): ReactElement {
  const { children, renderActions, swipeableRef } = props;
  const exposed = useObservable(false);
  const reveal = useEvent(() => {
    exposed.set(true);
  });
  const hide = useEvent(() => {
    exposed.set(false);
  });
  return (
    <Swipeable
      childrenContainerStyle={styles.swipeChildren}
      containerStyle={styles.swipeContainer}
      dragOffsetFromLeftEdge={12}
      dragOffsetFromRightEdge={12}
      friction={1.8}
      leftThreshold={48}
      onSwipeableClose={hide}
      onSwipeableOpenStartDrag={reveal}
      onSwipeableWillOpen={reveal}
      overshootLeft={false}
      overshootRight={false}
      ref={swipeableRef}
      renderRightActions={() => (
        <SwipeActionsLane exposed={exposed} renderActions={renderActions} />
      )}
      rightThreshold={48}
    >
      {children}
    </Swipeable>
  );
}

type SwipeActionsLaneProps = {
  readonly exposed: Observable<boolean>;
  readonly renderActions: () => ReactElement;
};

function SwipeActionsLane(props: SwipeActionsLaneProps): ReactElement {
  return useSelector(props.exposed) ? props.renderActions() : <ThreadSwipePlaceholder />;
}
