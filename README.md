# Unity Bridge

面向 Unity **2022.3 LTS** 的本地编辑器桥接。Unity 端与 agent 无关；Codex、Claude Code 和 Antigravity 通过随附的同一份 CLI/Skill 调用，DSH 通过原生 `unity_execute` / `unity_bridge` 工具调用。各端共用一个 Node 客户端，不依赖 Unity AI、MCP、额外 API key 或系统安装的 .NET SDK。

## Unity 安装：Git URL

在 Package Manager 中选择 **Add package from git URL**，输入：

```text
https://github.com/RetMnit/unity-bridge.git?path=/com.retmnit.unity-bridge#v0.4.1
```

也可在项目 `Packages/manifest.json` 的 `dependencies` 中添加：

```json
"com.retmnit.unity-bridge": "https://github.com/RetMnit/unity-bridge.git?path=/com.retmnit.unity-bridge#v0.4.1"
```

Editor 包的最新版本是 0.4.1。仓库 0.4.2–0.4.4 只更新客户端、插件与 DSH 插件包，Editor 代码与协议不变，已装 `#v0.4.1` 的工程无需升级。

包名为 `com.retmnit.unity-bridge`，显示名和菜单是 **Unity Bridge**。编辑器加载后自动启动，菜单 `Tools > Unity Bridge > Start/Stop` 可手动控制。Stop 在当前编辑器会话内跨域重载保持有效。

### 从 0.3.x 迁移

0.4.0 将公共包标识和目录改为 `com.retmnit.unity-bridge`，C# 命名空间改为 `UnityBridge`，入口改为 `UnityBridgeServer`；现有 `.meta` GUID 和 `UnityBridge.Editor` 程序集名称保留。HTTP 协议仍为 2，两端客户端兼容。

在 `Packages/manifest.json` 的 `dependencies` 中，删除旧键 `com.dsh.unity-bridge`，添加上面的新键与 Git URL，在同一次编辑中替换完成。不要同时安装新旧包，它们共享程序集和资产 GUID。由 Unity 重新解析 `packages-lock.json`。仅修改旧 URL 末尾的版本号不能完成此次迁移。

旧标签仍可通过各自的旧包路径安装；项目中的任务记录继续保存在 `Library/UnityBridge/jobs`。若自己的 Editor 代码直接引用了旧 `DshBridge` 类型，需同步更新命名空间和入口类型。

依赖固定到标签，不跟随本地源码修改。升级时替换为新的已发布标签；开发者在此仓库改源码并提交、打标签、推送，项目内的 PackageCache 不用于开发。无需任何硬编码磁盘引用。

如果 Package Manager 报 GitHub `Connection was reset`，先核对 Unity 启动环境的 Git 网络访问。终端的临时代理变量不会自动传给从 Hub 打开的编辑器；可按自己的网络配置使用 TUN 或 GitHub 专用 Git 代理，恢复访问后点 Retry。

## Codex 安装

本机需要 Node.js 18+。安装仓库内的 Skill/CLI 插件：

```powershell
codex plugin marketplace add https://github.com/RetMnit/unity-bridge.git --ref v0.4.4
codex plugin add unity-bridge@unity-bridge-tools
```

升级已固定到旧标签的 marketplace 时，先运行 `codex plugin marketplace remove unity-bridge-tools`，再运行上述两条命令。旧来源未移除时，CLI 会拒绝用不同 ref 覆盖；安装后在新会话加载更新的 Skill。

新会话加载插件后，可以要求 Codex 检查场景、读取 Console、执行 Editor C# 或截图。它调用的是插件自带的普通 Node 程序，Desktop 和 Codex CLI 均可使用；不需要再启动一个 Codex agent。

## Claude Code 安装

同一个插件目录也带有 Claude Code 清单（仓库根的 `.claude-plugin/marketplace.json` 和 `plugins/unity-bridge/.claude-plugin/plugin.json`），Skill 与 CLI 和 Codex 共用：

```powershell
claude plugin marketplace add https://github.com/RetMnit/unity-bridge.git#v0.4.4
claude plugin install unity-bridge@unity-bridge-tools
```

