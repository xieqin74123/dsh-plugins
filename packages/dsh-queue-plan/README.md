# DSH 队列提交插件

> ⚠️ 代码由 DSH 生成，未经人工审核；使用前请自行审查。见[仓库说明](../../README.md)。

在 DeepSeek Harness Web UI 的输入框上方增加一条「队列」栏：检测当前执行目标上的批处理队列系统，列出队列、节点分配与资源上限，让用户为当前对话设置一套经过校验的提交参数（队列、节点、CPU、内存、GPU、墙钟、Array），并把对应调度器指令注入 Agent 上下文。

插件对 SSH 插件是**可选依赖**：

- 已加载 `@local/dsh-ssh-hosts` 时，目标跟随「执行目标」栏，可以在 SSH 主机上检测队列并提交；
- 未加载 SSH 插件时，插件独立工作，只检测本机（localhost）。

插件只负责**指引和参数注入**，不会自行提交、取消或修改作业；作业仍由 Agent 用常规工具（远程目标用 `ssh_exec`）创建和提交。

## 支持的系统

| 系统 | 检测命令 | 队列 | 节点分配 | 队列上限 | GPU 类型 |
|---|---|---|---|---|---|
| Slurm | `sinfo` + `scontrol` | 分区（partition） | 每分区节点状态、CPU/内存/GRES | `MaxTime`、`MaxNodes`、`MaxCPUsPerNode`、`MaxMemPerNode` | 从 GRES 解析 |
| PBS（OpenPBS / PBS Pro / Torque） | `qsub` + `qstat` + `pbsnodes` | 队列（queue） | 共享节点池 | `resources_max.*` | `ngpus` + `gpu_model`/`gpu_type` |
| SGE | `qconf` + `qstat` | 队列 | 共享节点池（`qhost`） | 未报告 | — |
| LSF | `bqueues` + `bsub` | 队列 | 共享节点池（`bhosts`） | 未报告 | — |
| HTCondor | `condor_submit` + `condor_status` | 单个 `default`（HTCondor 无分区概念） | — | 未报告 | — |

按 Slurm → PBS → SGE → LSF → HTCondor 的顺序取第一个可用的系统；一个目标同时装了多套时只使用优先级最高的那套。检测不到任何系统时，队列栏显示为灰色且不可点击，`/queue` 与 `queue_info` 会说明原因。

## 功能

- **队列栏**：输入框上方显示 `队列 Slurm · 3 个队列`、`队列 gpu · 2×16` 或 `队列 已关闭`。
  - 检测不到队列系统：灰色、禁用、鼠标悬停说明「目标上没有检测到 Slurm / PBS / SGE / LSF」。
  - 探测失败（SSH 不可达、命令超时等）：显示为可点击的「检测失败」，点击后可在窗口中查看错误并重试。
  - 检测成功：亮起可点击；点击弹出设置窗口。
- **设置窗口**（六栏）：
  1. **使用队列系统**开关。关闭后不注入任何队列参数，只告诉 Agent「用户未指定使用队列系统」。
  2. **队列多选**。Slurm / SGE 一次提交即可列出多条队列；PBS / LSF 每个作业只能指定一条队列，会按所选队列分别投递。每行右侧的 ⓘ 悬停 / 聚焦 / 点击显示该队列的节点分配（空闲 / 混合 / 占用 / 下线 / 其他、CPU 与内存合计、可用的节点明细）。PBS / SGE / LSF 没有分区归属，显示共享节点池。
  3. **标准资源**：节点数量、每节点 CPU、每节点内存（GB）。会同时校验所选队列的最严格上限（每节点与每作业的 CPU/内存）与目标的节点总资源（最大节点 CPU/内存、节点总数、CPU/内存总量）。
  4. **GPU 资源**：GPU 类型下拉（来自 GRES / PBS 节点属性）+ 每节点块数。校验每节点上限、类型总可用块数与队列上限。
  5. **墙钟**：`DD-HH-MM-SS`；支持 `DD:HH:MM:SS`、`HH:MM:SS`、`HH:MM` 简写，校验所选队列的 `MaxTime` / `resources_max.walltime`。
  6. **Array Job**：不使用 / 并行 Array / 串行 Array。串行 Array 额外提供任务间隔（默认 5 分钟）。Slurm / LSF 用 `%1`、SGE 用 `-tc 1` 限制并发；PBS / HTCondor 没有原生并发上限，会提示 Agent 用依赖链 / DAG 自行串行化。任务数受调度器 / 队列上限与插件配置约束。
