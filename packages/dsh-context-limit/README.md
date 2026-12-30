# DSH 上下文上限插件

> ⚠️ 代码由 DSH 生成，未经人工审核；使用前请自行审查。见[仓库说明](../../README.md)。

在 DeepSeek Harness Web UI 的模型选择器旁（输入框右下角、通知铃铛左侧）增加一个紧凑的「上下文」控件：为当前对话选择模型的**上下文上限**（跟随模型、预设档位或自定义 token 数），并在 token 用量接近上限时**自动压缩较早的上下文**。选择按会话持久保存，同时反映到内置的上下文占用表。

## 功能

- **上下文控件**：位于输入框右下角、模型选择器旁、通知铃铛左侧，显示上下文图标与当前值（`128K` 或 `自动`）；设置了上限且已获得用量数据时，还会显示当前占用百分比。点击后向上弹出菜单。
- **选择上限**：
  - **跟随模型（自动）**：不额外设限，沿用模型声明的上下文窗口与内置压缩策略，插件不改变默认行为；
  - **预设档位**：`128K` / `256K` / `512K` / `1M`；
  - **自定义**：输入 token 数，支持 `128k`、`1.5M`、`200000` 等写法。
- **有效窗口**：实际生效窗口为 `min(所选上限, 模型声明窗口)`；如果模型适配器没有声明窗口，则使用所选上限。菜单会提示被模型窗口限制的情况。选择不低于模型窗口的上限时，仍会按 `thresholdRatio` 在早于内置触发点时提前压缩。
- **自动压缩**：复用当前 Agent 预设里的内置压缩后端（`@deepseek-ai/dsh-compaction-basic`）完成摘要、压缩锁、摘要预算、溢出恢复与失败保护。插件通过 `ctx.llm.resolveModelInfo()` 向该后端报告一个**虚拟上下文窗口**，使它的压力触发点等于有效窗口的 `thresholdRatio`（默认 0.85）：
  - 例如 1M 模型选择 `128K`：内置触发点从约 943K 提前到 111,411（约 108.8K，85% × 128K）；
  - 虚拟窗口永远不会高于模型声明的真实窗口；小窗口模型（如 128K）会保留内置更早、更安全的触发点，菜单显示实际触发值；
  - 选择 `auto` 或关闭 `autoCompact` 时不改动任何方法，完全沿用内置策略。
- **占用表一致**：插件包装 `ctx.llm.prepareCall`，把请求的 `contextWindow` 报告为有效上限（仅在适配器已声明窗口且上限更小时），因此 `request/context` 事件、内置上下文占用环与统计按所选上限计算；卸载时恢复原方法。
- **会话持久**：选择通过 `context-limit` session projection 折叠 `/context` 的 `command/run` + `command/done` 事件保存，刷新、重连、恢复会话后仍然保持；不新增自定义事件类型。
- **每轮设置快照**：设置了上限时，每条用户消息会附带一行 `Context limit` 的 `session-settings` 快照（与其它 dock 插件合并成同一条），包含当前上限与实际压缩触发点；跟随模型时不额外注入。
- **斜杠命令 `/context`**：
  - `/context` 或 `/context status` — 查看当前上限、模型窗口、当前用量、实际触发点和内置压缩状态；
  - `/context 128k`、`/context 1M`、`/context 200000` — 设置上限；
  - `/context auto` — 清除上限，跟随模型窗口。

## 安装

本插件是 [dsh-plugins](../../README.md) 里的一个 DSH bundle。在 DSH Web 侧边栏打开 **Plugins → 添加插件**，把下面这一行粘贴到输入框：

```text
https://github.com/xieqin74123/dsh-plugins#path:/packages/dsh-context-limit
```

也可以先把仓库克隆到本地，在同一个输入框里填本目录的绝对路径（例如 `/home/you/dsh-plugins/packages/dsh-context-limit`）。安装后 bundle 默认启用；如果页面没有自动重载，刷新页面或重启 `dsh web`。完整说明见[仓库根 README](../../README.md)。

## 配置

bundle 的 patch 默认写入以下配置，可在 `~/.dsh/profiles/web/cordis.patch.yml` 中按行 id 覆盖：

