---
name: unity-bridge
description: Inspect and operate a running Unity Editor through the native unity_execute and unity_bridge tools, including scene hierarchy, C# evaluation, logs, binary artifact output, and recovery of timed-out jobs. Use for live Unity Editor work after the bridge package is installed; ordinary source edits can use normal file tools.
---

# Unity Bridge (DSH Native Tools)

Use the native `unity_execute` and `unity_bridge` tools registered by `@retmnit/unity-bridge`.

1. **Discover and target explicitly**: Call `unity_bridge {"action":"list"}` first when multiple Unity Editors may be open, and pass `project` (absolute Unity project root) or `url` (`http://127.0.0.1:<port>`) on subsequent calls. Call `unity_bridge {"action":"health", ...}` to verify compilation state, Play Mode, Unity version, and protocol version.
2. **Execute C# (`unity_execute`)**: `code` is a **synchronous C# method body** compiled by Unity's bundled Roslyn (C# 9; framework APIs follow the project's API compatibility level) with `UnityEngine`, `UnityEditor`, `System`, collections, and LINQ imported. Use `return <expr>;` for a result and `Debug.Log*` for logs. Avoid `async void`; returning a `Task` does not await it.
3. **Binary results (`byte[]`)**: Pass `outputPath` (and `overwrite: true` only when replacing an existing file intentionally) so binary outputs such as screenshots are written to disk instead of returning large base64 strings. If writing fails after execution (`artifactError`), query the completed job with `unity_bridge {"action":"status","id":"...","outputPath":"..."}` rather than re-running C#.
4. **Respect user configuration**: Inspect before modifying intentional scene, prefab, or asset configuration. Executing C# does not automatically create Undo records, save assets, or roll back partial changes—use Unity Undo, Prefab, and dirty/save APIs explicitly and never save unrelated user edits.
5. **Timeout is NOT cancellation**: Every job ID is journaled locally (`~/.dsh/unity-bridge/jobs.jsonl`) before submission. If a wait expires (`outcome: "pending"` or `"unknown"`) or a turn is interrupted, call `unity_bridge {"action":"status","id":"..."}` or `{"action":"wait","id":"..."}` (or `{"action":"recent"}` to recover a lost ID). Never resubmit a write under a new ID while the earlier outcome is unknown. `cancel` only cancels `queued` jobs; running C# cannot be safely preempted.
6. **Domain reload & limits**: Job history lives under `Library/UnityBridge/jobs` (latest 128 retained). Up to 128 unique snippet assemblies are cached per domain; use `Tools > Unity Bridge > Reload Domain` in Unity if the limit is reached after resolving in-flight jobs.
7. **Connectivity & auth**: If no Editor answers, confirm Unity is open with `com.retmnit.unity-bridge` installed and started (`Tools > Unity Bridge > Start`). Optional `UNITY_BRIDGE_TOKEN` and `UNITY_BRIDGE_URL` configure Bearer auth and endpoint; never print tokens.
