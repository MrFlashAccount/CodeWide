"""One RN process per trial; the driver taps the destination and waits on its frame callback."""

import argparse
import csv
import json
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument("out", type=Path)
p.add_argument("--adb", default="adb")
p.add_argument("--serial", required=True)
p.add_argument("--pairs", type=int, default=5)
p.add_argument("--audit", action="store_true")
p.add_argument("--quiet", action="store_true")
p.add_argument("--delays", nargs="+", type=int, default=[20, 600])
p.add_argument("--reverse", action="store_true")
p.add_argument(
    "--control",
    action="store_true",
    help="Include the RN jump-and-return positive control",
)
p.add_argument("--device-jar", default="/data/local/tmp/cw-rich-input.jar")
p.add_argument(
    "--detailed",
    action="store_true",
    help="Record independent RenderThread and Skia attribution traces",
)
a = p.parse_args()
if a.control and min(a.delays) < 3200:
    p.error("Control sequence requires at least 3200 ms")
a.out.mkdir(parents=True, exist_ok=False)
pkg = "dev.codexremote.app.richscrollrnprefetch"


def adb(*cmd, **kwargs):
    return subprocess.check_output([a.adb, "-s", a.serial, *map(str, cmd)], **kwargs)


def shell(*cmd):
    return adb("shell", *cmd, text=True).strip()


def save(f, data):
    f.write_text(json.dumps(data, indent=2))


