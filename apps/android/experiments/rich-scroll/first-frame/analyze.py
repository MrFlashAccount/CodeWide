"""Measure thread reveal and the first RN swipe using app and display frame tokens."""

import argparse
import csv
import io
import json
import math
import re
import statistics
import subprocess
from collections import Counter
from itertools import pairwise
from pathlib import Path


def percentile(values):
    return (
        round(sorted(values)[math.ceil(len(values) * 0.95) - 1], 3) if values else None
    )


def query(processor, directory, sql):
    data = subprocess.check_output(
        [
            processor,
            "query",
            "--format",
            "csv",
            directory / "frames.perfetto-trace",
            sql,
        ],
        text=True,
        stderr=subprocess.DEVNULL,
    )
    return list(csv.DictReader(io.StringIO(data)))


def frame_window(rows, surface, start, end, period):
    durations = [
        (f["FrameCompleted"] - f["IntendedVsync"]) / 1e6
        for f in rows
        if start <= f["IntendedVsync"] < end and f["Flags"] == 0
    ]
    ticks = sorted(
        {
            f["expected"]
            for f in surface.values()
            if f["display"] is not None and start <= f["intended"] < end
        }
    )
    # Comparable with the previous bench: internal gaps between two presented buffers.
    gaps = (
        sum(max(0, round((b - a) / period) - 1) for a, b in pairwise(ticks))
        if len(ticks) >= 2
        else None
    )
    return {
        "frames": len(durations),
        "p95_ms": percentile(durations),
        "missed": gaps,
        "ms": durations,
    }