升级时先 `claude plugin marketplace remove unity-bridge-tools`，再用新标签执行上面两条。新会话才会加载更新后的 Skill。Claude 通过自己的 Shell 工具运行 CLI，不需要 MCP。

片段可以用 `exec --file -` 从标准输入传入：Bash 用带引号的 heredoc（`<<'EOF'`）；Windows PowerShell 5.1 先设置 `$OutputEncoding = [System.Text.UTF8Encoding]::new($false)`，再用单引号 here-string 通过管道传入，否则中文等非 ASCII 字符会在到达客户端前变成 `?`。

也可克隆仓库直接运行，无需 `npm install`：

```powershell
git clone https://github.com/RetMnit/unity-bridge.git
cd unity-bridge
node plugins/unity-bridge/skills/unity-bridge/scripts/unity-bridge.mjs list
node plugins/unity-bridge/skills/unity-bridge/scripts/unity-bridge.mjs health --project <项目根目录>
node plugins/unity-bridge/skills/unity-bridge/scripts/unity-bridge.mjs exec --project <项目根目录> --file <代码片段.cs>
```

片段是同步 C# 方法体，使用 `return` 返回值。编译器为 Unity 自带 Roslyn，支持 C# 9；引用跟随当前 Editor/项目，框架 API 仍取决于项目兼容级别。返回 `byte[]` 时使用 `--output <新文件路径>` 保存，不把大段 base64 发给模型。

## Antigravity 安装

Antigravity 原生支持插件根目录的 Agent Plugins 1.0.0 清单（`plugins/unity-bridge/plugin.json`），与 Codex、Claude Code 共用同一份 Skill 与 CLI，不需要 MCP 或额外清单。Antigravity 不支持注册第三方 Git marketplace，直接通过锁定标签的 GitHub 路径安装到 `~/.gemini/config/plugins/unity-bridge`（App、CLI、IDE 共享）：

```powershell
agy plugin install https://github.com/RetMnit/unity-bridge/tree/v0.4.4/plugins/unity-bridge
```

锁定版本须使用 `/tree/<标签>/plugins/unity-bridge`（或 `/tree/<标签>`）；不要使用 `.git#<标签>`，否则 `agy` 会忽略标签并拉取默认分支。升级时用新标签重新执行同一命令即可原地替换。Windows 上若 Antigravity Desktop App 正在运行并监听 `plugins/` 目录，可能导致 `agy plugin install` 在重命名阶段报 `Access is denied`；先关闭 App 后重试（或将对应标签的 `plugins/unity-bridge` 目录复制到 `~/.gemini/config/plugins/unity-bridge`）。

## DSH 安装

仓库根目录的 `package.json` 已直接声明 `dsh.bundle`（`adapters/dsh/cordis.patch.yml`），在宿主层注册原生 `unity_execute` / `unity_bridge` 工具和 DSH 专属 Skill。**无需自建 preset**，在默认 `standard` 模式下启用插件开关即可直接使用，并可随时独立启停：

- **DSH Desktop 界面**：打开左侧「插件」→「**+ 添加插件**」，安装标签固定的 Git 地址：
  ```text
  git+https://github.com/RetMnit/unity-bridge.git#v0.4.4
  ```
  （或指向本地仓库目录）后开启 `@retmnit/unity-bridge` 开关。
- **DSH CLI**：
  ```powershell
  dsh plugin --profile desktop add git+https://github.com/RetMnit/unity-bridge.git#v0.4.4 --ignore-scripts
  ```

安装或升级后重启 DSH Desktop 以加载新模块（配置热重载不会替换已缓存的 JS 模块）。完整参数、结果语义与配置见 [DSH adapter](adapters/dsh/README.md)。

## 可靠执行