```yaml
- id: context-limit
  config:
    defaultLimitTokens: 0
    presets: [131072, 262144, 524288, 1048576]
    thresholdRatio: 0.85
    minLimitTokens: 32768
    maxLimitTokens: 16777216
    autoCompact: true
    enableCommands: true
```

| 字段 | 默认值 | 说明 |
|---|---|---|
| `defaultLimitTokens` | `0` | 新会话的默认上限；`0` 表示跟随模型。只影响尚未记录选择的会话 |
| `presets` | `[131072, 262144, 524288, 1048576]` | 菜单中提供的预设档位；超出 `minLimitTokens`–`maxLimitTokens` 的条目会被忽略 |
| `thresholdRatio` | `0.85` | 按上限压缩的触发比例（有效窗口的百分比），限制在 `0.3`–`0.95` |
| `minLimitTokens` | `32768` | 允许选择的最小上限 |
| `maxLimitTokens` | `16777216` | 允许选择的最大上限 |
| `autoCompact` | `true` | 是否按所选上限提前触发压缩；关闭后只显示上限，自动压缩仍按内置模型窗口策略运行 |
| `enableCommands` | `true` | 是否注册 `/context` 命令；菜单依赖它提交选择。关闭后菜单只读并提示，无法修改上限 |

## 与内置压缩的关系

- **依赖当前预置的压缩后端**：目标 Agent 的预设组合需要挂载 `@deepseek-ai/dsh-compaction-basic` 并启用其自动压缩（Web 的 standard / chat / ptc / minimal 预设默认满足）。没有可用后端或后端关闭自动压缩时，插件只保存并显示上限，菜单会给出提示并在日志中警告一次，不会压缩。
- **跟随模型（自动）**：不改动 `resolveModelInfo` 与 `prepareCall`，内置策略保持原样。
- **设置上限后**：插件只改变内置后端的压力触发点；是否压缩、压缩哪段历史、摘要怎么写、失败如何暂停、溢出如何恢复、`/compact` 如何工作，全部沿用内置实现。
- **小窗口模型**：内置策略会预留 `headroomTokens`（默认 32K）和摘要输出空间；当模型声明窗口较小时，实际触发点可能早于 `thresholdRatio`，菜单与 `/context` 显示的是实际触发值，并提示沿用内置策略。
- **软上限**：压缩在步骤边界（`agent/pre-step`）评估。单个步骤内新贴入的超大消息或极大的工具输出可能先越过所选上限到达下一次检查；若超过模型真实窗口，仍由内置的上下文溢出恢复兜底。
- **不改变模型真实窗口**：插件不修改模型服务端容量；摘要请求仍按真实模型能力生成。选择上限只是工作上限与压缩触发线。
- **显示单位**：菜单与 `/context` 的 K/M 按二进制换算（1K = 1024 tokens，1M = 1048576 tokens）；预设按钮的提示文字会同时给出精确 token 数。`/context <token>` 也接受 `128k`、`1.5M` 或纯数字。
- **摘要成本**：每次自动压缩会额外发起一次摘要模型请求，并把较早历史替换成一条摘要；原始日志仍保留在会话文件中。
- **方法包装**：插件在共享 `llm` 服务实例上临时包装 `resolveModelInfo` 与 `prepareCall`，只对当前发起调用的 Agent 会话且路由匹配的请求生效，并在卸载时按所有权恢复。若同时启用其它修改这两个方法的插件，以最后加载者为准。
- **旧会话恢复**：若会话在本插件启用或更新前就已打开，客户端缓存可能缺少本插件的投影键。控件会在缺失时自动请求一次该会话的最新投影（必要时直连 `session.projections` 读取），失败时显示错误与“重试”按钮，不会一直停留在加载中。

## 验证与限制

- 已在 DSH `0.4.0-rc.1`（Web profile）上开发；`engines.dsh` 范围见 `package.json`。控件注册在 `conversation.input.right` 槽位（order 19），与通知铃铛（order 20）和模型选择器相邻。
- 插件只读写自己的 session projection、临时 `llm` 方法包装和 profile 配置，不收集数据、不上报遥测。
- 虚拟窗口依赖内置 `compaction-basic` 的默认触发公式（`min(W × 0.9, W − 32K)`）与公开的 `.config` 策略；若预置覆盖了压缩策略，插件会读取该策略计算虚拟窗口，并在无法留下可行摘要预算时退回到内置原始行为。
