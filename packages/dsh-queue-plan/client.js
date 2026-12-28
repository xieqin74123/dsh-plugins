window.__ModuleLoader__.load({
  id: '@local/dsh-queue-plan',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement

    const PACKAGE = '@local/dsh-queue-plan'
    const PROJECTION_KEY = 'queue-plan'
    const COMMAND = '/queue'
    const WALLTIME_DEFAULT = 24 * 3600
    const ARRAY_SIZE_CAP = 10000

    const SCHEDULER_LABEL = {
      slurm: 'Slurm',
      pbs: 'PBS',
      sge: 'SGE',
      lsf: 'LSF',
      htcondor: 'HTCondor',
      none: '',
    }

    const ARRAY_LIMIT = {
      slurm: 1001,
      pbs: 20000,
      sge: 100000,
      lsf: 0,
      htcondor: 0,
    }

    const zh = {
      'q.label': '队列',
      'q.choose': '设置队列提交参数',
      'q.aria': '队列提交：{label}。点击设置',
      'q.noneTitle': '未检测到队列系统',
      'q.noneValue': '不可用',
      'q.detecting': '检测中…',
      'q.probeWarning': '最近一次检测失败，以下为上次成功的数据：{error}',
      'q.chipCatalog': '{label} · {n} 个队列',
      'q.chipPlan': '{queues} · {nodes}×{cpus}',
      'q.chipOff': '已关闭',
      'q.hint': '当前目标 {target} · 点击设置队列提交参数',
      'q.hintOff': '目标 {target} 上没有检测到 Slurm / PBS / SGE / LSF 等队列系统',
      'q.hintError': '目标 {target} 的队列检测失败：{error}',
      'q.title': '队列提交指引',
      'q.subtitle': '目标 {target}',
      'q.refresh': '重新检测队列',
      'q.refreshing': '正在检测…',
      'q.close': '关闭',
      'q.loading': '正在读取目标上的队列系统…',
      'q.loadFailed': '队列读取失败：{error}',
      'q.retry': '重试',
      'q.detected': '检测到 {label}',
      'q.detectedVersion': '检测到 {label} {version}',
      'q.noQueues': '没有发现可提交的队列。',
      'q.step1': '使用队列系统',
      'q.step1Hint': '关闭后不会注入任何队列参数，只告诉 Agent「用户未指定使用队列系统」；开启后会要求所有并行任务必须以队列任务形式提交，禁止在登陆节点运行并行任务。',
      'q.on': '启用',
      'q.off': '关闭',
      'q.step2': '队列（可多选）',
      'q.step2Hint': '可选多条队列：Slurm / SGE 在一次提交里列出队列，PBS / LSF 每个作业只能指定一条队列，会按队列分别投递。鼠标移到 ⓘ 上查看节点分配。',
      'q.queueNodes': '{idle}/{total} 空闲',
      'q.queueWall': '墙钟 ≤ {wall}',
      'q.queueDown': '不可用',
      'q.tipAria': '查看队列 {name} 的节点分配',
      'q.tipTitle': '{name} 节点分配',
      'q.tipShared': 'PBS / SGE / LSF 没有分区归属，以下为共享节点池。',
      'q.tipStates': '空闲 {idle} · 混合 {mixed} · 占用 {alloc} · 下线 {down} · 其他 {other}',
      'q.tipCapacity': '共 {nodes} 节点 · {cpus} 核 · {mem}',
      'q.tipLimits': '队列上限：{limits}',
      'q.tipEmpty': '没有节点明细。',
      'q.tipMore': '还有 {n} 个节点未显示。',
      'q.stateIdle': '空闲',
      'q.stateMixed': '混合',
      'q.stateAlloc': '占用',
      'q.stateDown': '下线',
      'q.stateOther': '其他',
      'q.step3': '标准资源',
      'q.step3Hint': 'CPU 与内存按每个节点计算；超过队列上限或节点总资源时无法应用。',
      'q.nodes': '节点数量',
      'q.cpus': '每节点 CPU',
      'q.ram': '每节点内存',
      'q.unitNodes': '节点',
      'q.unitCpus': '核',
      'q.unitGb': 'GB',
      'q.unitGpus': '块',
      'q.total': '合计：{nodes} 节点 · {cpus} 核 · {ram} · {gpus}',
      'q.noGpu': '不使用 GPU',
      'q.limitsLine': '所选队列的最严格上限：{limits}',
      'q.limitCpusJob': 'CPU/作业 ≤ {n}',
      'q.limitRamJob': '内存/作业 ≤ {value}',
      'q.limitArray': 'Array ≤ {n}',
      'q.limitsUnknown': '所选队列没有报告资源上限。',
      'q.limitWalltime': '墙钟 ≤ {value}',
      'q.limitNodes': '节点 ≤ {n}',
      'q.limitCpus': '每节点 CPU ≤ {n}',
      'q.limitRam': '每节点内存 ≤ {value}',
      'q.limitGpus': '每节点 GPU ≤ {n}',
      'q.durDay': '{n} 天',
      'q.durHour': '{n} 小时',
      'q.durMin': '{n} 分钟',
      'q.step4': 'GPU 资源',
      'q.gpuType': 'GPU 类型',
      'q.gpuNone': '不使用 GPU',
      'q.gpuCount': '每节点数量',
      'q.gpuUnavailable': '目标上没有检测到 GPU。',
      'q.gpuAvail': '{n} 块可用',
      'q.gpuNodeSummary': '{type} · 每节点最多 {perNode} 块 · 共 {total} 块可用',
      'q.step5': '墙钟',
      'q.walltime': '墙钟设置',
      'q.wallPlaceholder': '例如 01-00-00-00',
      'q.wallParsed': '= {text}',
      'q.wallHint': '格式 DD-HH-MM-SS（天-时-分-秒）',
      'q.step6': 'Array Job',
      'q.arrayMode': 'Array 类型',
      'q.arrayNone': '不使用',
      'q.arrayParallel': '并行 Array',
      'q.arraySerial': '串行 Array',
      'q.arraySize': '任务数',
      'q.arrayGap': '任务间隔',
      'q.unitTasks': '个',
      'q.unitMin': '分钟',
      'q.arraySerialHint': '串行 Array 会限制同时只运行一个任务，相邻任务至少间隔设定时间。',
      'q.arraySerialHintManual': 'PBS / HTCondor 的 Array 没有并发上限，需要提交脚本自行串行化（依赖链或 DAG），并保证相邻任务的开始时间至少相隔设定时间。',
      'q.offNote': '队列参数不会注入；保存后 Agent 只知道你没有指定队列系统。',
      'q.footerHint': '参数按执行目标保存并注入本会话，由 Agent 按此生成并提交作业。',
      'q.apply': '应用',
      'q.applying': '正在应用…',
      'q.cancel': '取消',
      'q.commandError': '操作失败：{error}',
      'q.errQueues': '至少选择一个队列。',
      'q.errQueueDown': '队列「{queue}」当前不可用，请取消选择。',
      'q.errNodesMin': '节点数量至少为 1。',
      'q.errNodesLimit': '队列「{queue}」最多允许 {limit} 个节点，当前 {value}。',
      'q.errNodesCluster': '目标只有 {limit} 个节点，当前 {value}。',
      'q.errCpusMin': '每节点 CPU 至少为 1。',
      'q.errCpusNodeLimit': '队列「{queue}」每节点最多 {limit} 核，当前 {value}。',
      'q.errCpusNodeCluster': '节点最大只有 {limit} 核，当前每节点 {value}。',
      'q.errCpusTotalLimit': '队列「{queue}」每个作业最多 {limit} 核，当前合计 {value}。',
      'q.errCpusTotalCluster': '目标总共只有 {limit} 核，当前合计 {value}。',
      'q.errRamMin': '每节点内存必须大于 0。',
      'q.errRamNodeLimit': '队列「{queue}」每节点最多 {limit}，当前 {value}。',
      'q.errRamNodeCluster': '节点最大只有 {limit} 内存，当前每节点 {value}。',
      'q.errRamTotalCluster': '目标总共只有 {limit} 内存，当前合计 {value}。',
      'q.errRamTotalLimit': '队列「{queue}」每个作业最多 {limit} 内存，当前合计 {value}。',
      'q.errGpuType': '请选择可用的 GPU 类型，或把数量设为 0。',
      'q.errGpuNodeLimit': '队列「{queue}」每节点最多 {limit} 块 {type}，当前 {value}。',
      'q.errGpuNodeCluster': '每个节点最多 {limit} 块 {type}，当前 {value}。',
      'q.errGpuTotal': '目标只有 {limit} 块 {type}，当前合计 {value}。',
      'q.errWallFormat': '墙钟格式应为 DD-HH-MM-SS（时 0-23、分/秒 0-59）。',
      'q.errWallLimit': '队列「{queue}」墙钟上限为 {limit}，当前 {value}。',
      'q.errArrayMin': 'Array 任务数至少为 1。',
      'q.errArrayMax': 'Array 任务数最多 {limit}，当前 {value}。',
      'q.errGap': '串行 Array 间隔应在 1–1440 分钟之间。',
      'q.planOff': '已关闭队列提交',
      'q.planForOther': '已记录的参数属于其他目标',
      'q.probeFailed': '检测失败',
      'q.errQueueMissing': '队列「{queue}」已不在目标上，请重新选择。',
      'q.loadingShort': '读取中…',
    }

    const en = {
      'q.label': 'Queue',
      'q.choose': 'Set queue submission parameters',
      'q.aria': 'Queue submission: {label}. Click to configure',
      'q.noneTitle': 'No queue system detected',
      'q.noneValue': 'Unavailable',
      'q.detecting': 'Detecting…',
      'q.probeWarning': 'The last probe failed; showing the last successful result: {error}',
      'q.chipCatalog': '{label} · {n} queues',
      'q.chipPlan': '{queues} · {nodes}×{cpus}',
      'q.chipOff': 'Off',
      'q.hint': 'Current target: {target} · click to configure queue submission',
      'q.hintOff': 'No Slurm / PBS / SGE / LSF queue system was detected on {target}',
      'q.hintError': 'Queue detection failed on {target}: {error}',
      'q.title': 'Queue submission',
      'q.subtitle': 'Target {target}',
      'q.refresh': 'Detect queues again',
      'q.refreshing': 'Detecting…',
      'q.close': 'Close',
      'q.loading': 'Reading the queue system on the target…',
      'q.loadFailed': 'Could not read queues: {error}',
      'q.retry': 'Retry',
      'q.detected': 'Detected {label}',
      'q.detectedVersion': 'Detected {label} {version}',
      'q.noQueues': 'No queue is available for submission.',
      'q.step1': 'Use the queue system',
      'q.step1Hint': 'When off, no queue parameters are injected; the Agent is only told that the user did not specify a queue system. When on, all parallel tasks must be submitted as queue jobs, never on login nodes.',
      'q.on': 'On',
      'q.off': 'Off',
      'q.step2': 'Queues (multiple allowed)',
      'q.step2Hint': 'Select several queues: Slurm / SGE take a queue list in one submission, while PBS / LSF accept one queue per job and are submitted once per queue. Hover ⓘ for node allocation.',
      'q.queueNodes': '{idle}/{total} idle',
      'q.queueWall': 'walltime ≤ {wall}',
      'q.queueDown': 'Down',
      'q.tipAria': 'Show node allocation for queue {name}',
      'q.tipTitle': '{name} node allocation',
      'q.tipShared': 'PBS / SGE / LSF queues do not own partitions; this is the shared node pool.',
      'q.tipStates': 'Idle {idle} · mixed {mixed} · allocated {alloc} · down {down} · other {other}',
      'q.tipCapacity': '{nodes} nodes · {cpus} CPUs · {mem}',
      'q.tipLimits': 'Queue limits: {limits}',
      'q.tipEmpty': 'No node detail was reported.',
      'q.tipMore': '{n} more node(s) not shown.',
      'q.stateIdle': 'idle',
      'q.stateMixed': 'mixed',
      'q.stateAlloc': 'allocated',
      'q.stateDown': 'down',
      'q.stateOther': 'other',
      'q.step3': 'Standard resources',
      'q.step3Hint': 'CPU and memory are per node; values above the queue limits or the node capacity cannot be applied.',
      'q.nodes': 'Nodes',
      'q.cpus': 'CPUs per node',
      'q.ram': 'Memory per node',
      'q.unitNodes': 'nodes',
      'q.unitCpus': 'cores',
      'q.unitGb': 'GB',
      'q.unitGpus': 'GPUs',
      'q.total': 'Total: {nodes} nodes · {cpus} CPUs · {ram} · {gpus}',
      'q.noGpu': 'no GPUs',
      'q.limitsLine': 'Selected queue limits (strictest): {limits}',
      'q.limitCpusJob': 'CPUs/job ≤ {n}',
      'q.limitRamJob': 'RAM/job ≤ {value}',
      'q.limitArray': 'array ≤ {n}',
      'q.limitsUnknown': 'The selected queues report no resource limits.',
      'q.limitWalltime': 'walltime ≤ {value}',
      'q.limitNodes': 'nodes ≤ {n}',
      'q.limitCpus': 'CPUs/node ≤ {n}',
      'q.limitRam': 'RAM/node ≤ {value}',
      'q.limitGpus': 'GPUs/node ≤ {n}',
      'q.durDay': '{n} d',
      'q.durHour': '{n} h',
      'q.durMin': '{n} min',
      'q.step4': 'GPU resources',
      'q.gpuType': 'GPU type',
      'q.gpuNone': 'No GPU',
      'q.gpuCount': 'Count per node',
      'q.gpuUnavailable': 'No GPU was detected on the target.',
      'q.gpuAvail': '{n} available',
      'q.gpuNodeSummary': '{type} · up to {perNode} per node · {total} available',
      'q.step5': 'Walltime',
      'q.walltime': 'Walltime',
      'q.wallPlaceholder': 'for example 01-00-00-00',
      'q.wallParsed': '= {text}',
      'q.wallHint': 'Format DD-HH-MM-SS (days-hours-minutes-seconds)',
      'q.step6': 'Array job',
      'q.arrayMode': 'Array type',
      'q.arrayNone': 'None',
      'q.arrayParallel': 'Parallel array',
      'q.arraySerial': 'Serial array',
      'q.arraySize': 'Tasks',
      'q.arrayGap': 'Gap between tasks',
      'q.unitTasks': 'tasks',
      'q.unitMin': 'minutes',
      'q.arraySerialHint': 'A serial array runs one task at a time and waits the gap between consecutive task starts.',
      'q.arraySerialHintManual': 'PBS / HTCondor arrays have no concurrency cap; the submit script must serialize them (a dependency chain or DAG) and keep the configured gap between task starts.',
      'q.offNote': 'Queue parameters are not injected; the Agent is only told that the user did not specify a queue system.',
      'q.footerHint': 'The plan is saved per execution target and injected into this conversation; the Agent generates and submits the job from it.',
      'q.apply': 'Apply',
      'q.applying': 'Applying…',
      'q.cancel': 'Cancel',
      'q.commandError': 'Action failed: {error}',
      'q.errQueues': 'Select at least one queue.',
      'q.errQueueDown': 'Queue "{queue}" is currently down; deselect it.',
      'q.errNodesMin': 'Request at least one node.',
      'q.errNodesLimit': 'Queue "{queue}" allows at most {limit} node(s); {value} requested.',
      'q.errNodesCluster': 'The target has only {limit} node(s); {value} requested.',
      'q.errCpusMin': 'Request at least one CPU per node.',
      'q.errCpusNodeLimit': 'Queue "{queue}" allows at most {limit} CPU(s) per node; {value} requested.',
      'q.errCpusNodeCluster': 'The largest node has {limit} CPU(s); {value} requested per node.',
      'q.errCpusTotalLimit': 'Queue "{queue}" allows at most {limit} CPU(s) per job; {value} requested in total.',
      'q.errCpusTotalCluster': 'The target has only {limit} CPU(s); {value} requested in total.',
      'q.errRamMin': 'Request some memory per node.',
      'q.errRamNodeLimit': 'Queue "{queue}" allows at most {limit} per node; {value} requested.',
      'q.errRamNodeCluster': 'The largest node has {limit}; {value} requested per node.',
      'q.errRamTotalCluster': 'The target has only {limit} in total; {value} requested.',
      'q.errRamTotalLimit': 'Queue "{queue}" allows at most {limit} per job; {value} requested in total.',
      'q.errGpuType': 'Choose an available GPU type, or request zero GPUs.',
      'q.errGpuNodeLimit': 'Queue "{queue}" allows at most {limit} {type} GPU(s) per node; {value} requested.',
      'q.errGpuNodeCluster': 'Each node has at most {limit} {type} GPU(s); {value} requested.',
      'q.errGpuTotal': 'Only {limit} {type} GPU(s) are available; {value} requested in total.',
      'q.errWallFormat': 'Walltime must be DD-HH-MM-SS (hours 0-23, minutes/seconds 0-59).',
      'q.errWallLimit': 'Queue "{queue}" allows walltime up to {limit}; {value} requested.',
      'q.errArrayMin': 'An array needs at least one task.',
      'q.errArrayMax': 'At most {limit} array task(s) are allowed; {value} requested.',
      'q.errGap': 'The serial array gap must be between 1 and 1440 minutes.',
      'q.planOff': 'Queue submission is off',
      'q.planForOther': 'The recorded plan belongs to another target',
      'q.probeFailed': 'Detection failed',
      'q.errQueueMissing': 'Queue "{queue}" is no longer on the target; select another one.',
      'q.loadingShort': 'Loading…',
    }

    const STYLE = `
.dsh-queue-bar{box-sizing:border-box;width:calc(100% - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset));max-width:calc(var(--dsh-composer-card-max-width) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset));margin:0 auto;padding:0 var(--dsh-composer-dock-inset);display:flex;align-items:center;gap:8px;flex:none}
.dsh-queue-trigger{box-sizing:border-box;display:inline-flex;align-items:center;gap:7px;max-width:100%;min-height:28px;padding:2px 9px 2px 8px;border:.5px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:12px;line-height:18px}
.dsh-queue-trigger:hover,.dsh-queue-trigger[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-queue-trigger:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.dsh-queue-trigger svg{flex:none;display:block}
.dsh-queue-trigger:not(.dsh-queue-triggerOff):not(.dsh-queue-triggerError) > svg:first-child{color:var(--dsw-alias-state-business-primary)}
.dsh-queue-triggerError > svg:first-child{color:var(--dsw-alias-state-warn-primary)}
.dsh-queue-triggerError{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary)}
.dsh-queue-triggerError .dsh-queue-value{color:var(--dsw-alias-state-warn-primary)}
.dsh-queue-triggerOff{opacity:.5;cursor:not-allowed;filter:grayscale(1)}
.dsh-queue-triggerOff:hover{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary)}
.dsh-queue-disabledWrap{display:inline-flex;min-width:0;max-width:100%}
.dsh-queue-label{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.dsh-queue-value{min-width:0;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-mono);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}
.dsh-queue-chevron{flex:none;color:var(--dsw-alias-label-tertiary)}
.dsh-queue-overlay{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box}
.dsh-queue-mask{position:absolute;inset:var(--dsh-frame-chrome-top,0px) 0 0;background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur)}
.dsh-queue-panel{position:relative;z-index:1;display:flex;flex-direction:column;width:min(560px,100%);max-height:min(780px,calc(100vh - 40px));border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-panel);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);overflow:hidden;font-size:13px;line-height:20px;--dsh-queue-mono:var(--dsw-font-mono)}
.dsh-queue-panel:focus{outline:none}
.dsh-queue-head{display:flex;align-items:flex-start;gap:10px;padding:14px 16px 10px;border-bottom:.5px solid var(--dsw-alias-border-l1);flex:none}
.dsh-queue-headIcon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:8px;background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-label-primary-bluish)}
.dsh-queue-headMain{flex:1;min-width:0}
.dsh-queue-title{font-size:14px;font-weight:600;line-height:22px}
.dsh-queue-sub{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-mono);font-size:10px;line-height:15px}
.dsh-queue-headActions{flex:none;display:flex;align-items:center;gap:2px}
.dsh-queue-iconButton{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:0 0;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.dsh-queue-iconButton:hover,.dsh-queue-iconButton:focus-visible{background:var(--dsw-alias-fill-l1);color:var(--dsw-alias-label-primary)}
.dsh-queue-iconButton:disabled{opacity:.45;cursor:default}
.dsh-queue-body{flex:1;min-height:0;overflow-y:auto;padding:12px 16px 4px}
.dsh-queue-banner{display:flex;align-items:center;gap:7px;padding:7px 10px;margin-bottom:12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-fill-l1);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
.dsh-queue-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}
.dsh-queue-dot[data-state=error]{background:var(--dsw-alias-state-error-primary)}
.dsh-queue-dot[data-state=idle]{background:var(--dsw-alias-state-idle-primary)}
.dsh-queue-bannerText{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-queue-muted{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.dsh-queue-state{padding:18px 8px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.dsh-queue-section{padding:3px 0 13px;border-bottom:.5px solid var(--dsw-alias-border-l1);margin-bottom:12px}
.dsh-queue-section:last-child{border-bottom:0;margin-bottom:0}
.dsh-queue-sectionHead{display:flex;align-items:center;gap:8px;min-height:24px}
.dsh-queue-step{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:var(--dsw-alias-fill-l2);color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:18px;font-weight:600}
.dsh-queue-sectionTitle{font-size:13px;font-weight:600;line-height:20px}
.dsh-queue-hint{margin:3px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.dsh-queue-sectionBody{margin-top:9px}
.dsh-queue-switchRow{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap}
.dsh-queue-switch{display:inline-flex;align-items:center;gap:8px;min-height:28px;padding:0;border:0;background:0 0;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
.dsh-queue-switch:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;border-radius:4px}
.dsh-queue-switchTrack{position:relative;display:inline-flex;align-items:center;width:32px;height:18px;border-radius:999px;background:var(--dsw-alias-fill-l2);transition:background .15s}
.dsh-queue-switchTrack[data-on=true]{background:var(--dsw-alias-state-business-primary)}
.dsh-queue-switchKnob{position:absolute;left:2px;top:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground);transition:transform .15s}
.dsh-queue-switchTrack[data-on=true] .dsh-queue-switchKnob{transform:translateX(14px)}
.dsh-queue-queueList{display:flex;flex-direction:column;gap:2px}
.dsh-queue-queueItem{display:flex;align-items:center;gap:4px;min-height:34px;padding:3px 4px 3px 6px;border-radius:var(--dsw-radius-md)}
.dsh-queue-queueItem:hover{background:var(--dsw-alias-fill-l1)}
.dsh-queue-queueItem[data-down=true]{opacity:.55}
.dsh-queue-checkLabel{display:flex;align-items:center;gap:8px;flex:1;min-width:0;cursor:pointer}
.dsh-queue-checkLabel[data-disabled=true]{cursor:not-allowed}
.dsh-queue-checkInput{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
.dsh-queue-checkBox{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border:.5px solid var(--dsw-alias-border-l2);border-radius:4px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary-foreground)}
.dsh-queue-checkInput:checked + .dsh-queue-checkBox{background:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary)}
.dsh-queue-checkInput:focus-visible + .dsh-queue-checkBox{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.dsh-queue-queueName{flex:none;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-mono);font-size:12px;line-height:18px}
.dsh-queue-queueMeta{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
.dsh-queue-badge{flex:none;padding:0 5px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-label-primary);font-size:9px;line-height:15px;text-transform:uppercase}
.dsh-queue-info{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:50%;background:0 0;color:var(--dsw-alias-label-tertiary);cursor:help}
.dsh-queue-info:hover,.dsh-queue-info:focus-visible,.dsh-queue-info[aria-expanded=true]{background:var(--dsw-alias-fill-l2);color:var(--dsw-alias-label-primary)}
.dsh-queue-empty{margin:6px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11px}
.dsh-queue-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.dsh-queue-grid[data-cols="2"]{grid-template-columns:repeat(2,minmax(0,1fr))}
.dsh-queue-grid[data-cols="1"]{grid-template-columns:minmax(0,1fr)}
.dsh-queue-field{display:flex;flex-direction:column;gap:3px;min-width:0}
.dsh-queue-fieldLabel{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
.dsh-queue-inputWrap{display:flex;align-items:center;gap:5px;box-sizing:border-box;height:30px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform)}
.dsh-queue-inputWrap:focus-within{border-color:var(--dsw-alias-state-business-primary)}
.dsh-queue-inputWrap[data-error=true]{border-color:var(--dsw-alias-state-error-primary)}
.dsh-queue-input{flex:1;min-width:0;width:100%;height:100%;padding:0;border:0;background:0 0;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px}
.dsh-queue-input:focus{outline:none}
.dsh-queue-input:disabled{color:var(--dsw-alias-label-tertiary);cursor:not-allowed}
.dsh-queue-mono{font-family:var(--dsw-font-mono)}
.dsh-queue-unit{flex:none;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
.dsh-queue-error{color:var(--dsw-alias-state-error-primary);font-size:10px;line-height:15px;overflow-wrap:anywhere}
.dsh-queue-totals{margin-top:8px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;font-family:var(--dsw-font-mono)}
.dsh-queue-limits{margin-top:2px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
.dsh-queue-gpuRow{display:flex;align-items:flex-end;gap:8px}
.dsh-queue-gpuRow .dsh-queue-field:first-child{flex:2}
.dsh-queue-gpuRow .dsh-queue-field:last-child{flex:1}
.dsh-queue-select{box-sizing:border-box;width:100%;height:30px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px}
.dsh-queue-select:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:0}
.dsh-queue-select:disabled{color:var(--dsw-alias-label-tertiary);cursor:not-allowed}
.dsh-queue-segment{display:inline-flex;box-sizing:border-box;padding:2px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-fill-l1);gap:2px}
.dsh-queue-segmentButton{height:26px;padding:0 12px;border:0;border-radius:var(--dsw-radius-sm);background:0 0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.dsh-queue-segmentButton:hover{color:var(--dsw-alias-label-primary)}
.dsh-queue-segmentButton[aria-checked=true]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 .5px var(--dsw-alias-border-l1)}
.dsh-queue-segmentButton:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:0}
.dsh-queue-arrayExtra{margin-top:8px}
.dsh-queue-offNote{margin-top:10px;padding:9px 10px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-fill-l1);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
.dsh-queue-errorBanner{margin:2px 0 10px;padding:7px 10px;border-radius:var(--dsw-radius-md);background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px;overflow-wrap:anywhere}
.dsh-queue-foot{flex:none;display:flex;align-items:center;gap:12px;padding:10px 16px 12px;border-top:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dsh-queue-footInfo{flex:1;min-width:0;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px;overflow-wrap:anywhere}
.dsh-queue-footInfo[data-error=true]{color:var(--dsw-alias-state-error-primary)}
.dsh-queue-actions{flex:none;display:flex;align-items:center;gap:8px}
.dsh-queue-button{box-sizing:border-box;height:30px;padding:0 14px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:28px;cursor:pointer;white-space:nowrap}
.dsh-queue-button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-queue-button:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.dsh-queue-button:disabled{opacity:.5;cursor:not-allowed}
.dsh-queue-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
.dsh-queue-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill))}
.dsh-queue-tip{position:fixed;z-index:1300;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font-size:11px;line-height:16px}
.dsh-queue-tipHead{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:.5px solid var(--dsw-alias-border-l1);font-size:12px;font-weight:600;line-height:18px}
.dsh-queue-tipBody{display:flex;flex-direction:column;gap:4px;padding:8px 10px;overflow-y:auto;min-height:0}
.dsh-queue-tipLine{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dsh-queue-tipNodes{margin:2px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px}
.dsh-queue-tipNode{display:flex;align-items:center;gap:6px;font-family:var(--dsw-font-mono);font-size:10px;line-height:15px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-queue-tipNodeName{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis}
.dsh-queue-tipState{flex:none;padding:0 4px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-fill-l1);color:var(--dsw-alias-label-tertiary);font-size:9px;line-height:14px}
.dsh-queue-tipState[data-state=idle]{color:var(--dsw-alias-state-success-primary)}
.dsh-queue-tipState[data-state=down]{color:var(--dsw-alias-state-error-primary)}
.dsh-queue-tipNodeMeta{flex:none;color:var(--dsw-alias-label-tertiary);font-size:9px}
/* Composer dock row — keep it identical to the other local dock plugins so
   the row survives whichever subset stays enabled. The dock outlets use
   display:contents, so these bars lay out as flex children of the composer
   stack although the DOM nests them under the dock anchor. */
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)){--dsh-dock-edge-inset:calc(max(var(--dsh-composer-side-clearance,16px),(100% - var(--dsh-composer-card-max-width)) / 2) + 2 * var(--dsh-composer-dock-inset,8px));flex-flow:row wrap;align-items:center}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)) > *{flex:0 0 100%;height:auto}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)) > [data-slot="conversation.composer.bar"] > *{flex:0 0 100%}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)) [data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar){box-sizing:border-box;width:auto;max-width:none;min-width:0;flex:0 0 auto;margin:0;padding:0}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)) [data-slot="conversation.input.dock"] .dsh-ssh-target-bar{margin-left:var(--dsh-dock-edge-inset)}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)) [data-slot="conversation.input.dock"] .dsh-python-env-bar{margin-left:0}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)):not(:has([data-slot="conversation.input.dock"] .dsh-ssh-target-bar)) [data-slot="conversation.input.dock"] .dsh-python-env-bar{margin-left:var(--dsh-dock-edge-inset)}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)) [data-slot="conversation.input.dock"] .dsh-cpu-bar{margin-left:auto}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)):not(:has([data-slot="conversation.input.dock"] .dsh-gpu-bar)) [data-slot="conversation.input.dock"] .dsh-cpu-bar{margin-right:var(--dsh-dock-edge-inset)}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)) [data-slot="conversation.input.dock"] .dsh-gpu-bar{margin-right:var(--dsh-dock-edge-inset)}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] :is(.dsh-ssh-target-bar,.dsh-python-env-bar,.dsh-cpu-bar,.dsh-gpu-bar,.dsh-queue-bar)):not(:has([data-slot="conversation.input.dock"] .dsh-cpu-bar)) [data-slot="conversation.input.dock"] .dsh-gpu-bar{margin-left:auto}
/* Queue owns the trailing edge. Use a higher specificity than the layout
   rules duplicated into the other dock plugins: a hot reload can append one
   of those stylesheets after this one, and an equal-specificity edge margin
   would otherwise survive beside the queue chip as a large empty gap. */
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] .dsh-queue-bar):has([data-slot="conversation.input.dock"] :is(.dsh-cpu-bar,.dsh-gpu-bar)) [data-slot="conversation.input.dock"] :is(.dsh-cpu-bar,.dsh-gpu-bar){margin-right:0}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] .dsh-queue-bar) [data-slot="conversation.input.dock"] .dsh-queue-bar{margin-right:var(--dsh-dock-edge-inset)}
div[class*="composerStack"]:has([data-slot="conversation.input.dock"] .dsh-queue-bar):not(:has([data-slot="conversation.input.dock"] .dsh-cpu-bar)):not(:has([data-slot="conversation.input.dock"] .dsh-gpu-bar)) [data-slot="conversation.input.dock"] .dsh-queue-bar{margin-left:auto}
div[class*="composerStack"] [data-slot="conversation.input.dock"] .dsh-queue-bar{justify-content:flex-end}
`

    function QueueIcon({ size = 14 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('rect', { x: 1.6, y: 2.2, width: 9.6, height: 3, rx: 1, fill: 'currentColor' }),
        h('rect', { x: 1.6, y: 6.5, width: 9.6, height: 3, rx: 1, fill: 'currentColor' }),
        h('rect', { x: 1.6, y: 10.8, width: 6.2, height: 3, rx: 1, fill: 'currentColor' }),
        h('path', { d: 'M10.6 9.6 14.4 12l-3.8 2.4V9.6Z', fill: 'currentColor' }))
    }

    function ChevronIcon({ size = 12 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('path', { d: 'm4.2 6 3.8 4 3.8-4 .9.8-4.7 5-4.7-5 .9-.8Z', fill: 'currentColor' }))
    }

    function RefreshIcon({ size = 13 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('path', {
          d: 'M8 2.3a5.7 5.7 0 1 1-5.4 7.5h1.3A4.4 4.4 0 1 0 8 3.6H6.9l1.5 1.5-.8.8L4.7 3l2.9-2.9.8.8-1.5 1.4H8Z',
          fill: 'currentColor',
        }))
    }

    function CloseIcon({ size = 14 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('path', { d: 'm4.1 3.2 3.9 3.9 3.9-3.9.9.9-3.9 3.9 3.9 3.9-.9.9-3.9-3.9-3.9 3.9-.9-.9 3.9-3.9-3.9-3.9.9-.9Z', fill: 'currentColor' }))
    }

    function CheckIcon({ size = 12 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('path', { d: 'm13.1 4.3-6.4 6.9L3.2 8l1-1 2.5 2.3 5.4-5.9 1 .9Z', fill: 'currentColor' }))
    }

    function InfoIcon({ size = 12 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('path', {
          d: 'M8 1.7a6.3 6.3 0 1 1 0 12.6A6.3 6.3 0 0 1 8 1.7Zm0 1.1a5.2 5.2 0 1 0 0 10.4A5.2 5.2 0 0 0 8 2.8Zm0 1.8a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Zm-.6 3.1h1.2v5h-1.2v-5Z',
          fill: 'currentColor',
        }))
    }

    function remoteErrorText(error, fallback) {
      if (error instanceof Error && error.message) return error.message
      if (error && typeof error === 'object' && typeof error.message === 'string') return error.message
      return fallback
    }

    function toInt(value) {
      const number = typeof value === 'string' && value.trim().length > 0 ? Number(value) : value
      if (typeof number !== 'number' || !Number.isFinite(number)) return 0
      return Math.max(0, Math.floor(number))
    }

    function formatMemory(mb) {
      const value = toInt(mb)
      if (value > 0 && value % 1024 === 0) return `${value / 1024} GB`
      return `${value} MB`
    }

    function formatWalltime(seconds) {
      const total = Math.max(0, toInt(seconds))
      const days = Math.floor(total / 86400)
      const hours = Math.floor((total % 86400) / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const secs = total % 60
      const pad = (value) => String(value).padStart(2, '0')
      return `${pad(days)}-${pad(hours)}-${pad(minutes)}-${pad(secs)}`
    }

    function parseWalltime(text) {
      const raw = typeof text === 'string' ? text.trim() : ''
      if (!raw) return { ok: false }
      const parts = raw.split(/[-:]/)
      if (parts.length < 2 || parts.length > 4) return { ok: false }
      if (parts.some((part) => !/^\d{1,4}$/.test(part))) return { ok: false }
      let days = 0
      let hours = 0
      let minutes = 0
      let seconds = 0
      if (parts.length === 4) {
        days = Number(parts[0])
        hours = Number(parts[1])
        minutes = Number(parts[2])
        seconds = Number(parts[3])
        if (hours > 23 || minutes > 59 || seconds > 59) return { ok: false }
      } else if (parts.length === 3) {
        hours = Number(parts[0])
        minutes = Number(parts[1])
        seconds = Number(parts[2])
        if (minutes > 59 || seconds > 59) return { ok: false }
      } else {
        hours = Number(parts[0])
        minutes = Number(parts[1])
        if (minutes > 59) return { ok: false }
      }
      const total = ((days * 24 + hours) * 60 + minutes) * 60 + seconds
      if (total < 1) return { ok: false }
      if (days > 366) return { ok: false }
      return { ok: true, seconds: total }
    }

    function durationText(seconds, t) {
      const total = Math.max(0, toInt(seconds))
      const days = Math.floor(total / 86400)
      const hours = Math.floor((total % 86400) / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const parts = []
      if (days > 0) parts.push(t('q.durDay', { n: days }))
      if (hours > 0) parts.push(t('q.durHour', { n: hours }))
      if (minutes > 0 || parts.length === 0) parts.push(t('q.durMin', { n: minutes }))
      return parts.join(' ')
    }

    function formatWalltimeLimit(seconds) {
      return formatWalltime(seconds)
    }

    function arrayLimitFor(scheduler) {
      return ARRAY_LIMIT[scheduler] || 0
    }

    function foldLimits(selected, scheduler) {
      const fields = [
        'maxWalltimeSeconds', 'maxNodes', 'maxCpus', 'maxMemMb', 'maxCpusPerNode',
        'maxMemMbPerNode', 'maxGpusPerNode', 'maxArraySize',
      ]
      const result = {}
      for (const field of fields) {
        result[field] = 0
        result[`${field}Source`] = ''
      }
      for (const queue of selected) {
        for (const field of fields) {
          const value = toInt(queue[field])
          if (value <= 0) continue
          if (result[field] === 0 || value < result[field]) {
            result[field] = value
            result[`${field}Source`] = queue.name
          }
        }
      }
      if (result.maxArraySize === 0) result.maxArraySize = arrayLimitFor(scheduler)
      return result
    }

    function limitsText(view, limits, t) {
      const parts = []
      if (limits.maxWalltimeSeconds > 0) parts.push(t('q.limitWalltime', { value: formatWalltimeLimit(limits.maxWalltimeSeconds) }))
      if (limits.maxNodes > 0) parts.push(t('q.limitNodes', { n: limits.maxNodes }))
      if (limits.maxCpusPerNode > 0) parts.push(t('q.limitCpus', { n: limits.maxCpusPerNode }))
      if (limits.maxMemMbPerNode > 0) parts.push(t('q.limitRam', { value: formatMemory(limits.maxMemMbPerNode) }))
      if (limits.maxGpusPerNode > 0) parts.push(t('q.limitGpus', { n: limits.maxGpusPerNode }))
      if (limits.maxCpus > 0) parts.push(t('q.limitCpusJob', { n: limits.maxCpus }))
      if (limits.maxMemMb > 0) parts.push(t('q.limitRamJob', { value: formatMemory(limits.maxMemMb) }))
      if (limits.maxArraySize > 0) parts.push(t('q.limitArray', { n: Math.min(ARRAY_SIZE_CAP, limits.maxArraySize) }))
      return parts.join(' · ')
    }

    function initialDraft(view) {
      if (view?.applied === true && view.plan) {
        const draft = draftFromPlan(view.plan)
        const gpus = Array.isArray(view.gpus) ? view.gpus : []
        if (!gpus.some((gpu) => gpu.type === draft.gpuType)) {
          draft.gpuType = ''
          draft.gpusPerNode = '0'
        }
        const names = new Set((Array.isArray(view.queues) ? view.queues : []).map((queue) => queue.name))
        draft.queues = draft.queues.filter((name) => names.has(name))
        return draft
      }
      const queues = Array.isArray(view?.queues) ? view.queues : []
      const first = queues.find((queue) => queue.state !== 'down')
      const selectedNames = first === undefined ? [] : [first.name]
      const selected = queues.filter((queue) => selectedNames.includes(queue.name))
      const limits = foldLimits(selected, view?.scheduler)
      const cluster = view?.cluster ?? {}
      const cpuCap = limits.maxCpusPerNode > 0
        ? limits.maxCpusPerNode
        : (toInt(cluster.maxCpusPerNode) > 0 ? toInt(cluster.maxCpusPerNode) : 8)
      const memCapMb = limits.maxMemMbPerNode > 0
        ? limits.maxMemMbPerNode
        : (toInt(cluster.maxMemMbPerNode) > 0 ? toInt(cluster.maxMemMbPerNode) : 16384)
      const wallCap = limits.maxWalltimeSeconds > 0 ? limits.maxWalltimeSeconds : WALLTIME_DEFAULT
      return {
        enabled: true,
        queues: selectedNames,
        nodes: '1',
        cpusPerNode: String(Math.max(1, Math.min(8, cpuCap))),
        ramGb: String(Math.max(1, Math.min(16, Math.floor(memCapMb / 1024)))),
        gpuType: '',
        gpusPerNode: '0',
        walltime: formatWalltime(Math.max(60, Math.min(WALLTIME_DEFAULT, wallCap))),
        arrayMode: 'none',
        arraySize: '8',
        arrayGapMin: '5',
      }
    }

    function draftFromPlan(plan) {
      const ramMb = toInt(plan.ramMb)
      return {
        enabled: plan.enabled === true,
        queues: Array.isArray(plan.queues) ? [...plan.queues] : [],
        nodes: String(toInt(plan.nodes) || 1),
        cpusPerNode: String(toInt(plan.cpusPerNode) || 1),
        ramGb: String(ramMb > 0 ? Number((ramMb / 1024).toFixed(2)) : 16),
        gpuType: typeof plan.gpuType === 'string' ? plan.gpuType : '',
        gpusPerNode: String(toInt(plan.gpusPerNode)),
        walltime: formatWalltime(toInt(plan.walltimeSeconds) || WALLTIME_DEFAULT),
        arrayMode: ['none', 'parallel', 'serial'].includes(plan.arrayMode) ? plan.arrayMode : 'none',
        arraySize: String(toInt(plan.arraySize) || 8),
        arrayGapMin: String(Math.max(1, Math.round((toInt(plan.arrayGapSeconds) || 300) / 60))),
      }
    }

    function draftToPlan(draft, view) {
      const wall = parseWalltime(draft.walltime)
      const ramGb = Number(draft.ramGb)
      const gapMinutes = Number(draft.arrayGapMin)
      return {
        enabled: draft.enabled === true,
        scheduler: view?.scheduler ?? 'none',
        queues: draft.queues,
        nodes: toInt(draft.nodes),
        cpusPerNode: toInt(draft.cpusPerNode),
        ramMb: Number.isFinite(ramGb) ? Math.max(0, Math.round(ramGb * 1024)) : 0,
        gpuType: draft.gpuType,
        gpusPerNode: toInt(draft.gpusPerNode),
        walltimeSeconds: wall.ok ? wall.seconds : 0,
        arrayMode: draft.arrayMode,
        arraySize: draft.arrayMode === 'none' ? 1 : toInt(draft.arraySize),
        arrayGapSeconds: Number.isFinite(gapMinutes) ? Math.max(0, Math.round(gapMinutes * 60)) : 0,
        targetKey: view?.targetKey ?? '',
      }
    }

    function validateDraft(draft, view, limits) {
      const errors = []
      // A disabled plan injects no queue parameters, so its resource fields are
      // only remembered for the next time the switch is turned on.
      if (draft.enabled !== true) return errors
      const queues = Array.isArray(view?.queues) ? view.queues : []
      const selected = queues.filter((queue) => draft.queues.includes(queue.name))
      if (selected.length === 0) errors.push({ field: 'queues', key: 'q.errQueues' })
      const known = new Set(queues.map((queue) => queue.name))
      for (const name of draft.queues) {
        if (!known.has(name)) errors.push({ field: 'queues', key: 'q.errQueueMissing', vars: { queue: name } })
      }
      for (const queue of selected) {
        if (queue.state === 'down') {
          errors.push({ field: 'queues', key: 'q.errQueueDown', vars: { queue: queue.name } })
        }
      }
      const cluster = view?.cluster ?? {}
      const nodes = toInt(draft.nodes)
      const cpus = toInt(draft.cpusPerNode)
      const ramGb = Number(draft.ramGb)
      const ramMb = Number.isFinite(ramGb) ? Math.round(ramGb * 1024) : 0
      const gpus = toInt(draft.gpusPerNode)

      if (nodes < 1) errors.push({ field: 'nodes', key: 'q.errNodesMin' })
      else {
        if (limits.maxNodes > 0 && nodes > limits.maxNodes) {
          errors.push({ field: 'nodes', key: 'q.errNodesLimit', vars: { queue: limits.maxNodesSource, limit: limits.maxNodes, value: nodes } })
        }
        if (toInt(cluster.nodes) > 0 && nodes > toInt(cluster.nodes)) {
          errors.push({ field: 'nodes', key: 'q.errNodesCluster', vars: { limit: toInt(cluster.nodes), value: nodes } })
        }
      }

      if (cpus < 1) errors.push({ field: 'cpusPerNode', key: 'q.errCpusMin' })
      else {
        if (limits.maxCpusPerNode > 0 && cpus > limits.maxCpusPerNode) {
          errors.push({ field: 'cpusPerNode', key: 'q.errCpusNodeLimit', vars: { queue: limits.maxCpusPerNodeSource, limit: limits.maxCpusPerNode, value: cpus } })
        }
        if (toInt(cluster.maxCpusPerNode) > 0 && cpus > toInt(cluster.maxCpusPerNode)) {
          errors.push({ field: 'cpusPerNode', key: 'q.errCpusNodeCluster', vars: { limit: toInt(cluster.maxCpusPerNode), value: cpus } })
        }
        const total = nodes * cpus
        if (limits.maxCpus > 0 && total > limits.maxCpus) {
          errors.push({ field: 'cpusPerNode', key: 'q.errCpusTotalLimit', vars: { queue: limits.maxCpusSource, limit: limits.maxCpus, value: total } })
        }
        if (toInt(cluster.cpus) > 0 && total > toInt(cluster.cpus)) {
          errors.push({ field: 'cpusPerNode', key: 'q.errCpusTotalCluster', vars: { limit: toInt(cluster.cpus), value: total } })
        }
      }

      if (ramMb < 1) errors.push({ field: 'ramMb', key: 'q.errRamMin' })
      else {
        if (limits.maxMemMbPerNode > 0 && ramMb > limits.maxMemMbPerNode) {
          errors.push({ field: 'ramMb', key: 'q.errRamNodeLimit', vars: { queue: limits.maxMemMbPerNodeSource, limit: formatMemory(limits.maxMemMbPerNode), value: formatMemory(ramMb) } })
        }
        if (toInt(cluster.maxMemMbPerNode) > 0 && ramMb > toInt(cluster.maxMemMbPerNode)) {
          errors.push({ field: 'ramMb', key: 'q.errRamNodeCluster', vars: { limit: formatMemory(toInt(cluster.maxMemMbPerNode)), value: formatMemory(ramMb) } })
        }
        const total = nodes * ramMb
        if (limits.maxMemMb > 0 && total > limits.maxMemMb) {
          errors.push({ field: 'ramMb', key: 'q.errRamTotalLimit', vars: { queue: limits.maxMemMbSource, limit: formatMemory(limits.maxMemMb), value: formatMemory(total) } })
        }
        if (toInt(cluster.memMb) > 0 && total > toInt(cluster.memMb)) {
          errors.push({ field: 'ramMb', key: 'q.errRamTotalCluster', vars: { limit: formatMemory(toInt(cluster.memMb)), value: formatMemory(total) } })
        }
      }

      if (gpus > 0) {
        const gpu = (Array.isArray(view?.gpus) ? view.gpus : []).find((entry) => entry.type === draft.gpuType)
        if (!draft.gpuType || gpu === undefined) {
          errors.push({ field: 'gpuType', key: 'q.errGpuType' })
        } else {
          const perNodeCap = limits.maxGpusPerNode > 0 ? limits.maxGpusPerNode : toInt(gpu.maxPerNode)
          if (perNodeCap > 0 && gpus > perNodeCap) {
            errors.push({
              field: 'gpusPerNode',
              key: limits.maxGpusPerNode > 0 ? 'q.errGpuNodeLimit' : 'q.errGpuNodeCluster',
              vars: { queue: limits.maxGpusPerNodeSource, limit: perNodeCap, type: gpu.type, value: gpus },
            })
          }
          if (toInt(gpu.count) > 0 && nodes * gpus > toInt(gpu.count)) {
            errors.push({ field: 'gpusPerNode', key: 'q.errGpuTotal', vars: { limit: toInt(gpu.count), type: gpu.type, value: nodes * gpus } })
          }
        }
      }

      const wall = parseWalltime(draft.walltime)
      if (!wall.ok) errors.push({ field: 'walltime', key: 'q.errWallFormat' })
      else if (limits.maxWalltimeSeconds > 0 && wall.seconds > limits.maxWalltimeSeconds) {
        errors.push({ field: 'walltime', key: 'q.errWallLimit', vars: { queue: limits.maxWalltimeSource, limit: formatWalltimeLimit(limits.maxWalltimeSeconds), value: formatWalltime(wall.seconds) } })
      }

      if (draft.arrayMode !== 'none') {
        const size = toInt(draft.arraySize)
        const cap = Math.min(10000, limits.maxArraySize > 0 ? limits.maxArraySize : 10000)
        if (size < 1) errors.push({ field: 'arraySize', key: 'q.errArrayMin' })
        else if (size > cap) errors.push({ field: 'arraySize', key: 'q.errArrayMax', vars: { limit: cap, value: size } })
        if (draft.arrayMode === 'serial') {
          const gap = toInt(draft.arrayGapMin)
          if (gap < 1 || gap > 1440) errors.push({ field: 'arrayGap', key: 'q.errGap' })
        }
      }
      return errors
    }

    function encodePayload(plan) {
      const json = JSON.stringify(plan)
      const bytes = new TextEncoder().encode(json)
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
    }

    function Section({ index, title, hint, children }) {
      return h('section', { className: 'dsh-queue-section' }, [
        h('div', { key: 'head', className: 'dsh-queue-sectionHead' }, [
          h('span', { key: 'step', className: 'dsh-queue-step' }, String(index)),
          h('span', { key: 'title', className: 'dsh-queue-sectionTitle' }, title),
        ]),
        hint === undefined ? null : h('p', { key: 'hint', className: 'dsh-queue-hint' }, hint),
        h('div', { key: 'body', className: 'dsh-queue-sectionBody' }, children),
      ])
    }

    function NumberField({ label, value, unit, onChange, error, t, min = 1, step = 1, disabled = false }) {
      return h('label', { className: 'dsh-queue-field' }, [
        h('span', { key: 'label', className: 'dsh-queue-fieldLabel' }, label),
        h('span', { key: 'wrap', className: 'dsh-queue-inputWrap', 'data-error': error !== undefined }, [
          h('input', {
            key: 'input',
            className: 'dsh-queue-input dsh-queue-mono',
            type: 'number',
            inputMode: 'numeric',
            min,
            step,
            value,
            disabled,
            'aria-invalid': error !== undefined,
            onChange: (event) => onChange(event.target.value),
          }),
          unit === undefined ? null : h('span', { key: 'unit', className: 'dsh-queue-unit' }, unit),
        ]),
        error === undefined ? null : h('span', { key: 'error', className: 'dsh-queue-error' }, t(error.key, error.vars)),
      ])
    }

    function QueueBar({ sessionId, useProjection, t, commands }) {
      const projection = useProjection(PROJECTION_KEY)
      const [open, setOpen] = React.useState(false)
      const [draft, setDraft] = React.useState(null)
      const [pending, setPending] = React.useState(false)
      const [refreshing, setRefreshing] = React.useState(false)
      const [commandError, setCommandError] = React.useState(undefined)
      const [tip, setTip] = React.useState(undefined)
      const panelRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      const autoFor = React.useRef(undefined)
      const lastTarget = React.useRef(undefined)
      const hideTipTimer = React.useRef(undefined)
      const titleId = React.useId()

      const target = typeof projection?.target === 'string' && projection.target.length > 0
        ? projection.target
        : '…'
      const targetKind = projection?.targetKind ?? 'unknown'
      const detected = projection?.detected === true
      const loading = projection === undefined || projection.loading === true
      const queues = Array.isArray(projection?.queues) ? projection.queues : []
      const pool = Array.isArray(projection?.pool) ? projection.pool : []
      const gpus = Array.isArray(projection?.gpus) ? projection.gpus : []
      const cluster = projection?.cluster ?? { nodes: 0, cpus: 0, memMb: 0, maxCpusPerNode: 0, maxMemMbPerNode: 0 }
      const plan = projection?.plan ?? null
      const applied = projection?.applied === true
      const label = projection?.label ?? t('q.label')
      const error = typeof projection?.error === 'string' ? projection.error : ''

      const execute = React.useCallback(async (line) => {
        if (!commands) throw new Error('commands are unavailable')
        const result = await commands.execute(sessionId, line, [])
        if (!result.ok) throw new Error(remoteErrorText(result.error, 'unknown error'))
        const execution = result.value
        if (execution === undefined) throw new Error(`${line} is no longer available`)
        if (execution.result.kind === 'error') throw new Error(execution.result.text ?? 'unknown error')
        return execution
      }, [commands, sessionId])

      const refresh = React.useCallback(async (force) => {
        if (!commands || refreshing) return false
        setRefreshing(true)
        setCommandError(undefined)
        try {
          await execute(force ? `${COMMAND} refresh` : `${COMMAND} show`)
          return true
        } catch (caught) {
          setCommandError(remoteErrorText(caught, 'unknown error'))
          return false
        } finally {
          setRefreshing(false)
        }
      }, [commands, execute, refreshing])

      // Probe the current target once when the chip knows the catalog is
      // missing (a fresh page load, or a target switch). The host refreshes the
      // projection when the command settles, so the chip fills in by itself.
      React.useEffect(() => {
        if (!projection) return
        if (projection.loading !== true) return
        if (projection.targetKind === 'unknown') return
        const key = projection.target
        if (autoFor.current === key) return
        autoFor.current = key
        void refresh(false).then((ok) => {
          if (!ok) autoFor.current = undefined
        })
      }, [projection?.loading, projection?.target, projection?.targetKind])

      // Close the panel when the execution target changes underneath it: a
      // queued plan for the old target must never be applied to the new one.
      React.useEffect(() => {
        const key = projection?.targetKey
        if (lastTarget.current !== undefined && key !== undefined && lastTarget.current !== key) {
          setOpen(false)
          setDraft(null)
          setTip(undefined)
        }
        lastTarget.current = key
      }, [projection?.targetKey])

      // Initialise the draft once per opening, after the catalog is available.
      React.useEffect(() => {
        if (!open || draft !== null) return
        if (!projection || projection.loading) return
        if (projection.targetKind === 'unknown') return
        if (projection.detected !== true) return
        setDraft(initialDraft(projection))
      }, [open, draft, projection])

      // A probe that now reports no scheduler (or an error) makes the current
      // draft meaningless: return to the status/retry screen instead of showing
      // a form for a target that has no queues.
      React.useEffect(() => {
        if (!open || draft === null || refreshing) return
        if (!projection || projection.loading) return
        if (projection.detected === true) return
        setDraft(null)
      }, [open, draft === null, refreshing, projection?.detected, projection?.loading])

      const wasOpen = React.useRef(false)
      React.useEffect(() => {
        if (wasOpen.current && !open) triggerRef.current?.focus()
        wasOpen.current = open
      }, [open])

      React.useEffect(() => {
        if (!open || draft === null) return
        const names = new Set((Array.isArray(projection?.queues) ? projection.queues : []).map((queue) => queue.name))
        setDraft((current) => {
          if (current === null) return current
          const kept = current.queues.filter((name) => names.has(name))
          return kept.length === current.queues.length ? current : { ...current, queues: kept }
        })
      }, [open, draft === null, projection?.queues])

      React.useEffect(() => {
        if (!open) return undefined
        const timer = setTimeout(() => panelRef.current?.focus(), 0)
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          setOpen(false)
          setTip(undefined)
          triggerRef.current?.focus()
        }
        const onPointerDown = (event) => {
          const node = event.target
          if (panelRef.current?.contains(node)) return
          if (triggerRef.current?.contains(node)) return
          if (node?.closest?.('.dsh-queue-tip')) return
          setOpen(false)
          setTip(undefined)
        }
        document.addEventListener('keydown', onKeyDown)
        document.addEventListener('pointerdown', onPointerDown, true)
        return () => {
          clearTimeout(timer)
          document.removeEventListener('keydown', onKeyDown)
          document.removeEventListener('pointerdown', onPointerDown, true)
        }
      }, [open])

      React.useEffect(() => {
        if (tip === undefined) return undefined
        const close = () => setTip(undefined)
        window.addEventListener('scroll', close, true)
        window.addEventListener('resize', close)
        return () => {
          window.removeEventListener('scroll', close, true)
          window.removeEventListener('resize', close)
        }
      }, [tip])

      React.useEffect(() => () => {
        if (hideTipTimer.current !== undefined) clearTimeout(hideTipTimer.current)
      }, [])

      const selectedQueues = queues.filter((queue) => Array.isArray(draft?.queues) && draft.queues.includes(queue.name))
      const limits = foldLimits(selectedQueues, projection?.scheduler)
      const errors = draft === null ? [] : validateDraft(draft, projection, limits)
      const errorOf = (field) => errors.find((entry) => entry.field === field)
      const footerError = commandError !== undefined
        ? { key: 'q.commandError', vars: { error: commandError } }
        : (errors.length > 0 ? errors[0] : undefined)
      const canApply = draft !== null && errors.length === 0 && !pending && !loading && !refreshing
      const wallParsed = draft === null ? { ok: false } : parseWalltime(draft.walltime)
      const ramMb = draft === null ? 0 : Math.round(Number(draft.ramGb) * 1024)
      const gpuTypeRecord = gpus.find((gpu) => gpu.type === draft?.gpuType)
      const limitsLine = limitsText(projection, limits, t)

      const recoverable = !detected && error.length > 0 && targetKind !== 'unknown'
      let valueText = '…'
      if (!detected) {
        valueText = loading ? t('q.detecting') : (recoverable ? t('q.probeFailed') : t('q.noneValue'))
      } else if (applied && plan !== null) {
        valueText = plan.enabled
          ? t('q.chipPlan', { queues: plan.queues.join(','), nodes: plan.nodes, cpus: plan.cpusPerNode })
          : t('q.chipOff')
      } else {
        valueText = t('q.chipCatalog', { label: label || t('q.label'), n: queues.length })
      }

      const chipTitle = !detected
        ? (loading ? t('q.loading') : (error.length > 0 ? t('q.hintError', { target, error }) : t('q.hintOff', { target })))
        : t('q.hint', { target })

      const trigger = detected || recoverable
        ? h('button', {
            ref: triggerRef,
            type: 'button',
            className: `dsh-queue-trigger${detected ? '' : ' dsh-queue-triggerError'}`,
            'aria-haspopup': 'dialog',
            'aria-expanded': open,
            'aria-label': t('q.aria', { label: valueText }),
            title: chipTitle,
            onClick: () => {
              if (open) {
                setOpen(false)
                setTip(undefined)
                return
              }
              setDraft(null)
              setCommandError(undefined)
              setOpen(true)
              void refresh(true)
            },
          }, [
            h(QueueIcon, { key: 'icon' }),
            h('span', { key: 'label', className: 'dsh-queue-label' }, t('q.label')),
            h('span', { key: 'value', className: 'dsh-queue-value' }, valueText),
            h('span', { key: 'chevron', className: 'dsh-queue-chevron' }, h(ChevronIcon)),
          ])
        : h('span', { className: 'dsh-queue-disabledWrap', title: chipTitle }, h('button', {
            type: 'button',
            className: 'dsh-queue-trigger dsh-queue-triggerOff',
            disabled: true,
            'aria-disabled': 'true',
            'aria-label': chipTitle,
            title: undefined,
          }, [
            h(QueueIcon, { key: 'icon' }),
            h('span', { key: 'label', className: 'dsh-queue-label' }, t('q.label')),
            h('span', { key: 'value', className: 'dsh-queue-value' }, valueText),
          ]))

      const showTip = (queue, event) => {
        if (hideTipTimer.current !== undefined) clearTimeout(hideTipTimer.current)
        const rect = event.currentTarget.getBoundingClientRect()
        const width = Math.min(300, Math.max(200, window.innerWidth - 16))
        const left = Math.min(Math.max(8, rect.right + 8), Math.max(8, window.innerWidth - width - 8))
        const top = Math.min(Math.max(8, rect.top - 6), Math.max(8, window.innerHeight - 330))
        setTip({ queue, left, top, width })
      }

      const scheduleHideTip = () => {
        if (hideTipTimer.current !== undefined) clearTimeout(hideTipTimer.current)
        hideTipTimer.current = setTimeout(() => setTip(undefined), 140)
      }

      const onTipEnter = () => {
        if (hideTipTimer.current !== undefined) clearTimeout(hideTipTimer.current)
      }

      const sections = []
      if (draft !== null) {
        sections.push(h(Section, {
          key: 'switch',
          index: 1,
          title: t('q.step1'),
          hint: t('q.step1Hint'),
        }, h('div', { className: 'dsh-queue-switchRow' }, [
          h('button', {
            key: 'switch',
            type: 'button',
            role: 'switch',
            className: 'dsh-queue-switch',
            'aria-checked': draft.enabled,
            onClick: () => setDraft((current) => ({ ...current, enabled: !current.enabled })),
          }, [
            h('span', { key: 'track', className: 'dsh-queue-switchTrack', 'data-on': draft.enabled }, h('span', { className: 'dsh-queue-switchKnob' })),
            h('span', { key: 'label' }, draft.enabled ? t('q.on') : t('q.off')),
          ]),
        ])))

        if (draft.enabled) {
          const queueNodes = []
          for (const queue of queues) {
            const checked = draft.queues.includes(queue.name)
            const down = queue.state === 'down'
            const wall = queue.maxWalltimeSeconds > 0 ? formatWalltimeLimit(queue.maxWalltimeSeconds) : ''
            queueNodes.push(h('div', {
              key: `queue-${queue.name}`,
              className: 'dsh-queue-queueItem',
              'data-down': down,
            }, [
              h('label', { key: 'label', className: 'dsh-queue-checkLabel', 'data-disabled': down && !checked }, [
                h('input', {
                  key: 'input',
                  type: 'checkbox',
                  className: 'dsh-queue-checkInput',
                  checked,
                  disabled: down && !checked,
                  onChange: () => setDraft((current) => ({
                    ...current,
                    queues: checked
                      ? current.queues.filter((name) => name !== queue.name)
                      : [...current.queues, queue.name],
                  })),
                }),
                h('span', { key: 'box', className: 'dsh-queue-checkBox', 'aria-hidden': true }, checked ? h(CheckIcon) : null),
                h('span', { key: 'name', className: 'dsh-queue-queueName' }, queue.name),
                h('span', { key: 'meta', className: 'dsh-queue-queueMeta' }, [
                  t('q.queueNodes', { idle: queue.nodesIdle, total: queue.nodesTotal }),
                  wall.length > 0 ? ` · ${t('q.queueWall', { wall })}` : '',
                ].join('')),
              ]),
              down ? h('span', { key: 'down', className: 'dsh-queue-badge' }, t('q.queueDown')) : null,
              h('button', {
                key: 'info',
                type: 'button',
                className: 'dsh-queue-info',
                'aria-label': t('q.tipAria', { name: queue.name }),
                'aria-expanded': tip?.queue?.name === queue.name,
                onMouseEnter: (event) => showTip(queue, event),
                onMouseLeave: scheduleHideTip,
                onFocus: (event) => showTip(queue, event),
                onBlur: scheduleHideTip,
                onClick: (event) => {
                  if (tip?.queue?.name === queue.name) setTip(undefined)
                  else showTip(queue, event)
                },
              }, h(InfoIcon)),
            ]))
          }
          sections.push(h(Section, {
            key: 'queues',
            index: 2,
            title: t('q.step2'),
            hint: t('q.step2Hint'),
          }, [
            h('div', { key: 'list', className: 'dsh-queue-queueList' }, queueNodes),
            queues.length === 0 ? h('p', { key: 'empty', className: 'dsh-queue-empty' }, t('q.noQueues')) : null,
            errorOf('queues') === undefined ? null : h('span', { key: 'error', className: 'dsh-queue-error' }, t(errorOf('queues').key, errorOf('queues').vars)),
          ]))

          sections.push(h(Section, {
            key: 'resources',
            index: 3,
            title: t('q.step3'),
            hint: t('q.step3Hint'),
          }, [
            h('div', { key: 'grid', className: 'dsh-queue-grid' }, [
              h(NumberField, {
                key: 'nodes',
                label: t('q.nodes'),
                unit: t('q.unitNodes'),
                value: draft.nodes,
                error: errorOf('nodes'),
                t,
                onChange: (value) => setDraft((current) => ({ ...current, nodes: value })),
              }),
              h(NumberField, {
                key: 'cpus',
                label: t('q.cpus'),
                unit: t('q.unitCpus'),
                value: draft.cpusPerNode,
                error: errorOf('cpusPerNode'),
                t,
                onChange: (value) => setDraft((current) => ({ ...current, cpusPerNode: value })),
              }),
              h(NumberField, {
                key: 'ram',
                label: t('q.ram'),
                unit: t('q.unitGb'),
                value: draft.ramGb,
                error: errorOf('ramMb'),
                t,
                min: 0,
                step: 1,
                onChange: (value) => setDraft((current) => ({ ...current, ramGb: value })),
              }),
            ]),
            h('div', { key: 'totals', className: 'dsh-queue-totals' }, t('q.total', {
              nodes: toInt(draft.nodes),
              cpus: toInt(draft.nodes) * toInt(draft.cpusPerNode),
              ram: formatMemory(toInt(draft.nodes) * ramMb),
              gpus: toInt(draft.gpusPerNode) > 0 && draft.gpuType
                ? `${toInt(draft.nodes) * toInt(draft.gpusPerNode)} × ${draft.gpuType}`
                : t('q.noGpu'),
            })),
            h('div', { key: 'limits', className: 'dsh-queue-limits' }, limitsLine.length > 0
              ? t('q.limitsLine', { limits: limitsLine })
              : t('q.limitsUnknown')),
          ]))

          sections.push(h(Section, {
            key: 'gpu',
            index: 4,
            title: t('q.step4'),
          }, [
            h('div', { key: 'row', className: 'dsh-queue-gpuRow' }, [
              h('label', { key: 'type', className: 'dsh-queue-field' }, [
                h('span', { key: 'label', className: 'dsh-queue-fieldLabel' }, t('q.gpuType')),
                h('select', {
                  key: 'select',
                  className: 'dsh-queue-select',
                  value: draft.gpuType,
                  disabled: gpus.length === 0,
                  onChange: (event) => setDraft((current) => ({
                    ...current,
                    gpuType: event.target.value,
                    gpusPerNode: event.target.value === '' ? '0' : current.gpusPerNode,
                  })),
                }, [
                  h('option', { key: 'none', value: '' }, t('q.gpuNone')),
                  ...gpus.map((gpu) => h('option', { key: gpu.type, value: gpu.type }, `${gpu.type} · ${t('q.gpuAvail', { n: gpu.count })}`)),
                ]),
                errorOf('gpuType') === undefined ? null : h('span', { key: 'error', className: 'dsh-queue-error' }, t(errorOf('gpuType').key, errorOf('gpuType').vars)),
              ]),
              h(NumberField, {
                key: 'count',
                label: t('q.gpuCount'),
                unit: t('q.unitGpus'),
                value: draft.gpusPerNode,
                error: errorOf('gpusPerNode'),
                t,
                min: 0,
                disabled: draft.gpuType.length === 0,
                onChange: (value) => setDraft((current) => ({ ...current, gpusPerNode: value })),
              }),
            ]),
            gpus.length === 0 ? h('p', { key: 'none', className: 'dsh-queue-hint' }, t('q.gpuUnavailable')) : null,
            gpuTypeRecord !== undefined && toInt(draft.gpusPerNode) > 0
              ? h('p', { key: 'perNode', className: 'dsh-queue-hint' }, t('q.gpuNodeSummary', {
                  type: gpuTypeRecord.type,
                  perNode: gpuTypeRecord.maxPerNode,
                  total: gpuTypeRecord.count,
                }))
              : null,
          ]))

          sections.push(h(Section, {
            key: 'walltime',
            index: 5,
            title: t('q.step5'),
            hint: t('q.wallHint'),
          }, [
            h('label', { key: 'field', className: 'dsh-queue-field' }, [
              h('span', { key: 'label', className: 'dsh-queue-fieldLabel' }, t('q.walltime')),
              h('span', {
                key: 'wrap',
                className: 'dsh-queue-inputWrap',
                'data-error': errorOf('walltime') !== undefined,
              }, h('input', {
                className: 'dsh-queue-input dsh-queue-mono',
                type: 'text',
                inputMode: 'numeric',
                placeholder: t('q.wallPlaceholder'),
                value: draft.walltime,
                'aria-invalid': errorOf('walltime') !== undefined,
                onChange: (event) => setDraft((current) => ({ ...current, walltime: event.target.value })),
              })),
              errorOf('walltime') === undefined
                ? (wallParsed.ok ? h('span', { key: 'parsed', className: 'dsh-queue-hint' }, t('q.wallParsed', { text: durationText(wallParsed.seconds, t) })) : null)
                : h('span', { key: 'error', className: 'dsh-queue-error' }, t(errorOf('walltime').key, errorOf('walltime').vars)),
            ]),
          ]))

          const arrayExtra = []
          if (draft.arrayMode !== 'none') {
            arrayExtra.push(h('div', { key: 'extra', className: 'dsh-queue-grid dsh-queue-arrayExtra', 'data-cols': draft.arrayMode === 'serial' ? '2' : '1' }, [
              h(NumberField, {
                key: 'size',
                label: t('q.arraySize'),
                unit: t('q.unitTasks'),
                value: draft.arraySize,
                error: errorOf('arraySize'),
                t,
                onChange: (value) => setDraft((current) => ({ ...current, arraySize: value })),
              }),
              draft.arrayMode === 'serial' ? h(NumberField, {
                key: 'gap',
                label: t('q.arrayGap'),
                unit: t('q.unitMin'),
                value: draft.arrayGapMin,
                error: errorOf('arrayGap'),
                t,
                min: 1,
                onChange: (value) => setDraft((current) => ({ ...current, arrayGapMin: value })),
              }) : null,
            ]))
            if (draft.arrayMode === 'serial') {
              arrayExtra.push(h('p', { key: 'serialHint', className: 'dsh-queue-hint' }, t(
                ['slurm', 'sge', 'lsf'].includes(projection?.scheduler) ? 'q.arraySerialHint' : 'q.arraySerialHintManual',
              )))
            }
          }
          sections.push(h(Section, {
            key: 'array',
            index: 6,
            title: t('q.step6'),
          }, [
            h('div', { key: 'segment', className: 'dsh-queue-segment', role: 'radiogroup', 'aria-label': t('q.arrayMode') }, [
              ['none', 'q.arrayNone'],
              ['parallel', 'q.arrayParallel'],
              ['serial', 'q.arraySerial'],
            ].map(([mode, key]) => h('button', {
              key: mode,
              type: 'button',
              role: 'radio',
              'aria-checked': draft.arrayMode === mode,
              className: 'dsh-queue-segmentButton',
              onClick: () => setDraft((current) => ({ ...current, arrayMode: mode })),
            }, t(key)))),
            ...arrayExtra,
          ]))
        } else {
          sections.push(h('div', { key: 'off', className: 'dsh-queue-offNote' }, t('q.offNote')))
        }
      }

      const body = []
      if (draft === null) {
        if (loading || refreshing) {
          body.push(h('div', { key: 'loading', className: 'dsh-queue-state' }, t('q.loading')))
        } else if (!detected) {
          body.push(h('div', { key: 'none', className: 'dsh-queue-state' }, [
            error.length > 0 ? t('q.loadFailed', { error }) : t('q.hintOff', { target }),
          ]))
          body.push(h('div', { key: 'retry', className: 'dsh-queue-state' }, h('button', {
            type: 'button',
            className: 'dsh-queue-button',
            disabled: refreshing,
            onClick: () => { void refresh(true) },
          }, refreshing ? t('q.refreshing') : t('q.retry'))))
        }
      } else {
        body.push(...sections)
      }

      const banner = h('div', { key: 'banner', className: 'dsh-queue-banner' }, [
        h('span', { key: 'dot', className: 'dsh-queue-dot', 'data-state': detected ? 'on' : (error.length > 0 ? 'error' : 'idle') }),
        h('span', { key: 'text', className: 'dsh-queue-bannerText' }, detected
          ? (projection?.version ? t('q.detectedVersion', { label: label || SCHEDULER_LABEL[projection?.scheduler] || t('q.label'), version: projection.version }) : t('q.detected', { label: label || t('q.label') }))
          : (loading ? t('q.loadingShort') : (error.length > 0 ? t('q.loadFailed', { error }) : t('q.hintOff', { target })))),
        h('span', { key: 'host', className: 'dsh-queue-muted' }, projection?.host ?? ''),
      ])

      const tipNodes = tip === undefined
        ? []
        : (tip.queue.nodes !== undefined && tip.queue.nodes.length > 0 ? tip.queue.nodes : pool)
      const tipTruncated = tip === undefined
        ? false
        : (tip.queue.nodes !== undefined && tip.queue.nodes.length > 0
            ? tip.queue.nodesTruncated === true
            : projection?.poolTruncated === true)

      const tipNode = tip === undefined ? null : createPortal(h('div', {
        className: 'dsh-queue-tip',
        style: { left: `${tip.left}px`, top: `${tip.top}px`, width: `${tip.width}px`, maxHeight: '300px' },
        onMouseEnter: onTipEnter,
        onMouseLeave: scheduleHideTip,
        role: 'tooltip',
      }, [
        h('div', { key: 'head', className: 'dsh-queue-tipHead' }, t('q.tipTitle', { name: tip.queue.name })),
        h('div', { key: 'body', className: 'dsh-queue-tipBody' }, [
          ['pbs', 'sge', 'lsf'].includes(projection?.scheduler) && tip.queue.nodes !== undefined && tip.queue.nodes.length === 0
            ? h('div', { key: 'shared', className: 'dsh-queue-tipLine' }, t('q.tipShared'))
            : null,
          h('div', { key: 'states', className: 'dsh-queue-tipLine' }, t('q.tipStates', {
            idle: tip.queue.nodesIdle,
            mixed: tip.queue.nodesMixed,
            alloc: tip.queue.nodesAlloc,
            down: tip.queue.nodesDown,
            other: tip.queue.nodesOther,
          })),
          h('div', { key: 'capacity', className: 'dsh-queue-tipLine' }, t('q.tipCapacity', {
            nodes: tip.queue.nodesTotal,
            cpus: tip.queue.cpusTotal,
            mem: formatMemory(tip.queue.memMbTotal),
          })),
          limitsText(projection, foldLimits([tip.queue], projection?.scheduler), t).length > 0
            ? h('div', { key: 'limits', className: 'dsh-queue-tipLine' }, t('q.tipLimits', { limits: limitsText(projection, foldLimits([tip.queue], projection?.scheduler), t) }))
            : null,
          tipNodes.length === 0
            ? h('div', { key: 'nodes', className: 'dsh-queue-tipLine' }, t('q.tipEmpty'))
            : h('ul', { key: 'nodes', className: 'dsh-queue-tipNodes' }, tipNodes.map((node) => h('li', {
                key: node.name,
                className: 'dsh-queue-tipNode',
              }, [
                h('span', { key: 'name', className: 'dsh-queue-tipNodeName' }, node.name),
                h('span', { key: 'state', className: 'dsh-queue-tipState', 'data-state': node.state }, t(`q.state${node.state.charAt(0).toUpperCase()}${node.state.slice(1)}`)),
                h('span', { key: 'meta', className: 'dsh-queue-tipNodeMeta' }, `${node.cpusUsed}/${node.cpusTotal} ${t('q.unitCpus')}`),
                node.gpus.length > 0 ? h('span', { key: 'gpu', className: 'dsh-queue-tipNodeMeta' }, node.gpus.map((gpu) => `${gpu.count}×${gpu.type}`).join(' ')) : null,
              ]))),
          tipTruncated
            ? h('div', { key: 'more', className: 'dsh-queue-tipLine' }, t('q.tipMore', { n: Math.max(0, tip.queue.nodesTotal - tipNodes.length) }))
            : null,
        ]),
      ]), document.body)

      const panel = open
        ? createPortal(h('div', { className: 'dsh-queue-overlay' }, [
            h('div', { key: 'mask', className: 'dsh-queue-mask', 'aria-hidden': true, onClick: () => { setOpen(false); setTip(undefined) } }),
            h('div', {
              key: 'panel',
              ref: panelRef,
              className: 'dsh-queue-panel',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-labelledby': titleId,
              tabIndex: -1,
              onKeyDown: (event) => {
                if (event.key !== 'Tab') return
                const focusables = panelRef.current?.querySelectorAll(
                  'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
                )
                if (!focusables || focusables.length === 0) return
                const first = focusables[0]
                const last = focusables[focusables.length - 1]
                if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
                  event.preventDefault()
                  last.focus()
                } else if (!event.shiftKey && document.activeElement === last) {
                  event.preventDefault()
                  first.focus()
                }
              },
            }, [
              h('div', { key: 'head', className: 'dsh-queue-head' }, [
                h('span', { key: 'icon', className: 'dsh-queue-headIcon' }, h(QueueIcon, { size: 16 })),
                h('div', { key: 'main', className: 'dsh-queue-headMain' }, [
                  h('div', { key: 'title', id: titleId, className: 'dsh-queue-title' }, t('q.title')),
                  h('div', { key: 'sub', className: 'dsh-queue-sub' }, t('q.subtitle', { target: projection?.targetAddress ? `${target} — ${projection.targetAddress}` : target })),
                ]),
                h('div', { key: 'actions', className: 'dsh-queue-headActions' }, [
                  h('button', {
                    key: 'refresh',
                    type: 'button',
                    className: 'dsh-queue-iconButton',
                    title: t('q.refresh'),
                    'aria-label': t('q.refresh'),
                    disabled: refreshing,
                    onClick: () => { void refresh(true) },
                  }, h(RefreshIcon)),
                  h('button', {
                    key: 'close',
                    type: 'button',
                    className: 'dsh-queue-iconButton',
                    title: t('q.close'),
                    'aria-label': t('q.close'),
                    onClick: () => { setOpen(false); setTip(undefined) },
                  }, h(CloseIcon)),
                ]),
              ]),
              h('div', { key: 'body', className: 'dsh-queue-body' }, [
                refreshing && draft !== null ? h('div', { key: 'refreshing', className: 'dsh-queue-banner' }, [
                  h('span', { key: 'dot', className: 'dsh-queue-dot', 'data-state': 'idle' }),
                  h('span', { key: 'text', className: 'dsh-queue-bannerText' }, t('q.refreshing')),
                ]) : banner,
                detected && error.length > 0 ? h('div', {
                  key: 'probeWarning',
                  className: 'dsh-queue-banner',
                  role: 'status',
                }, [
                  h('span', { key: 'dot', className: 'dsh-queue-dot', 'data-state': 'error' }),
                  h('span', { key: 'text', className: 'dsh-queue-bannerText' }, t('q.probeWarning', { error })),
                ]) : null,
                ...body,
              ]),
              h('div', { key: 'foot', className: 'dsh-queue-foot' }, [
                h('div', {
                  key: 'info',
                  className: 'dsh-queue-footInfo',
                  'data-error': footerError !== undefined,
                  role: footerError !== undefined ? 'alert' : 'status',
                  'aria-live': 'polite',
                }, footerError !== undefined
                  ? t(footerError.key, footerError.vars)
                  : (draft !== null && !draft.enabled ? t('q.offNote') : t('q.footerHint'))),
                h('div', { key: 'actions', className: 'dsh-queue-actions' }, [
                  h('button', {
                    key: 'cancel',
                    type: 'button',
                    className: 'dsh-queue-button',
                    onClick: () => { setOpen(false); setTip(undefined) },
                  }, t('q.cancel')),
                  h('button', {
                    key: 'apply',
                    type: 'button',
                    className: 'dsh-queue-button dsh-queue-primary',
                    disabled: !canApply,
                    onClick: () => {
                      if (!draft || errors.length > 0) return
                      setPending(true)
                      setCommandError(undefined)
                      const payload = encodePayload(draftToPlan(draft, projection))
                      void execute(`${COMMAND} apply ${payload}`).then(
                        () => { setOpen(false) },
                        (caught) => { setCommandError(remoteErrorText(caught, 'unknown error')) },
                      ).finally(() => { setPending(false) })
                    },
                  }, pending ? t('q.applying') : t('q.apply')),
                ]),
              ]),
            ]),
          ]), document.body)
        : null

      return h(React.Fragment, null,
        h('div', { className: 'dsh-queue-bar' }, trigger),
        panel,
        tipNode,
      )
    }

    const inject = ['slots', 'locale', 'remote', 'remote:commands']

    function apply(ctx) {
      ctx.effect(() => {
        if (typeof document === 'undefined') return undefined
        const previous = document.querySelector(`style[data-plugin-css="${PACKAGE}"]`)
        if (previous) previous.remove()
        const style = document.createElement('style')
        style.dataset.plugin = PACKAGE
        style.dataset.pluginCss = PACKAGE
        style.textContent = STYLE
        document.head.appendChild(style)
        return () => { style.remove() }
      }, 'queue-plan: client styles')

      ctx.effect(
        () => ctx.locale.register('queue-plan', { zh, en }),
        'queue-plan: dictionaries',
      )

      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'queue-plan',
        order: 9,
        locale: 'queue-plan',
        inject: () => ({ commands: ctx.remote.commands }),
      }, QueueBar))
    }

    return { inject, apply }
  },
})