- 自动发现项目、进程、端口和域实例；默认端口 6417，冲突时使用 6418–6450。多个工程打开时按 `--project` 明确选择。
- 每条命令都有 ID；同 ID/同内容去重，不同内容返回冲突。
- 提交与等待分离；超时或中断等待后用 `status <id>` 或 `wait <id>` 查结果，不能把超时当作未执行。取消客户端等待不自动取消 Editor 任务。
- 命令状态持久化到项目 `Library/UnityBridge/jobs`，域重载或编辑器重启后恢复状态，**不自动重放**。最新 128 条状态保留，历史淘汰后不再保证去重。
- 排队任务有期限，过期即取消；只有 queued 状态能取消。正在执行的任意 C# 无法安全强制中止。
- `hierarchy`、`logs`、`state`、`screenshot` 为固定操作，无需每次编译。截图要求启用图形并打开 Scene 视图。
- 同一片段缓存程序集，单域最多 128 个不同片段；达到限制后可通过菜单 Reload Domain 释放。主线程不会等待编译进程。

修改对象仍应正确使用 Undo、Prefab、dirty/save API；桥接不会自动保存场景、回滚部分执行或补充 Undo。

### CLI 本地任务记录（0.4.3+）

- CLI 在提交 `exec`、`screenshot` 前，把任务 ID、端点、工程路径和代码首行摘要追加到 `~/.unity-bridge/jobs.jsonl`，之后再追加看到的状态。只读的 `hierarchy`、`logs`、`state` 不记录。`UNITY_BRIDGE_CLI_JOURNAL` 可以改路径，设为 `off` 则完全不记录（摘要会保存代码首行，介意的话关掉）。
- 记录尽力而为：写不进去时只在 stderr 输出一行 `{"warning": ...}`，命令照常执行，这时打印出的 ID 可能是唯一线索。同一条警告每次命令只出现一次；stderr 不为空不代表命令失败，以 stdout 结果和退出码为准。
- `recent [--limit n] [--project <工程>]` 不连 Unity，按提交时间倒序列出记录。记录里的状态只是本机最后看到的，行动前先 `status`/`wait`。
- `status|wait|cancel <id>` 不带 `--project`/`--url` 时，先用记录的端点并核对工程，不通再按工程重新发现。记录读不了时要求显式指定目标。同一工程里重复使用的 ID 视为同一任务；被 Editor 拒绝的重复提交、查询失败、发往其他工程的查询都不会改写原记录。
- 多个 CLI 进程共享一个记录文件，追加和压缩通过旁边的锁文件串行。文件超过 1 MiB 时，压缩为每个任务一条完整快照，保留最新的不超过 2000 条、512 KiB。
- `--max-chars <n>` 只缩短打印出来的每个文本字段和日志（日志保留最新几行，单行过长时保留行尾），并给出 `truncated` 字段；Editor 中的任务不受影响，去掉该参数再查同一 ID 即可看全文。
- 与 DSH 适配器的任务记录（`~/.dsh/unity-bridge/jobs.jsonl`）相互独立：适配器在记录写不进去时拒绝提交，CLI 只警告。

## 配置与范围

仅监听 `127.0.0.1`，拒绝浏览器 Origin 和非本地主机头。可选环境变量：

| 变量 | 用途 |
|---|---|
| `UNITY_BRIDGE_PORT` | 启动编辑器前指定固定端口，1024–65535 |
| `UNITY_BRIDGE_TOKEN` | 编辑器与客户端同时设置，启用 Bearer 认证；不要写进仓库 |
| `UNITY_BRIDGE_URL` | 客户端显式指定 localhost 地址 |

默认允许本机进程执行 C#，适用于受信任的个人开发环境。当前完整运行验证环境是 Windows / Unity 2022.3.62f3。缺少 Unity 自带 Roslyn/.NET host 时明确报错，不退回旧 CodeDom。

详细协议见 [docs/protocol.md](docs/protocol.md)，实测范围见 [docs/validation.md](docs/validation.md)；本地维护约定见 [AGENTS.md](AGENTS.md)。

## 验证

```powershell
npm test
# 下列测试只能对独立测试工程运行：会延迟主线程、触发域重载。
node tests/editor-smoke.mjs <独立测试工程>
node tests/recovery-smoke.mjs <独立测试工程>
```

这套仓库包含 Unity UPM 包、Codex / Claude Code / Antigravity 插件、DSH 原生适配器、零依赖 Node 客户端和测试。不包含个人 preset、项目素材、用户凭据、Unity 安装文件或测试工程缓存。
