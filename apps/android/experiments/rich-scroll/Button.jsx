import React from "react";
import { Pressable, Text } from "react-native";

const styles = {
  button: { alignItems: "center", flex: 1, justifyContent: "center" },
  label: { color: "white" },
};

export function Button(props) {
  return (
    <Pressable onPress={props.action} style={styles.button}>
      <Text style={styles.label}>{props.label}</Text>
    </Pressable>
  );
}
