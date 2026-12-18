#!/bin/sh
set -eu
dest=${1:?output directory}
sdk=${ANDROID_HOME:-"$HOME/.local/share/codewide-toolchains/android-sdk"}
jdk=${JAVA_HOME:-"$HOME/.gradle/jdks/eclipse_adoptium-17-amd64-linux.2"}
platform="$sdk/platforms/android-36/android.jar"
tools="$sdk/build-tools/36.0.0"
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
mkdir -p "$dest/classes" "$dest/dex"
dest=$(cd "$dest" && pwd)
export JAVA_HOME="$jdk" PATH="$jdk/bin:$PATH"
javac --release 8 -cp "$platform" -d "$dest/classes" "$here/Drag.java"
"$tools/d8" --min-api 29 --lib "$platform" --output "$dest/dex" "$dest/classes/dev/codewide/scrollbench/Drag.class"
"$tools/aapt2" link -I "$platform" --manifest "$here/DriverManifest.xml" -o "$dest/unsigned.apk"
(cd "$dest/dex" && jar uf "$dest/unsigned.apk" classes.dex)
"$tools/zipalign" -f 4 "$dest/unsigned.apk" "$dest/aligned.apk"
# AGP's standard local debug key is stable across output directories.
debug_key=${CW_BENCH_DEBUG_KEYSTORE:-"$HOME/.android/debug.keystore"}
if [ ! -f "$debug_key" ]; then
  echo "Build the benchmark app first to initialize the Android debug keystore." >&2
  exit 1
fi
"$tools/apksigner" sign --ks "$debug_key" --ks-pass pass:android --out "$dest/drag.apk" "$dest/aligned.apk"
