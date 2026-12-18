# V1 diagnostics

TypeScript/TSX owns recovery-thread intents and diagnostic presentation. Public surfaces are PerformanceDiagnostics, LivePerformancePanel, renderRecovery, conversationDiagnosticCapabilities and ThreadNavigationCommit. Other features cannot import private sampling, report-copy, chart or style owners. Timing storage, native tracing, transport telemetry and performance switches retain their existing lower authorities.

PerformanceDiagnostics composes the existing monitoring session, clipboard snapshot action and memory report/reclamation action. Session experiments retain generation guards and restore their previous switch on cancellation/unmount. Report actions keep independent pending guards and copied-feedback timers. Sampling, memory deltas, formatting and chart display have separate private owners; this extraction adds no telemetry fields or collection work. Explicit user activation remains required by the existing UI for copying a report or running reclamation.

renderRecovery creates repair/unsupported/render-failure threads through the same narrow project, rename and submission capabilities. It does not move session, error serialization or persistence into UI. ThreadNavigationCommit reports existing commit metrics with the same lifetimes.

The release HUD floats within the safe area without reserving any workspace height. Dragging its header moves the window; collapsing it leaves a compact FPS control. The expanded monitor draws a minute of FPS and PSS history from the same native samples as Settings. It subscribes to individual frame durations and JS long tasks only while visible. The tools control retains navigation profiling and export.

M8 closes the last PerformanceDiagnostics module family and its settings consumer. The final V1 gate is recorded in the migration ledger; actual Android performance experiments and same-device timing comparison remain unverified.

`PerformanceSampleDetails` renders the available sample and experiment controls from the monitoring owner; report, snapshot and reclamation state remain independent.

`WindowDiagnostics` adds a separate opt-in geometry recorder and clipboard export. Its process session and cached initial bridge read live in `data/windowDiagnostics`; JS Dimensions history lives in `data/windowDiagnosticDimensions`. Native Activity lifecycle sampling, bounded history and the content-free geometry format belong to `dev.codewide.app.diagnostics`. Recording survives settings unmount, stops sampling on native Activity pause, resumes with the Activity, and retains its last 160 samples after the switch is turned off. Starting again clears both histories; process death clears the session. It never changes density, text scale, layout or performance-monitoring switches. Native configuration samples bracket RN and the existing Activity metric update; coalesced layout samples observe subsequent changes. Missing native support disables this feature on older APKs and web.
