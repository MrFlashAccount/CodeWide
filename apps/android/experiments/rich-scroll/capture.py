"""Capture matched drag paths on an explicitly selected emulator, using a local lab APK."""

import argparse
import csv
import json
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("out", type=Path)
parser.add_argument("--adb", default="adb")
parser.add_argument("--serial", required=True)
parser.add_argument("--apk", type=Path, required=True)
parser.add_argument("--driver", type=Path, required=True)
parser.add_argument("--pairs", type=int, default=4)
parser.add_argument("--passes", type=int, default=3)
parser.add_argument("--steps", type=int, default=3)
args = parser.parse_args()
pkg = "dev.codexremote.app.richscroll"
args.out.mkdir(parents=True, exist_ok=False)


def adb(*cmd, **kwargs):
    return subprocess.check_output([args.adb, "-s", args.serial, *cmd], **kwargs)


def shell(*cmd):
    return adb("shell", *cmd, text=True).strip()


def save(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2))


def toolbar():
    for _ in range(6):
        dump = shell("uiautomator", "dump", "/data/local/tmp/cw-rich-ui.xml")
        if "dumped" not in dump:
            continue
        xml = ET.fromstring(shell("cat", "/data/local/tmp/cw-rich-ui.xml"))
        buttons = {}
        for node in xml.iter("node"):
            for name in ("RN", "Native", "Top", "Next", "Probe"):
                if name in (node.get("text"), node.get("content-desc")):
                    x, y, r, b = map(int, re.findall(r"\d+", node.get("bounds")))
                    buttons[name] = (str((x + r) // 2), str((y + b) // 2))
        if len(buttons) == 5:
            return buttons
        time.sleep(0.5)
    raise RuntimeError("Missing benchmark toolbar")


def last_probe():
    log = shell("logcat", "-d", "-v", "monotonic", "-s", "RichScrollProbe:I")
    return next((line for line in reversed(log.splitlines()) if "rows=" in line), "")


def probe(buttons, arm):
    previous = last_probe()
    shell("input", "tap", *buttons["Probe"])
    for _ in range(20):
        line = last_probe()
        if line != previous:
            break
        time.sleep(0.12)
    if line == previous or f"arm={arm} " not in line:
        raise ValueError("Missing probe")
    rows = {
        int(i): (int(top), int(height))
        for i, top, height in re.findall(r"(\d+):(-?\d+):(\d+)", line.split("rows=")[1])
    }
    value = {
        k: int(v) for k, v in re.findall(r"(total|mounted|created|bound)=(\d+)", line)
    }
    value["viewport"] = list(
        map(int, re.search(r"viewport=([\d -]+) mounted", line)[1].split())
    )
    value["rows"] = rows
    if not 0 < len(rows) <= value["mounted"] < value["total"] // 3:
        raise ValueError(f"Unbounded or empty list: {line}")
    return value


def frames():
    result = []
    raw = shell("dumpsys", "gfxinfo", pkg, "framestats")
    for group in raw.split("---PROFILEDATA---")[1::2]:
        for row in csv.DictReader(group.strip().splitlines()):
            if (
                row.get("Flags") == "0"
                and row["FrameCompleted"].isdigit()
                and 0 < int(row["IntendedVsync"]) < int(row["FrameCompleted"]) < 9e18
            ):
                result.append(
                    {
                        k: int(row[k])
                        for k in (
                            "FrameTimelineVsyncId",
                            "FrameCompleted",
                            "IntendedVsync",
                            "FrameDeadline",
                        )
                    }
                )
    return result


trace = """
buffers { size_kb: 16384 fill_policy: RING_BUFFER }
data_sources { config {name:"android.surfaceflinger.frametimeline"} }
data_sources { config {name:"android.log" android_log_config { filter_tags:"RichScrollTouch" filter_tags:"RichScrollRange" }} }
duration_ms: 240000
write_into_file: true
"""


def screenshot(path):
    path.write_bytes(adb("exec-out", "screencap", "-p"))


def run_arm(pair, arm):
    directory = args.out / f"{pair:02d}-{arm}"
    directory.mkdir()
    shell("am", "force-stop", pkg)
    shell("am", "start", "-W", "-n", pkg + "/dev.codewide.app.MainActivity")
    buttons = toolbar()
    shell("input", "tap", *buttons["RN" if arm == "rn" else "Native"])
    time.sleep(1.4)
    baseline = probe(buttons, arm)
    if baseline["rows"].get(0, (None,))[0] != 0:
        raise ValueError(baseline)
    name = f"richscroll{pair}{arm}{time.monotonic_ns()}"
    remote = "/data/misc/perfetto-traces/" + name
    adb(
        "shell",
        "perfetto",
        "--txt",
        "-c",
        "-",
        "--detach=" + name,
        "-o",
        remote,
        input=trace.encode(),
    )
    records = []
    try:
        for iteration in range(args.passes):
            if iteration:
                shell("input", "tap", *buttons["Top"])
                time.sleep(0.7)
            before = probe(buttons, arm)
            if baseline["rows"] != before["rows"]:
                raise ValueError(("Reset failed", before))
            if iteration == 0:
                screenshot(directory / "start.png")
            for step in range(args.steps):
                if step:
                    shell("input", "tap", *buttons["Next"])
                    time.sleep(0.65)
                    before = probe(buttons, arm)
                anchor = before["rows"].get(step * 14)
                if anchor is None or abs(anchor[0]) > 3:
                    raise ValueError(("Wrong starting anchor", step, before))
                if iteration == 0:
                    screenshot(directory / f"anchor{step}.png")
                shell("dumpsys", "gfxinfo", pkg, "reset")
                status = shell(
                    "am", "instrument", "-w", "dev.codewide.scrollbench/.Drag"
                )
                if (
                    "drag=complete" not in status
                    or "INSTRUMENTATION_CODE: -1" not in status
                ):
                    raise ValueError(status[-1500:])
                raw = frames()
                after = probe(buttons, arm)
                if min(after["rows"]) <= min(before["rows"]):
                    raise ValueError(("Did not advance", before, after))
                if iteration == 0:
                    screenshot(directory / f"step{step + 1}.png")
                records.append(
                    {
                        "iteration": iteration,
                        "step": step + 1,
                        "before": before,
                        "after": after,
                        "frames": raw,
                    }
                )
                save(directory / "samples.json", records)
                before = after
            print(
                f"{pair} {arm} pass {iteration + 1}: ends at row {min(before['rows'])}",
                flush=True,
            )
    finally:
        try:
            shell("perfetto", "--attach=" + name, "--stop")
        finally:
            # Detach/stop acknowledges before the consumer makes the trace file visible.
            for attempt in range(8):
                try:
                    adb(
                        "pull",
                        remote,
                        str(directory / "frames.perfetto-trace"),
                        stderr=subprocess.STDOUT,
                    )
                    break
                except subprocess.CalledProcessError:
                    if attempt == 7:
                        raise
                    time.sleep(0.35)
    return directory


if shell("getprop", "ro.kernel.qemu") != "1":
    raise ValueError("Select the dedicated lab emulator")
adb("install", "-r", str(args.apk))
adb("install", "-r", str(args.driver))
save(
    args.out / "device.json",
    {
        "serial": args.serial,
        "model": shell("getprop", "ro.product.model"),
        "api": shell("getprop", "ro.build.version.sdk"),
        "fingerprint": shell("getprop", "ro.build.fingerprint"),
        "size": shell("wm", "size"),
        "density": shell("wm", "density"),
        "gpu": next(
            (
                x.strip()
                for x in shell("dumpsys", "SurfaceFlinger").splitlines()
                if x.strip().startswith("GLES:")
            ),
            "",
        ),
        "display_period_ns": int(
            shell("dumpsys", "SurfaceFlinger", "--latency").splitlines()[0]
        ),
        "displays": [
            x.strip()
            for x in shell("dumpsys", "display").splitlines()
            if "mActiveModeId" in x or "renderFrameRate" in x and "Built-in Screen" in x
        ][:5],
    },
)
for pair in range(1, args.pairs + 1):
    for arm in ("rn", "native") if pair % 2 else ("native", "rn"):
        run_arm(pair, arm)
shell("am", "force-stop", pkg)
