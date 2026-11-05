# Changelog — Unity Bridge

## [0.4.3] - 2026-11-05

- Client and plugin release; the Editor package code and protocol 2 are unchanged (the Editor still reports bridge 0.4.1).
- The CLI records `exec` and `screenshot` jobs with their endpoint, project and the snippet's first line in `~/.unity-bridge/jobs.jsonl` (`UNITY_BRIDGE_CLI_JOURNAL` sets the file, `off` disables it). Recording is best effort: an unwritable journal produces one stderr warning and never blocks the command. Read-only inspections and invalid IDs are not recorded; a job is its ID within one project.
- Appends and compaction share a lock file, so concurrent CLI processes do not lose entries. Past 1 MiB the journal is compacted to one complete snapshot per job (newest 2000 or 512 KiB).
- New `recent [--limit] [--project]` lists recorded jobs offline. `status|wait|cancel <id>` without `--project`/`--url` tries the recorded endpoint for the recorded project, then rediscovers the project. An unreadable journal asks for an explicit target. A refused resubmission of a recorded ID, a failed query or a query answered by another project never overwrites the recorded job.
- New `--max-chars <n>` shortens each printed text field, the logs (newest lines; an oversized line keeps its end) and error output; an existing hint is kept. The default output is unchanged.
- The CLI checks for Node 18+ at start. When nothing is discovered and the 6417 fallback also fails, `connect()` now explains what to open; the message still starts with "No matching Editor" and keeps the error fields. `connect()` accepts an optional `fallbackUrl` for tests.

## [0.4.2] - 2026-11-05

- Client and plugin release; the Editor package code and protocol 2 are unchanged (the Editor still reports bridge 0.4.1, and projects do not need to upgrade).
- Claude Code plugin: `.claude-plugin/marketplace.json` at the repository root and `plugins/unity-bridge/.claude-plugin/plugin.json` reuse the same Skill and CLI as Codex.
- `exec --file -` reads the snippet from standard input. The CLI help reports the real client version and `--version` prints it without contacting Unity.
- An option followed by another option or an empty value is now an error (`exec --file --no-wait` used to read a file named `--no-wait`).
- `cancel` answered with 409 (the job is no longer queued) exits 1 as a refusal; other status/cancel failures, 404 included, still exit 2 (unknown).
- The Skill is agent-neutral.

## [0.4.1] - 2026-10-24

- Log an explicit confirmation for manual Stop, including an already-stopped message on repeated Stop. Internal shutdown during reload or exit remains quiet.
- Set the Package Manager author and grouping label to RetMnit.
- Add an isolated Editor regression for Stop logging, listener shutdown, watchdog behavior and restart.

## [0.4.0] - 2026-10-16

- Renamed the shared UPM package and repository directory to `com.retmnit.unity-bridge`, with agent-neutral `UnityBridge` namespace and `UnityBridgeServer.cs` entry point.
- Preserved existing asset GUIDs, `UnityBridge.Editor` assembly identity, protocol 2 and persisted job history.
- Upgrade by replacing the old manifest dependency with the new package name/path together. Installing both packages is unsupported because they share asset and assembly identities; see the README migration instructions.

## [0.3.1] - 2026-10-16

- Show executionMayHaveOccurred in DSH's model-visible job output, including compilation failures and uncertain results.
- Give cancelled/interrupted jobs their own guidance and avoid duplicate unknown-ID warnings.
- Document verified marketplace upgrades and HTTPS Git lockfile installation. Protocol and executor behavior remain compatible with 0.3.0.

## [0.3.0] - 2026-10-16

- Added a DSH-native adapter to the repository, sharing the same Node client as the Codex CLI for project selection, task submission/recovery, authentication and binary artifacts.
- Propagated caller cancellation through HTTP, discovery and polling. Cancelling the client wait never silently cancels or repeats an accepted Unity command; uncertain outcomes retain the original task ID.
- Preserved task identity on invalid/lost responses, status-query failures and artifact-save errors. Added response ID/state validation and a single submission/wait deadline budget.
- Corrected omitted inspection line limits to use 100 lines without changing persisted request fingerprints or protocol version.
- Release metadata, installation instructions and both host integrations are aligned to v0.3.0. Existing v0.2.0 protocol-2 Editors remain compatible with the new clients.

## [0.2.0] - 2026-10-14

- Agent-neutral Unity Bridge display name/menu; preserved package name, namespace, existing GUIDs and legacy HTTP execution contract.
- Replaced CodeDom with Unity's bundled Roslyn and canonical framework/Editor/project references. C# 9, local functions and System types are supported without the old facade conflicts. Compiler runs off the main thread, with UTF-8 source-mapped diagnostics and a 30 s compile deadline.
- Added project/PID/instance identity, cached state timestamps, automatic per-user discovery and port fallback for multiple Editors.
- Added asynchronous jobs with stable IDs, bounded deduplication, payload conflicts, durable status, recovery without replay, queued cancellation and dispatch-time expiry checks. Running status remains available while user code blocks the main thread.
- Added fixed state/hierarchy/log/screenshot operations, bounded logs/binary output, snippet caching and an explicit 128-assembly domain limit.
- Added an Editor-only assembly definition, request size/concurrency bounds, localhost Host checks, browser Origin rejection and optional Bearer authentication.
- Manual Stop persists across domain reload within the session; graceful shutdown records pending job outcomes.
- Added a zero-dependency Node CLI, Codex Skill/plugin, Git-based UPM installation, protocol docs and client/Editor tests in the repository.

## [0.1.2] - 2026-08-20

### Added
- **`byte[]` 返回值自动转 base64**：snippet 直接 `return <byte[]>`（如 `tex.EncodeToPNG()`）即可传文件，
  结果以 `@b64:` 前缀返回（解决了 snippet 内 `System.Convert` 因 CS0433 不可用而无法手写 base64 的问题）。
- **编译错误附带 `[DSH hint]`**：CodeDom 已知限制（System.IO.*/Convert/Enum/Array/List<T>/AppDomain 等
  CS0433 不可用、勿改引用逻辑、数组替代/byte[] 传文件/无局部函数）直接拼进错误信息，方便排查。

## [0.1.1] - 2026-08-16

### Added
- **域重载自动重启**（`Editor/DshBridge.cs` 新增 `DshBridgeAutoStart`）：
  - `[InitializeOnLoad]` 在每次域重载（改脚本 / 装包 / 进出 Play Mode）后自动拉起 HTTP 服务，
    不再需要手动点击 `Tools/DSH Bridge/Start`；
  - 重载前通过 `AssemblyReloadEvents.beforeAssemblyReload` 主动 `Stop()` 释放端口，
    避免 "Address already in use"；3 秒 watchdog 兜底重试。

## [0.1.0] - 首次版本

- 基础 HTTP 桥接：`GET /api/health`、`POST /api/execute`（CodeDom 编译执行 C#，主线程队列执行）。
- 菜单：`Tools/DSH Bridge/Start` / `Stop`。
