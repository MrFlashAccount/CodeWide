"""Build the Android shell test driver into a dex jar for adb push."""

import os
import subprocess
import sys
import tempfile
from pathlib import Path

here = Path(__file__).resolve().parent
out = Path(sys.argv[1]).resolve()
out.mkdir(parents=True, exist_ok=True)
sdk = Path(
    os.environ.get(
        "ANDROID_HOME", Path.home() / ".local/share/codewide-toolchains/android-sdk"
    )
)
jdk = Path(
    os.environ.get(
        "JAVA_HOME", Path.home() / ".gradle/jdks/eclipse_adoptium-17-amd64-linux.2"
    )
)
platform = sdk / "platforms/android-36/android.jar"
with tempfile.TemporaryDirectory(dir=out) as name:
    classes = Path(name)
    subprocess.run(
        [
            jdk / "bin/javac",
            "--release",
            "8",
            "-cp",
            platform,
            "-d",
            classes,
            here / "Signal.java",
        ],
        check=True,
    )
    subprocess.run(
        [
            sdk / "build-tools/36.0.0/d8",
            "--min-api",
            "29",
            "--lib",
            platform,
            "--output",
            out / "input.jar",
            *classes.rglob("*.class"),
        ],
        check=True,
        env={
            **os.environ,
            "JAVA_HOME": str(jdk),
            "PATH": str(jdk / "bin") + ":" + os.environ["PATH"],
        },
    )
