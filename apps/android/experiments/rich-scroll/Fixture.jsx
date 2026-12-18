import React, { useRef, useState } from "react";
import {
  AppRegistry,
  NativeModules,
  PixelRatio,
  requireNativeComponent,
  View,
  useWindowDimensions,
} from "react-native";
import { hide } from "expo-splash-screen";
import { LegendList } from "@legendapp/list/react-native";
import { useEvent } from "../../src/react/useEvent";
import { Row } from "./Row";
import { Button } from "./Button";
import { makeRows } from "./corpus";

const rows = makeRows();
const NativeList = requireNativeComponent("RichScrollList");
const key = (item) => item.id;
const draw = ({ item }) => <Row item={item} />;
const topInset = 36;
const bottomInset = 24;
const controlsHeight = 44;
const styles = {
  container: {
    backgroundColor: "#121820",
    flex: 1,
    paddingBottom: bottomInset,
    paddingTop: topInset,
  },
  controls: { flexDirection: "row", height: controlsHeight },
  viewport: { flex: 1 },
};
const estimatedRowHeight = 44;
const minimumDrawDistance = 250;
const alignmentStep = 14;

export default function App() {
  const [arm, setArm] = useState(null);
  const [alignment, setAlignment] = useState({ index: 0, sequence: 0 });
  const ref = useRef(null);
  const { height } = useWindowDimensions();
  function align(index) {
    if (arm === "rn") {
      ref.current.scrollToIndex({ animated: false, index, viewPosition: 0 });
    }
    setAlignment({ index, sequence: alignment.sequence + 1 });
  }
  const rn = useEvent(() => setArm("rn"));
  const native = useEvent(() => setArm("native"));
  const top = useEvent(() => align(0));
  const next = useEvent(() => align(alignment.index + alignmentStep));
  const probe = useEvent(() =>
    NativeModules.RichScrollProbe.inspect(String(arm), rows.length, PixelRatio.get()),
  );
  return (
    <View
      collapsable={false}
      nativeID="codewide-startup-surface"
      onLayout={hide}
      style={styles.container}
    >
      <View style={styles.controls}>
        <Button action={rn} label="RN" />
        <Button action={native} label="Native" />
        <Button action={top} label="Top" />
        <Button action={next} label="Next" />
        <Button action={probe} label="Probe" />
      </View>
      <View collapsable={false} style={styles.viewport} testID="rich-viewport">
        {arm === "rn" && (
          <LegendList
            data={rows}
            drawDistance={Math.max(minimumDrawDistance, height)}
            estimatedItemSize={estimatedRowHeight}
            keyExtractor={key}
            recycleItems={false}
            ref={ref}
            renderItem={draw}
            showsVerticalScrollIndicator={false}
          />
        )}
        {arm === "native" && (
          <NativeList alignment={alignment} rows={rows} style={styles.viewport} />
        )}
      </View>
    </View>
  );
}
AppRegistry.registerComponent("main", () => App);
