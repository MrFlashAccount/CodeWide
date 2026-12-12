"""Join per-window HWUI frames, Android touch times and SurfaceFlinger presentations."""

import argparse
import csv
import io
import json
import math
import statistics
import subprocess
from collections import Counter, defaultdict
from itertools import pairwise
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("out", type=Path)
parser.add_argument("--processor", required=True)
args = parser.parse_args()


def query(trace, sql):
    output = subprocess.check_output(
        [args.processor, "query", "--format", "csv", trace, sql],
        text=True,
        stderr=subprocess.DEVNULL,
    )
    return list(csv.DictReader(io.StringIO(output)))


def p95(values):
    return round(sorted(values)[math.ceil(0.95 * len(values)) - 1], 3)


def stats(data):
    times = [x for r in data for x in r["ms"]]
    return {
        "drags": len(data),
        "frames": len(times),
        "p95_ms": p95(times),
        "matched_only_p95_ms": p95([t for r in data for t in r["matched_ms"]]),
        "missed": sum(r["missed"] for r in data),
        "dropped": sum(r["dropped"] for r in data),
        "target_met": (max(r["missed"] for r in data) == 0 and p95(times) <= 16),
    }


def presentation_gaps(presented, key, refresh):
    # Display fences have emulator jitter. Keep both schedule and fence gaps for audit.
    times = sorted({int(frame[key]) for frame in presented})
    return sum(max(0, round((b - a) / refresh) - 1) for a, b in pairwise(times))


def misses_by_phase(presented, refresh, entry, exit_time):
    frames = sorted(
        {int(f["scheduled"]): int(f["intended"]) for f in presented}.items()
    )
    counts = Counter()
    for (prev, prev_app), (current, current_app) in pairwise(frames):
        missed = max(0, round((current - prev) / refresh) - 1)
        if not missed:
            continue
        if current_app < entry:
            phase = "before"
        elif prev_app >= exit_time:
            phase = "after"
        elif prev_app >= entry and current_app < exit_time:
            phase = "within"
        else:
            phase = "crossing"
        counts[phase] += missed
    return counts


records = []
checkpoints = defaultdict(list)
for d in sorted(args.out.glob("*-*")):
    if not d.is_dir():
        continue
    trace = d / "frames.perfetto-trace"
    pair, arm = d.name.split("-")
    samples = json.loads((d / "samples.json").read_text())
    marks = query(
        trace, "SELECT ts,msg FROM android_logs WHERE tag='RichScrollTouch' ORDER BY ts"
    )
    marks = [m for m in marks if m["msg"].split()[0] in ("MOVE", "END")]
    # android.log can contain buffered messages from before trace startup.
    marks = marks[-2 * len(samples) :]
    if len(marks) != 2 * len(samples):
        raise ValueError((d, "touch markers", marks))
    crossings = query(
        trace, "SELECT ts,msg FROM android_logs WHERE tag='RichScrollRange' ORDER BY ts"
    )
    crossings = crossings[-2 * len(samples) :]
    if len(crossings) != 2 * len(samples):
        raise ValueError(
            (d, "missing semantic crossings", len(crossings), len(samples))
        )
    offsets = query(
        trace,
        "SELECT ts,ts-clock_value AS delta FROM clock_snapshot WHERE clock_name='MONOTONIC'",
    )
    surf = query(
        trace,
        """
      SELECT a.surface_frame_token AS token,a.present_type AS present,ap.ts AS intended,
             ds.ts+ds.dur AS actual, de.ts+de.dur AS scheduled
      FROM actual_frame_timeline_slice a JOIN expected_frame_timeline_slice ap
        ON a.surface_frame_token=ap.surface_frame_token AND a.upid=ap.upid
      LEFT JOIN actual_frame_timeline_slice ds ON ds.display_frame_token=a.display_frame_token AND ds.surface_frame_token IS NULL AND ds.dur>0
      LEFT JOIN expected_frame_timeline_slice de ON de.display_frame_token=a.display_frame_token AND de.surface_frame_token IS NULL AND de.dur>0
      WHERE a.layer_name LIKE '%dev.codexremote.app.richscroll%MainActivity%' AND a.dur>0
    """,
    )
    ticks = query(
        trace,
        "SELECT ts FROM expected_frame_timeline_slice WHERE surface_frame_token IS NULL ORDER BY ts",
    )
    gaps_ns = [int(b["ts"]) - int(a["ts"]) for a, b in pairwise(ticks)]
    # API 35 gfxinfo labels FrameStartTime and FrameInterval in reverse order.
    # Infer the cadence from SurfaceFlinger's own schedule and reject other refresh modes.

    cadence_bin = Counter(round(ns / 100_000) for ns in gaps_ns if ns > 0).most_common(
        1
    )[0][0]
    refresh = statistics.median(
        ns for ns in gaps_ns if round(ns / 100_000) == cadence_bin
    )
    if not 16_000_000 < refresh < 17_000_000:
        raise ValueError(("Expected 60 Hz session", refresh))
    for idx, s in enumerate(samples):
        m, n = marks[idx * 2 : idx * 2 + 2]
        assert m["msg"].startswith("MOVE ") and n["msg"].startswith("END ")
        start = int(m["msg"].split()[1]) * 1_000_000
        end = int(n["msg"].split()[1]) * 1_000_000
        if not 200_000_000 < end - start < 5_000_000_000:
            raise ValueError(("input duration", end - start))
        delta = int(
            min(offsets, key=lambda o: abs(int(o["ts"]) - int(m["ts"])))["delta"]
        )
        first, last = [c["msg"].split() for c in crossings[idx * 2 : idx * 2 + 2]]
        start_id = (s["step"] - 1) * 14 + 2
        end_id = start_id + 10
        if first[:2] != ["FROM", str(start_id)] or last[:2] != ["TO", str(end_id)]:
            raise ValueError(("Wrong semantic range", d, first, last))
        cross_a, cross_b = int(first[2]), int(last[2])
        excess_a, excess_b = int(first[3]), int(last[3])
        if not start - 20_000_000 <= cross_a < cross_b <= end + 20_000_000:
            raise ValueError(
                ("Cropping outside of motion", start, cross_a, cross_b, end)
            )
        windows = (("touch", start, end), ("rows", cross_a, cross_b))
        for scope, start, end in windows:
            frames = {
                f["FrameTimelineVsyncId"]: f
                for f in s["frames"]
                if start <= f["IntendedVsync"] < end
            }
            if len(frames) < 5:
                raise ValueError((d, idx, "insufficient HWUI frames", len(frames)))
            sf = {
                int(f["token"]): f
                for f in surf
                if start + delta <= int(f["intended"]) < end + delta
            }
            drops = sum(f["present"] == "Dropped Frame" for f in sf.values())
            presented = [f for f in sf.values() if f["present"] != "Dropped Frame"]
            if len(presented) < 5 or any(
                f["actual"] == "[NULL]" or f["scheduled"] == "[NULL]" for f in presented
            ):
                raise ValueError((d, idx, "missing display timeline"))

            mismatch = len(frames.keys() ^ sf.keys())
            r = {
                "pair": int(pair),
                "arm": arm,
                "iteration": s["iteration"],
                "step": s["step"],
                "elapsed_ms": (end - start) / 1e6,
                "refresh_ns": refresh,
                "sf": len(sf),
                "unmatched": mismatch,
                "missed": presentation_gaps(presented, "scheduled", refresh),
                "fence_gaps": presentation_gaps(presented, "actual", refresh),
                "dropped": drops,
                "ms": [
                    (f["FrameCompleted"] - f["IntendedVsync"]) / 1e6
                    for f in frames.values()
                ],
            }
            r["matched_ms"] = [
                (frame["FrameCompleted"] - frame["IntendedVsync"]) / 1e6
                for token, frame in frames.items()
                if token in sf
            ]
            r.update(
                scope=scope,
                start_id=start_id,
                end_id=end_id,
                start_overshoot_px=excess_a,
                end_overshoot_px=excess_b,
            )
            if scope == "touch":
                phases = misses_by_phase(
                    presented, refresh, cross_a + delta, cross_b + delta
                )
                if sum(phases.values()) != r["missed"]:
                    raise ValueError("Phase counts disagree with the full gesture")
                r["missed_by_phase"] = phases
            records.append(r)
        checkpoints[(int(pair), s["iteration"], s["step"])].append(
            (arm, s["before"], s["after"])
        )