- **应用后注入**：参数折叠进 `queue-plan` session projection，并立即注入一条用户上下文消息；系统提示每轮都会附带目标、调度器、所选队列、资源、墙钟、Array 设置和调度器指令模板。
- **并行任务规则**：队列开关开启后，注入的应用上下文、系统提示和每轮快照都会明确要求「所有并行任务必须以队列任务形式提交，禁止在登陆节点运行并行任务」。
- **每轮提醒**：每条用户消息开始时，队列设置作为 `session-settings` 快照的一行重新注入（与其他 dock 插件合并为同一条），长对话或上下文压缩后不会丢失。
- **按目标记住**：每个执行目标各保存一份队列设置；切换目标后再切回，会恢复该目标自己的开关、队列、资源和 Array 配置。在另一个目标上应用或关闭队列不会覆盖本目标的设置。
- **目标切换**：切换目标时队列栏重新探测新目标；另一个目标的设置不会套用过来，切回原目标时再恢复该目标自己的记录。
- **Agent 工具**：`queue_info` 读取当前目标的队列目录、节点状态、队列上限与已应用的参数；`refresh=true` 强制重新探测，`queue=<name>` 列出该队列的节点明细。
- **斜杠命令**：`/queue`（查看）、`/queue refresh`（重新探测）、`/queue off`（关闭队列提交）。菜单的「应用」通过 `/queue apply <payload>` 提交完整参数，payload 只是内部传输格式。
- **自动探测**：插件启动时探测 localhost；队列栏发现当前目标没有目录时自动探测一次，打开窗口和切换目标时也会重新探测。

## 安装

本插件是 [dsh-plugins](../../README.md) 里的一个 DSH bundle。在 DSH Web 侧边栏打开 **Plugins → 添加插件**，粘贴：

```text
https://github.com/xieqin74123/dsh-plugins#path:/packages/dsh-queue-plan
```

也可以克隆仓库后填本目录的绝对路径（例如 `/home/you/dsh-plugins/packages/dsh-queue-plan`）。安装后 bundle 默认启用；如果页面没有自动重载，刷新页面或重启 `dsh web`。完整说明见[仓库根 README](../../README.md)。

`dsh-ssh-hosts` 不是必需依赖；要先检测远程队列，请先安装它。

## 配置

bundle 的 patch 默认写入以下配置，可在 `~/.dsh/profiles/web/cordis.patch.yml` 中按行 id `queue-plan` 覆盖：

```yaml
- id: queue-plan
  config:
    discoveryTimeoutMs: 30000
    cacheTtlMs: 60000
    maxOutputBytes: 1048576
    nodeLimit: 60
    maxNodes: 5000
    maxArraySize: 10000
    enableCommands: true
```

| 字段 | 默认值 | 说明 |
|---|---|---|
| `discoveryTimeoutMs` | `30000` | 单目标探测超时；脚本内部每条命令再用 `timeout 8` 兜底 |
| `cacheTtlMs` | `60000` | 探测结果缓存时间；打开窗口时强制刷新 |
| `maxOutputBytes` | `1048576` | stdout / stderr 各自保留的尾部长度 |
| `nodeLimit` | `60` | 每个队列在悬浮明细与工具中保留的节点行数 |
| `maxNodes` | `5000` | 解析节点数的硬上限，避免异常输出撑大界面 |
| `maxArraySize` | `10000` | Array 任务数上限（与调度器 / 队列上限取较小值） |
| `enableCommands` | `true` | 是否注册 `/queue`；窗口的保存路径也依赖它 |

## 检测与解析

一段固定的 POSIX `sh` 脚本在目标上运行（本地 bash 或 SSH 的登录 shell）。脚本先用 `command -v` 判断系统，再按系统执行下表命令，把每段输出包在 `@@CMD <name> <exit>` / `@@END` 标记里；解析在 Host 侧完成（`lib/probe.js`），因此脚本保持简单、解析逻辑可测试。

| 系统 | 采集的原始输出 |
|---|---|
| Slurm | `sinfo -V`、`scontrol show partition -o`、`sinfo -N -h -o "%P\|%N\|%T\|%C\|%m\|%e\|%G"`、`sinfo -h -o "%P\|%a\|%l\|%D\|%t\|%c\|%m\|%G"` |
| PBS | `qstat --version`、`qstat -Qf`、`pbsnodes -a`（无则 `qnodes -a`）、`qstat -B` |
| SGE | `qstat -help`、`qstat -g c`、`qhost` |
| LSF | `lsid`、`bqueues -w`、`bhosts -w` |
| HTCondor | `condor_version`、`condor_status -total` |

