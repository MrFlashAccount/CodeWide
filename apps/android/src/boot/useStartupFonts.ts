import Ionicons from "@expo/vector-icons/Ionicons";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useFonts } from "expo-font";

import medium from "../../assets/fonts/RobotoFlex-Medium.ttf";
import regular from "../../assets/fonts/RobotoFlex-Regular.ttf";
import semibold from "../../assets/fonts/RobotoFlex-SemiBold.ttf";

/** Hosts without Android's bundled font directory register the UI families with Expo. */
export function useStartupFonts(): boolean {
  const [loaded, error] = useFonts({
    ...Ionicons.font,
    ...MaterialIcons.font,
    "RobotoFlex-Medium": medium,
    "RobotoFlex-Regular": regular,
    "RobotoFlex-SemiBold": semibold,
  });
  return loaded || error !== null;
}