summaries = {
    scope: {
        arm: {
            phase: stats(
                [
                    r
                    for r in records
                    if r["scope"] == scope
                    and r["arm"] == arm
                    and (r["iteration"] == 0) == (phase == "first")
                ]
            )
            for phase in ("first", "repeat")
        }
        for arm in ("rn", "native")
    }
    for scope in ("touch", "rows")
}
comparisons = []
for k, data in checkpoints.items():
    if len(data) != 2:
        raise ValueError(("missing arm", k))
    (_, a, c), (_, b, d) = sorted(data)
    if (
        a["viewport"] != b["viewport"]
        or c["viewport"] != d["viewport"]
        or a["total"] != b["total"]
    ):
        raise ValueError(("incompatible viewport", k))
    anchor = (k[2] - 1) * 14
    if abs(a["rows"][str(anchor)][0] - b["rows"][str(anchor)][0]) > 3:
        raise ValueError(("Unmatched anchor", k))
    ar, br = c["rows"], d["rows"]
    common = set(ar) & set(br)
    if not common:
        raise ValueError(("Distinct content", k))
    comparisons.append(
        {
            "pair": k[0],
            "iteration": k[1],
            "step": k[2],
            "row_delta": abs(min(map(int, ar)) - min(map(int, br))),
            "ids_differ": sorted(set(ar) ^ set(br), key=int),
            "top_diff_px": max(abs(ar[i][0] - br[i][0]) for i in common),
            "height_diff_px": max(abs(ar[i][1] - br[i][1]) for i in common),
        }
    )
save = lambda name, data: (args.out / name).write_text(json.dumps(data, indent=2))
save("metrics.json", records)
save("geometry.json", comparisons)
save("summary.json", summaries)
with (args.out / "passes.csv").open("w") as f:
    writer = csv.writer(f)
    writer.writerow(
        [
            "scope",
            "pair",
            "arm",
            "pass",
            "drags",
            "frames",
            "p95_ms",
            "missed",
            "dropped",
            "sf_hwui_id_difference",
        ]
    )
    for scope, pair, arm, it in sorted(
        {(r["scope"], r["pair"], r["arm"], r["iteration"]) for r in records}
    ):
        match = [
            r
            for r in records
            if (r["scope"], r["pair"], r["arm"], r["iteration"])
            == (scope, pair, arm, it)
        ]
        s = stats(match)
        writer.writerow(
            [
                scope,
                pair,
                arm,
                it + 1,
                s["drags"],
                s["frames"],
                s["p95_ms"],
                s["missed"],
                s["dropped"],
                sum(r["unmatched"] for r in match),
            ]
        )
print(json.dumps(summaries, indent=2))
print("Largest end-anchor delta (px)", max(r["top_diff_px"] for r in comparisons))