def one(directory, processor):
    trial = json.loads((directory / "trial.json").read_text())
    rows = json.loads((directory / "frames.json").read_text())
    marks = [
        line.split()
        for line in (directory / "markers.txt").read_text().splitlines()
        if line and not line.startswith("-")
    ]
    marks = marks[max(i for i, words in enumerate(marks) if words[0] == "OPEN") :]

    def times(label):
        return [int(words[-1]) for words in marks if words[0] == label]

    entry, draw, commit, release = [
        times(k)[0] for k in ("OPEN", "ROW_DRAW", "COMMIT", "RELEASE")
    ]
    offset = int(
        query(
            processor,
            directory,
            "select ts-clock_value ns from clock_snapshot where clock_name='MONOTONIC' order by ts limit 1",
        )[0]["ns"]
    )
    sf = query(
        processor,
        directory,
        """select a.surface_frame_token token, ap.ts intended,a.present_type present,a.jank_type jank,
      ds.ts+ds.dur display,de.ts+de.dur expected
      from actual_frame_timeline_slice a join expected_frame_timeline_slice ap using(surface_frame_token,upid)
      left join actual_frame_timeline_slice ds on ds.display_frame_token=a.display_frame_token and ds.surface_frame_token is null and ds.dur>0
      left join expected_frame_timeline_slice de on de.display_frame_token=a.display_frame_token and de.surface_frame_token is null and de.dur>0
      where a.layer_name like '%dev.codexremote.app.richscrollrnprefetch%MainActivity%' and a.dur>0""",
    )
    surface = {}
    for frame in sf:
        displayed = frame["present"] != "Dropped Frame" and frame["display"] != "[NULL]"
        if displayed and frame["expected"] == "[NULL]":
            raise ValueError((directory, "Missing display schedule"))
        surface[int(frame["token"])] = {
            "intended": int(frame["intended"]) - offset,
            "buffer_stuffing": "Buffer Stuffing" in frame["jank"],
            "display": int(frame["display"]) - offset if displayed else None,
            "expected": int(frame["expected"]) - offset if displayed else None,
        }
    cadence = [
        int(x["ts"])
        for x in query(
            processor,
            directory,
            "select ts from expected_frame_timeline_slice where surface_frame_token is null order by ts",
        )
    ]
    intervals = [b - a for a, b in pairwise(cadence) if b > a]
    # A resting screen can have only one display frame on a sparse schedule.
    # It supplies position and pixel evidence, and has no motion timing window.
    period = None
    if not trial["quiet"]:
        bucket = Counter(round(ns / 100000) for ns in intervals).most_common(1)[0][0]
        period = statistics.median(
            ns for ns in intervals if round(ns / 100000) == bucket
        )
        if not 16e6 < period < 17e6:
            raise ValueError((directory, "Expected a 60 Hz session", period))

    containing = [
        f for f in rows if f["PerformTraversalsStart"] <= draw <= f["SyncQueued"]
    ]
    if len(containing) != 1:
        raise ValueError((directory, "Ambiguous row draw", draw))
    first = containing[0]
    token = first["FrameTimelineVsyncId"]
    presented = next(
        f
        for f in sorted(rows, key=lambda f: f["IntendedVsync"])
        if f["IntendedVsync"] >= first["IntendedVsync"]
        and f["FrameTimelineVsyncId"] in surface
        and surface[f["FrameTimelineVsyncId"]]["display"] is not None
    )
    presented_token = presented["FrameTimelineVsyncId"]
    reveal = surface[presented_token]["display"]
    prep = next(iter(times("PREPARE")), None)
    down = next(iter(times("DOWN")), None)
    geometry = [tuple(map(int, m[1:])) for m in marks if m[0] == "GEOMETRY"]
    before = [g for g in geometry if down is None or g[-1] < down]
    anchor = re.search(r"rows=(\d+):(-?\d+):", trial["probe"])
    end_count = int(re.search(r"mounted=(\d+)", trial["probe"])[1])
    result = {
        "trial": directory.name,
        "arm": trial["mode"],
        "delay": trial["delay"],
        "audit": trial["audit"],
        "quiet": trial["quiet"],
        "open_ms": round((reveal - entry) / 1e6, 3),
        "first_token": token,
        "presented_token": presented_token,
        "cadence_ns": period,
        "committed_ms": round((commit - entry) / 1e6, 3),
        "release_after_frame_ms": round((release - reveal) / 1e6, 3),
        "prep_after_frame_ms": round((prep - reveal) / 1e6, 3) if prep else None,
        "down_after_frame_ms": round((down - reveal) / 1e6, 3) if down else None,
        "before_anchor_ok": all(g[1:4] == (0, 0, 0) for g in before)
        if before
        else None,
        "attached_before": before[-1][0] if before else None,
        "attached_peak": max((g[0] for g in geometry), default=None),
        "attached_final": end_count,
        "geometry": geometry,
        "readout_index": int(anchor[1]),
        "readout_offset": int(anchor[2]),
    }
    if trial["quiet"]:
        return result
    begin = times("MOVE")[0] * 1_000_000
    end = times("END")[0] * 1_000_000
    comparable = frame_window(rows, surface, begin, end, period)
    result.update(
        p95_ms=comparable["p95_ms"],
        missed=comparable["missed"],
        duration_ms=comparable["ms"],
    )
    hwui = [f for f in rows if begin <= f["IntendedVsync"] < end and f["Flags"] == 0]
    result["sf_motion"] = sum(begin <= f["intended"] < end for f in surface.values())
    result["sf_stuffing"] = sum(
        begin <= f["intended"] < end and f["buffer_stuffing"] for f in surface.values()
    )
    for name, start_key, end_key in (
        ("sync_queue", "SyncQueued", "SyncStart"),
        ("swap", "SwapBuffers", "SwapBuffersCompleted"),
    ):
        durations = [
            (f[end_key] - f[start_key]) / 1e6
            for f in hwui
            if 0 < f[start_key] <= f[end_key]
        ]
        result[name + "_median_ms"] = (
            round(statistics.median(durations), 3) if durations else None
        )
    crossings = {m[0]: (int(m[1]), int(m[2])) for m in marks if m[0] in ("FROM", "TO")}
    result["reached_row_12"] = crossings.get("TO", (None, None))[0] == 12
    if (directory / "input.txt").is_file():
        values = next(
            m.split()
            for m in (directory / "input.txt").read_text().splitlines()
            if m.startswith("input ")
        )
        requested, first_move, last_move, drift = map(int, values[1:])
        result.update(
            request_after_frame_ms=round((requested - reveal) / 1e6, 3),
            dispatch_delay_ms=round((down - requested) / 1e6, 3),
            input_lateness_ms=drift,
            input_motion_ms=last_move - first_move,
        )
        if "FROM" in crossings:
            result["input_to_row_2_ms"] = round(
                (crossings["FROM"][1] - requested) / 1e6, 3
            )
        motion = frame_window(
            rows, surface, first_move * 1_000_000, last_move * 1_000_000, period
        )
        result["input_window_ms"] = motion["ms"]
        result["input_window_missed"] = motion["missed"]
    if result["reached_row_12"] and "FROM" in crossings:
        lo, hi = crossings["FROM"], crossings["TO"]
        if lo[0] != 2 or lo[1] >= hi[1]:
            raise ValueError((directory, "Wrong semantic range", crossings))
        common = frame_window(rows, surface, lo[1], hi[1], period)
        result["common_ms"] = common["ms"]
        result["common_missed"] = common["missed"]
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("--processor", required=True)
    args = parser.parse_args()
    rows = [
        one(d, args.processor)
        for d in sorted(args.out.iterdir())
        if (d / "trial.json").exists()
    ]
    (args.out / "metrics.json").write_text(json.dumps(rows, indent=2))
    fields = list(
        dict.fromkeys(
            k
            for row in rows
            for k in row
            if k not in ("geometry", "duration_ms", "input_window_ms", "common_ms")
        )
    )
    with (args.out / "runs.csv").open("w") as f:
        writer = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)
    for delay, arm in sorted({(r["delay"], r["arm"]) for r in rows}):
        selected = [r for r in rows if (r["delay"], r["arm"]) == (delay, arm)]
        samples = [v for r in selected for v in r.get("duration_ms", [])]
        print(
            delay,
            arm,
            len(selected),
            "open",
            statistics.median(r["open_ms"] for r in selected),
            "p95",
            percentile(samples),
            "missed",
            sum(r.get("missed") or 0 for r in selected),
        )


if __name__ == "__main__":
    main()
