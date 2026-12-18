"""Build the RN experiment in the supplied, dependency-installed CodeWide checkout."""

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

here = Path(__file__).resolve().parent
lab = here.parent
repo, out = (Path(arg).resolve() for arg in sys.argv[1:])
out.mkdir(parents=True, exist_ok=True)


def replace(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"Expected exactly one occurrence of {old!r}")
    return source.replace(old, new)


with tempfile.TemporaryDirectory(dir=out) as stage:
    variant = Path(stage)
    for name in ("Fixture.jsx", "Row.jsx", "Button.jsx", "corpus.js", "RichScroll.kt", "lab.gradle", "build.py"):
        shutil.copy(lab / name, variant / name)
    fixture = (variant / "Fixture.jsx").read_text()
    fixture = replace(
        fixture,
        'const rn = useEvent(() => setArm("rn"));',
        """const [extra, setExtra] = useState(null);
  const open = useEvent((mode) => {
    NativeModules.RichFirstFrame.afterFirst().then(() => {
      if (mode === "ahead" && ref.current) {
        const end = ref.current.getState().endBuffered;
        if (end < 0 || !Number.isInteger(end)) throw Error("Missing mounted list range");
        const indices = Array.from({length: Math.min(14, rows.length-end-1)}, (_, n) => end+n+1);
        NativeModules.RichFirstFrame.stamp("PREPARE " + end + " " + indices.length);
        setExtra({indices});
      }
    });
    setArm(mode);
  });
  const rn = useEvent(() => open("rn"));""",
    )
    fixture = replace(
        fixture,
        'const native = useEvent(() => setArm("native"));',
        'const ahead = useEvent(() => open("ahead"));',
    )
    fixture = replace(
        fixture,
        '<Button action={native} label="Native" />',
        '<Button action={ahead} label="Ahead" />',
    )
    fixture = replace(
        fixture, '{arm === "rn" && (', '{(arm === "rn" || arm === "ahead") && ('
    )
    fixture = replace(
        fixture, 'if (arm === "rn") {', "if (ref.current) {"
    )
    # dataVersion asks this pinned LegendList version to recalculate the render range.
    # Updating alwaysRender by itself only updates the policy for a future calculation.
    fixture = replace(
        fixture,
        "            estimatedItemSize={estimatedRowHeight}",
        """            alwaysRender={extra ?? undefined}
            dataVersion={extra ? 1 : 0}
            estimatedItemSize={estimatedRowHeight}""",
    )
    (variant / "Fixture.jsx").write_text(fixture)
    (variant / "lab.gradle").write_text(
        replace(
            (variant / "lab.gradle").read_text(),
            "'.richscroll'",
            "'.richscrollrnprefetch'",
        )
    )
    build = (variant / "build.py").read_text()
    build = replace(build, "repo = here.parents[3]", f"repo = Path({str(repo)!r})")
    build = replace(
        build,
        'path = package / "remote/CodeWidePackage.kt"',
        f"""shutil.copy({str(here / "FirstFrame.kt")!r},package/"rendering/FirstFrame.kt")
path = package / "remote/CodeWidePackage.kt"
insert(path, "      CodeWideModule(reactContext),", "\\n      dev.codewide.app.rendering.FirstFrameModule(reactContext),")""",
    )
    build = replace(
        build,
        "    richRange.handle(this, e)",
        "    dev.codewide.app.rendering.FirstFrame.touch(this, e)\n    richRange.handle(this, e)",
    )
    (variant / "build.py").write_text(build)
    subprocess.run([sys.executable, variant / "build.py", out], check=True)