脚本与解析对缺失命令、权限不足、超时和截断都做了降级：能解析多少就显示多少，解析失败时队列栏保持灰色并给出原因，不会影响会话。

## 校验规则

- **队列上限**：多选队列时按最严格的队列校验（保守做法：Slurm / SGE 只提交一次，PBS / LSF 会按队列分别投递，都必须满足）。0 表示「未报告」，不作为限制。
- **节点总资源**：节点数不超过目标节点总数；每节点 CPU / 内存不超过最大节点；合计 CPU / 内存 / GPU 不超过目标总量。
- **墙钟**：必须符合 `DD-HH-MM-SS`，且不超过所选队列的最严格上限。
- **Array**：任务数不超过调度器默认 / 队列上限 / 配置上限；串行间隔 1–1440 分钟。
- **GPU**：类型必须在目标上存在；每节点块数不超过节点 / 队列上限；合计块数不超过该类型的可用总数。

校验在浏览器里即时反馈，Host 在应用时用同一套规则再校验一次（`lib/limits.js`），因此绕过界面直接构造 payload 也会被拒绝。

## 注入的指令

| 系统 | 指令示例 |
|---|---|
| Slurm | `#SBATCH --partition=gpu`、`--nodes`、`--cpus-per-task`、`--mem`、`--gres=gpu:a100:1`、`--time`、`--array=1-8%1` |
| PBS | `#PBS -q <queue>`、`#PBS -l select=N:ncpus=C:mem=Mmb:ngpus=G`、`#PBS -l walltime=HH:MM:SS`、`#PBS -J 1-N` |
| SGE | `#$ -q a,b`、`#$ -pe smp N`、`#$ -l h_vmem`、`#$ -l h_rt`、`#$ -t 1-N` |
| LSF | `#BSUB -q`、`#BSUB -n`、`#BSUB -R "span[ptile=C]"`、`#BSUB -M`、`#BSUB -W`、`#BSUB -J` |
| HTCondor | `request_cpus`、`request_memory`、`request_gpus`、`queue N` |

这些指令是**建议模板**：不同版本和集群的拼写、资源单位、GPU 资源名可能不同。注入文本会明确要求 Agent 在提交前用目标上的 `sbatch --help`、`qsub -?`、`qconf -sq <queue>` 等确认，并且只有在用户明确要求时才提交作业。

## 与 SSH 插件的关系

- 通过 `ctx.get('sshExecution')` 动态读取服务，不声明硬依赖。
- 服务存在：用 `sshExecution.resolveSession(session)` 解析当前目标，用 `sshExecution.run(...)` 在 localhost 或 SSH 主机上执行同一段探测脚本，并镜像 `/ssh`、`/ssh-local`、`/ssh-<slug>` 命令来感知目标切换。
- 服务不存在：目标固定为 localhost，探测走 `lib/local-exec.js`（本地 bash、进程组超时/取消、输出截断）。
- SSH 插件被卸载后重新启用不需要重载本插件：每次解析目标都会重新查找服务。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host 插件：探测缓存、`queue-plan` projection、`queue_info` 工具、系统提示、每轮快照、`/queue` 命令 |
| `client.js` | 队列栏与六栏设置窗口（React，无构建步骤） |
| `lib/probe.js` | 探测脚本与输出解析（纯函数，带单元测试） |
| `lib/limits.js` | 默认值、队列上限折叠、校验、payload 归一化 |
| `lib/directives.js` | 各调度器的指令模板、限制说明与上下文文本 |
| `test/` | `node --test test/*.test.mjs` |

## 已知限制

- 只支持 Web / Electron 桌面端；headless / CLI 没有对应 UI，插件会安全退化。
- 队列状态是探测时刻的快照（默认 60 秒缓存），不持续轮询；打开窗口会强制刷新。
- SGE 的节点与容量来自 `qhost`，队列本身来自 `qstat -g c`；`qhost` 不可用时退回 `qstat` 的槽位计数。
- PBS / LSF 一个作业只能指定一条队列，多选时会各投递一次；Torque / 不同 LSF 版本的资源语法需要在提交前确认。
- SGE、LSF 的队列资源上限通常需要 `qconf -sq` / `bqueues -l` 才能拿到，本插件没有解析，界面显示「未报告」，只按节点总资源校验。
- GPU 类型在 PBS 上依赖节点属性（`gpu_model` / `gpu_type`），属性缺失时统一显示为 `gpu`。
- PBS 的 `resources_max.ncpus` / `resources_max.mem` 被当作每个作业的上限（CPU 合计 / 内存合计）参与校验；不同版本的 chunk 语义可能不同，提交前请确认。
