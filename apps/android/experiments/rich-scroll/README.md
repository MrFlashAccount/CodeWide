# Android Markdown transcript scrolling benchmark

The two renderers ship in the same standalone, local benchmark APK. Its application ID is `dev.codexremote.app.richscroll`. The app uses the Preview build type, a local debug signature, the production React Compiler for its row renderer, a bundled Hermes program and a synthetic transcript. It can run without Metro, Companion or an account.

Both renderers consume the same rows from CodeWide's `parseRichMarkdown`. The fixture has 48 user/assistant exchanges, 96 bubbles and 672 rows. Each paragraph, heading, list item, quoted paragraph, source-code line and table row has its own key. Android lays out wrapped lines inside a paragraph. A long message spans multiple virtual rows with a continuous bubble background.

- RN uses the project's patched LegendList with one screen of render-ahead and the chat's `recycleItems={false}` setting. Styled RN text and views render rows.
- Android uses a LinearLayoutManager and a RecyclerView adapter with recycled holders. Android text spans, TextViews and layouts render the rows. The RN shell supplies the list's data once.
- Both have bold and italic text, inline monospace, link decoration, code blocks, an inset quotation stripe, aligned table columns, ordered and unordered lists. The links are visual. The benchmark covers reading static messages. It excludes streaming, navigation, input, server latency and parsing time from the measured interaction.

## Reproduce

Use a free x86_64 emulator at 60 Hz with portrait orientation and a configured CodeWide checkout. Close any existing UIAutomator session on **that emulator** first. Run from the repository root with a new output directory. Set `ANDROID_SERIAL` to the emulator serial you have selected and `TRACE_PROCESSOR` to a Perfetto trace_processor_shell executable.

```sh
lab=apps/android/experiments/rich-scroll
work=$(mktemp -d)
python3 "$lab/build.py" "$work/build"
sh "$lab/build-driver.sh" "$work/driver"
python3 "$lab/capture.py" "$work/results" --serial "${ANDROID_SERIAL:?}" \
  --apk "$work/build/app-build/outputs/apk/preview/app-preview.apk" \
  --driver "$work/driver/drag.apk"
python3 "$lab/analyze.py" "$work/results" --processor "${TRACE_PROCESSOR:?}"
node "$lab/pixels.cjs" "$work/results"
```

Four pairs alternate which renderer runs first. Each arm starts in a fresh process, lays out the transcript and starts from row zero. A pass has three paced drags from rows 0, 14 and 28. Each starts at the same row aligned to the top within three physical pixels. A separate instrumentation process injects a 750 ms gesture over 64% of screen height, with a slow start, slow finish and 180 ms hold before release. The app records the natural landing **before** the next alignment. Two more passes repeat the same route without remounting. Probes and screenshots run outside the touch interval.

There are two timing windows per drag. The primary one starts and ends when the same Markdown rows cross the upper edge of the viewport, ten rows apart. Both arms install a native scroll observer at touch-down. It records only those two crossings. The overshoot in physical pixels at the first qualifying update is recorded with each marker. The second window covers finger motion from the first dispatched movement exceeding 12 px to the last change in touch Y. It includes gesture acquisition, so the end positions can differ.

`passes.csv` contains the frame-weighted p95 for each pass and both windows. `metrics.json` retains individual frame durations, input intervals, presentation counts and joins. For the full gesture it places each missed slot before, inside, after or across the marked row range. The p95 is the nearest-rank 95th percentile of `FrameCompleted - IntendedVsync` for the application window. Missed refresh slots are gaps between consecutive display frames carrying new app content in the window, measured on the display's expected schedule. A dropped app buffer is counted separately. The display timeline comes from [Perfetto FrameTimeline](https://perfetto.dev/docs/data-sources/frametimeline). Edges before the first and after the last presented frame, stationary holds and startup are outside this metric.

Every checkpoint records attached and visible row IDs, heights and viewport coordinates. Native checkpoints also record created and bound holders. `geometry.json` compares the natural end positions between the arms. `pixels.json` compares screenshots cropped to the actual viewport at each aligned start and each natural landing, both at screen coordinates and after aligning the same row by ID. SurfaceFlinger traces and screenshots are kept in each arm's output directory.