def toolbar():
    for _ in range(6):
        xml = shell("uiautomator", "dump", "/data/local/tmp/cw-rich-first.xml")
        if "dumped" not in xml:
            continue
        tree = ET.fromstring(shell("cat", "/data/local/tmp/cw-rich-first.xml"))
        pts = {}
        for n in tree.iter("node"):
            for name in ("RN", "Ahead", "Probe", "Top", "Next"):
                if name in (n.get("text"), n.get("content-desc")):
                    x, y, r, b = map(int, re.findall(r"\d+", n.get("bounds")))
                    pts[name] = (str((x + r) // 2), str((y + b) // 2))
        if len(pts) == 5:
            return pts
        time.sleep(0.3)
    raise RuntimeError("Toolbar unavailable")


def frames():
    result = []
    raw = shell("dumpsys", "gfxinfo", pkg, "framestats")
    for group in raw.split("---PROFILEDATA---")[1::2]:
        for row in csv.DictReader(group.strip().splitlines()):
            if (
                row.get("Flags") in ("0", "1")
                and row["FrameCompleted"].isdigit()
                and 0 < int(row["IntendedVsync"]) < int(row["FrameCompleted"]) < 9e18
            ):
                result.append(
                    {k: int(v) for k, v in row.items() if k and v.lstrip("-").isdigit()}
                )
    return result


trace = """
buffers { size_kb: 16384 fill_policy: RING_BUFFER }
data_sources { config {name:"android.surfaceflinger.frametimeline"} }
data_sources { config {name:"android.log" android_log_config { filter_tags:"RichTrial" filter_tags:"RichScrollTouch" filter_tags:"RichScrollRange" }} }
duration_ms: 45000
write_into_file: true
"""


if a.detailed:
    trace = (
        trace.replace("size_kb: 16384", "size_kb: 98304")
        + """
data_sources { config {name:"linux.ftrace" ftrace_config {
  atrace_categories:"gfx" atrace_categories:"view" atrace_categories:"input" atrace_categories:"dalvik"
  atrace_categories:"res" atrace_apps:"dev.codexremote.app.richscrollrnprefetch"
  ftrace_events:"sched/sched_switch" ftrace_events:"sched/sched_waking"
  compact_sched { enabled:true }
}}}
data_sources { config {name:"linux.process_stats" process_stats_config { scan_all_processes_on_start:true }}}
"""
    )


def run(d, mode, delay):
    d.mkdir()
    shell("am", "force-stop", pkg)
    shell(
        "am",
        "start",
        "-W",
        "-n",
        pkg + "/dev.codewide.app.MainActivity",
        "--ez",
        "audit",
        str(a.audit).lower(),
    )
    pts = toolbar()
    time.sleep(0.35)
    name = "richfirst" + str(time.monotonic_ns())
    remote = "/data/misc/perfetto-traces/" + name
    shell("dumpsys", "gfxinfo", pkg, "reset")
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
        stderr=subprocess.DEVNULL,
    )
    try:
        # Start listening for log and display events before the driver taps the destination.
        time.sleep(1.0)
        x, y = pts["RN" if mode == "Jump" else mode]
        size = shell("wm", "size").splitlines()[-1].split()[-1].split("x")
        control_args = (
            (mode.lower(), pts["Next"][0], pts["Top"][0], pts["Probe"][0])
            if a.control
            else ()
        )
        status = shell(
            "CLASSPATH=" + a.device_jar,
            "app_process",
            "/system/bin",
            "dev.codewide.scrollbench.Signal",
            x,
            y,
            str(delay),
            str(int(a.quiet)),
            *size,
            *control_args,
        )
        if ("drag=" + ("quiet" if a.quiet else "complete")) not in status:
            raise RuntimeError(status)
        (d / "input.txt").write_text(status)
        time.sleep(0.2)
        save(d / "frames.json", frames())
        (d / "markers.txt").write_text(
            shell(
                "logcat",
                "-d",
                "--pid=" + shell("pidof", pkg),
                "-v",
                "raw",
                "-s",
                "RichTrial:I",
                "RichScrollTouch:I",
                "RichScrollRange:I",
            )
        )

        if a.audit:
            (d / "viewport.png").write_bytes(adb("exec-out", "screencap", "-p"))
        shell("input", "tap", *pts["Probe"])
        time.sleep(0.18)
        log = shell(
            "logcat", "-d", "--pid=" + shell("pidof", pkg), "-s", "RichScrollProbe:I"
        )
        probes = [x for x in log.splitlines() if "rows=" in x]
        probe = probes[-1]
        if a.control:
            # A one-pixel sliver of the preceding row may still be visible.
            # Check the anchored row's position, not which visible row is listed first.
            expected = (14, 0) if mode == "Jump" else (0, 0)

            def aligned(line, key):
                rows = line.split(" rows=")[1].split(",")
                return any(
                    int(item.split(":")[0]) == key and abs(int(item.split(":")[1])) <= 3
                    for item in rows
                )

            if len(probes) != 3 or not all(
                aligned(line, key) for key, line in zip(expected, probes)
            ):
                raise ValueError(("Unexpected control route", probes))
            (d / "route.txt").write_text("\n".join(probes))
        save(
            d / "trial.json",
            {
                "mode": mode,
                "delay": delay,
                "audit": a.audit,
                "quiet": a.quiet,
                "probe": probe,
            },
        )
    finally:
        shell("perfetto", "--attach=" + name, "--stop")
        for attempt in range(8):
            try:
                adb(
                    "pull",
                    remote,
                    d / "frames.perfetto-trace",
                    stderr=subprocess.STDOUT,
                )
                break
            except subprocess.CalledProcessError:
                if attempt == 7:
                    raise
                time.sleep(0.4)
    print(d.name, flush=True)


for pair in range(a.pairs):
    delays = list(reversed(a.delays)) if pair % 2 else a.delays
    for j, delay in enumerate(delays):
        order = ("Ahead", "RN") if (pair + j + int(a.reverse)) % 2 else ("RN", "Ahead")
        if a.control:
            cycle = ("RN", "Ahead", "Jump")
            order = cycle[pair % 3 :] + cycle[: pair % 3]
            if pair % 2:
                order = tuple(reversed(order))
        for mode in order:
            run(a.out / f"{pair + 1:02d}-{delay}-{mode}", mode, delay)
shell("am", "force-stop", pkg)
