"""Produce a local-only, debug-signed, release-shaped APK with both renderers."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

here = Path(__file__).resolve().parent
repo = here.parents[3]
out = Path(sys.argv[1]).resolve()
out.mkdir(parents=True, exist_ok=True)
java = out / "java"
shutil.copytree(
    repo / "apps/android/android/app/src/main/java", java, dirs_exist_ok=True
)
package = java / "dev/codewide/app"
shutil.copy(here / "RichScroll.kt", package / "rendering")


def insert(path, key, extra):
    text = path.read_text()
    if text.count(key) != 1:
        raise ValueError(f"Expected one {key} in {path.name}")
    path.write_text(text.replace(key, key + extra))


path = package / "remote/CodeWidePackage.kt"
insert(
    path,
    "      MarkdownListManager(),",
    "\n      dev.codewide.app.rendering.RichScrollManager(),",
)
insert(
    path,
    "      CodeWideModule(reactContext),",
    "\n      dev.codewide.app.rendering.RichScrollProbe(reactContext),",
)
insert(
    package / "MainActivity.kt",
    "class MainActivity : ReactActivity() {",
    """
  private val richRange = dev.codewide.app.rendering.RichScrollRange()
  private var scrollStartY = 0f
  private var trackingDrag = false
  private var markedMove = false
  private var lastMovingTime = 0L
  private var lastY = 0f
  override fun dispatchTouchEvent(e: android.view.MotionEvent): Boolean {
    richRange.handle(this, e)
    when(e.actionMasked) {
      android.view.MotionEvent.ACTION_DOWN -> { scrollStartY = e.rawY; lastY = e.rawY; trackingDrag = true; markedMove = false }
      android.view.MotionEvent.ACTION_MOVE -> if(trackingDrag) {
        if(e.rawY != lastY) { lastMovingTime = e.eventTime; lastY = e.rawY }
        if(!markedMove && kotlin.math.abs(e.rawY-scrollStartY)>12) {
        android.util.Log.i("RichScrollTouch", "MOVE " + e.eventTime); markedMove = true
        }
      }
      android.view.MotionEvent.ACTION_UP -> if(trackingDrag && markedMove) {
        android.util.Log.i("RichScrollTouch", "END " + lastMovingTime); trackingDrag = false
      }
    }
    return super.dispatchTouchEvent(e)
  }
""",
)
env = dict(
    os.environ,
    CW_SCROLL_BUILD=str(out),
    CW_SCROLL_ENTRY=str(here / "Fixture.jsx"),
    NODE_ENV="production",
    EXPO_NO_TELEMETRY="1",
)
# Expo scopes the production React Compiler to src/ and app/. Use the actual
# production compiler predicate, including for the benchmark row renderer.
with tempfile.TemporaryDirectory(
    prefix="rich-scroll-bench-", dir=repo / "apps/android/src"
) as entry:
    target = Path(entry)
    for name in ("Fixture.jsx", "Row.jsx", "Button.jsx", "corpus.js"):
        shutil.copy(here / name, target / name)
    env["CW_SCROLL_ENTRY"] = str(target / "Fixture.jsx")
    subprocess.run(
        [
            "sh",
            repo / "scripts/android-gradle.sh",
            ":app:assemblePreview",
            "-I",
            here / "lab.gradle",
            "-PreactNativeArchitectures=x86_64",
            "--max-workers=4",
            "--console=plain",
        ],
        cwd=repo,
        env=env,
        check=True,
    )
print(out / "app-build/outputs/apk/preview/app-preview.apk")
