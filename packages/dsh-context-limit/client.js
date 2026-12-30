window.__ModuleLoader__.load({
  id: '@local/dsh-context-limit',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement

    const PACKAGE = '@local/dsh-context-limit'
    const PROJECTION_KEY = 'context-limit'
    const ROW_CONFIG_KEY = `${PACKAGE}#context-limit`
    const DEFAULT_PRESETS = [131072, 262144, 524288, 1048576]
    const DEFAULT_MIN_LIMIT = 32768
    const DEFAULT_MAX_LIMIT = 16777216

    const zh = {
      'ctx.label': '上下文',
      'ctx.auto': '自动',
      'ctx.choose': '当前对话的上下文上限',
      'ctx.autoRow': '跟随模型',
      'ctx.autoDetail': '使用模型声明的上下文窗口（{window}）',
      'ctx.autoDetailUnknown': '使用模型声明的上下文窗口',
      'ctx.autoPolicy': '自动模式：由内置压缩策略在接近模型窗口时压缩较早的上下文。',
      'ctx.presets': '预设上限',
      'ctx.custom': '自定义 token 数',
      'ctx.customPlaceholder': '例如 128k 或 200000',
      'ctx.apply': '应用',
      'ctx.applying': '应用中…',
      'ctx.current': '当前',
      'ctx.usage': '当前约 {used} / {limit} tokens（{percent}%）',
      'ctx.usageUnknown': '尚无用量数据，发送一条消息后更新',
      'ctx.triggerLine': '约 {threshold} tokens（{percent}%）时自动压缩较早的上下文',
      'ctx.builtinTriggerLine': '内置压缩策略约在 {threshold} tokens（{percent}%）时压缩较早的上下文。',
      'ctx.capNotEarlier': '该上限没有早于内置触发点，自动压缩沿用内置策略。',
      'ctx.autoOff': '按上限提前压缩已关闭；自动压缩仍沿用内置策略。',
      'ctx.autoOffTrigger': '按上限提前压缩已关闭；内置自动压缩约在 {threshold} tokens（{percent}%）触发。',
      'ctx.hintBuiltin': '按上限提前压缩已关闭；自动压缩仍按内置策略运行。',
      'ctx.appliesNext': '上限更改会在下一次请求时反映到占用表与压缩触发点。',
      'ctx.cappedByModel': '当前模型声明 {window}，工作窗口按 {window} 计算。',
      'ctx.switching': '切换中…',
      'ctx.failed': '设置失败：{error}',
      'ctx.invalidInput': '无法识别「{input}」；请输入 token 数（例如 128k、1M、200000）',
      'ctx.tooSmall': '上限至少为 {min}（{minExact} tokens）',
      'ctx.tooLarge': '上限最多为 {max}（{maxExact} tokens）',
      'ctx.aria': '上下文上限：{label}。点击修改',
      'ctx.detailPercent': '{percent}%',
      'ctx.hint': '接近上限时自动压缩较早的上下文；也可随时用 /compact 手动压缩。',
      'ctx.hintAuto': '选择上限后，本插件会在接近上限时自动压缩；跟随模型时使用内置策略。',
      'ctx.model': '模型 {model}',
      'ctx.loading': '正在读取上下文设置…',
      'ctx.loadFailed': '无法读取上下文设置：{error}',
      'ctx.loadMissing': '当前会话还没有上下文设置数据，请刷新页面或重试。',
      'ctx.loadUnavailable': '暂时无法读取上下文设置；请刷新页面或重试。',
      'ctx.retry': '重试',
      'ctx.commandsDisabled': '已禁用 /context 命令；请在配置中开启 enableCommands 后再修改上限。',
      'ctx.noBackend': '当前预置没有可用的自动压缩后端；上限会被保存，但不会自动压缩。',
      'ctx.backendDisabled': '当前预置已关闭自动压缩；上限会被保存，但不会自动压缩。',
      'ctx.windowUnknown': '模型窗口未知，暂时无法计算占用比例',
      'ctx.tokensLabel': '{count} 个 token',
      'ctx.commandsUnavailable': '命令服务不可用',
      'ctx.commandGone': '命令暂不可用：{line}',
      'defaults.summary': '默认上限：{value}',
      'defaults.title': '默认上下文上限',
      'defaults.desc': '新建对话以及尚未选择上限的对话会使用这个默认值；已经单独选择过上限的对话保持不变。',
      'defaults.currentLabel': '当前默认',
      'defaults.valueWithExact': '{short}（{exact} tokens）',
      'defaults.auto': '自动（跟随模型）',
      'defaults.autoDetail': '不设默认上限，跟随模型声明的上下文窗口。',
      'defaults.presets': '默认档位',
      'defaults.custom': '自定义 token 数',
      'defaults.customPlaceholder': '例如 128k 或 200000',
      'defaults.apply': '设为默认',
      'defaults.saving': '保存中…',
      'defaults.saved': '已保存默认上限；新对话会使用这个值。',
      'defaults.failed': '保存失败：{error}',
      'defaults.refused': 'Host 拒绝了这次修改',
      'defaults.loading': '正在读取默认上限设置…',
      'defaults.unavailable': '当前环境没有提供可编辑的配置表单。',
      'defaults.readOnly': '当前配置不可写入；请检查 profile 是否可写。',
      'defaults.range': '默认上限需在 {min}–{max} 之间（{minExact}–{maxExact} tokens）',
      'defaults.invalid': '无法识别「{input}」；请输入 token 数（例如 128k、1M、200000）',
      'defaults.note': '保存在当前 profile 的配置中，立即生效，无需重启；也可以在 profile 的 cordis.patch.yml 中直接编辑 defaultLimitTokens。',
    }

    const en = {
      'ctx.label': 'Context',
      'ctx.auto': 'Auto',
      'ctx.choose': 'Context limit for this conversation',
      'ctx.autoRow': 'Follow the model',
      'ctx.autoDetail': 'Use the model\'s declared context window ({window})',
      'ctx.autoDetailUnknown': 'Use the model\'s declared context window',
      'ctx.autoPolicy': 'Auto mode: the built-in compaction policy condenses older history as it approaches the model window.',
      'ctx.presets': 'Preset limits',
      'ctx.custom': 'Custom token count',
      'ctx.customPlaceholder': 'e.g. 128k or 200000',
      'ctx.apply': 'Apply',
      'ctx.applying': 'Applying…',
      'ctx.current': 'Current',
      'ctx.usage': 'About {used} / {limit} tokens used ({percent}%)',
      'ctx.usageUnknown': 'No usage reading yet; send a message to update it',
      'ctx.triggerLine': 'Older history compacts automatically at about {threshold} tokens ({percent}%)',
      'ctx.builtinTriggerLine': 'Built-in compaction condenses older history at about {threshold} tokens ({percent}%).',
      'ctx.capNotEarlier': 'This cap is not earlier than the built-in trigger; compaction follows the built-in policy.',
      'ctx.autoOff': 'Cap-based early compaction is off; automatic compaction still follows the built-in policy.',
      'ctx.autoOffTrigger': 'Cap-based early compaction is off; built-in compaction triggers at about {threshold} tokens ({percent}%).',
      'ctx.hintBuiltin': 'Cap-based early compaction is off; automatic compaction still follows the built-in policy.',
      'ctx.appliesNext': 'The change reaches the context meter and trigger on the next request.',
      'ctx.cappedByModel': 'The current model declares {window}, so the working window is {window}.',
      'ctx.switching': 'Switching…',
      'ctx.failed': 'Could not apply: {error}',
      'ctx.invalidInput': 'Cannot read "{input}"; enter a token count such as 128k, 1M, or 200000',
      'ctx.tooSmall': 'The limit must be at least {min} ({minExact} tokens)',
      'ctx.tooLarge': 'The limit must be at most {max} ({maxExact} tokens)',
      'ctx.aria': 'Context limit: {label}. Click to change it',
      'ctx.detailPercent': '{percent}%',
      'ctx.hint': 'Older history compacts automatically near the cap; run /compact to condense manually at any time.',
      'ctx.hintAuto': 'Pick a cap to compact automatically near it; Auto follows the built-in policy.',
      'ctx.model': 'Model {model}',
      'ctx.loading': 'Loading context settings…',
      'ctx.loadFailed': 'Could not load context settings: {error}',
      'ctx.loadMissing': 'This session has no context settings yet; refresh the page or retry.',
      'ctx.loadUnavailable': 'Context settings are not available right now; refresh the page or retry.',
      'ctx.retry': 'Retry',
      'ctx.commandsDisabled': '/context commands are disabled; enable enableCommands in the configuration to change the cap here.',
      'ctx.noBackend': 'No automatic compaction backend is available to this preset; the cap is saved, but compaction will not run automatically.',
      'ctx.backendDisabled': 'Automatic compaction is disabled for this preset; the cap is saved, but compaction will not run automatically.',
      'ctx.windowUnknown': 'Model window is unknown, so occupancy cannot be computed yet',
      'ctx.tokensLabel': '{count} tokens',
      'ctx.commandsUnavailable': 'commands are unavailable',
      'ctx.commandGone': '{line} is no longer available',
      'defaults.summary': 'Default limit: {value}',
      'defaults.title': 'Default context limit',
      'defaults.desc': 'New conversations and conversations without their own choice start with this limit; conversations that already picked a limit keep it.',
      'defaults.currentLabel': 'Current default',
      'defaults.valueWithExact': '{short} ({exact} tokens)',
      'defaults.auto': 'Auto (follow the model)',
      'defaults.autoDetail': 'Do not set a default cap; follow the model\'s declared context window.',
      'defaults.presets': 'Default presets',
      'defaults.custom': 'Custom token count',
      'defaults.customPlaceholder': 'e.g. 128k or 200000',
      'defaults.apply': 'Set default',
      'defaults.saving': 'Saving…',
      'defaults.saved': 'Default limit saved; new conversations will use it.',
      'defaults.failed': 'Could not save: {error}',
      'defaults.refused': 'the Host refused this change',
      'defaults.loading': 'Loading the default limit setting…',
      'defaults.unavailable': 'This environment does not provide an editable configuration form.',
      'defaults.readOnly': 'The configuration is read-only; check that this profile is writable.',
      'defaults.range': 'The default limit must be between {min} and {max} ({minExact}–{maxExact} tokens)',
      'defaults.invalid': 'Cannot read "{input}"; enter a token count such as 128k, 1M, or 200000',
      'defaults.note': 'Saved in this profile\'s configuration and applied immediately without a restart; you can also edit defaultLimitTokens in the profile\'s cordis.patch.yml directly.',
    }

    const STYLE = `
.dsh-ctx-trigger{position:relative;box-sizing:border-box;flex:none;display:inline-flex;align-items:center;gap:5px;max-width:100%;height:28px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:12px;line-height:18px}
.dsh-ctx-trigger:hover,.dsh-ctx-trigger[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-ctx-trigger:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.dsh-ctx-trigger svg{flex:none;display:block}
.dsh-ctx-value{min-width:0;max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-mono);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}
.dsh-ctx-detail{flex:none;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-mono);font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.dsh-ctx-chevron{flex:none;color:var(--dsw-alias-label-tertiary)}
.dsh-ctx-menu{z-index:100;box-sizing:border-box;position:fixed;display:flex;flex-direction:column;overflow:hidden;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);backdrop-filter:none;-webkit-backdrop-filter:none;box-shadow:var(--dsw-elevation-prominent);font-size:13px;line-height:20px}
.dsh-ctx-menu:focus{outline:none}
.dsh-ctx-head{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:.5px solid var(--dsw-alias-border-l1);flex:none}
.dsh-ctx-title{flex:1;min-width:0;font-size:12px;font-weight:600;line-height:18px}
.dsh-ctx-model{min-width:0;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-mono);font-size:10px;line-height:15px}
.dsh-ctx-body{flex:1;min-height:0;overflow-y:auto;padding:4px}
.dsh-ctx-summary{padding:6px 8px 8px;display:flex;flex-direction:column;gap:2px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
.dsh-ctx-summaryMono{font-family:var(--dsw-font-mono);color:var(--dsw-alias-label-tertiary)}
.dsh-ctx-summaryNote{color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
.dsh-ctx-section{padding:4px 8px 3px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px;letter-spacing:.02em;text-transform:uppercase}
.dsh-ctx-row{box-sizing:border-box;display:flex;align-items:center;gap:9px;width:100%;min-height:34px;padding:5px 8px;border:0;border-radius:var(--dsw-radius-md);background:0 0;color:inherit;text-align:left;cursor:pointer;font:inherit}
.dsh-ctx-row:hover,.dsh-ctx-row:focus-visible{background:var(--dsw-alias-fill-l1)}
.dsh-ctx-row[aria-current=true]{background:var(--dsw-alias-fill-l2)}
.dsh-ctx-row:disabled{opacity:.55;cursor:default}
.dsh-ctx-rowIcon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;color:var(--dsw-alias-label-tertiary)}
.dsh-ctx-rowMain{display:flex;flex-direction:column;min-width:0;flex:1;gap:1px}
.dsh-ctx-rowLabel{font-family:var(--dsw-font-mono);font-size:12px;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-ctx-rowDetail{font-family:var(--dsw-font-mono);font-size:10px;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-ctx-grid{display:flex;flex-wrap:wrap;gap:4px;padding:4px 8px 8px}
.dsh-ctx-chip{box-sizing:border-box;min-width:44px;height:28px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);cursor:pointer;font-family:var(--dsw-font-mono);font-size:12px;line-height:26px;text-align:center}
.dsh-ctx-chip:hover,.dsh-ctx-chip:focus-visible{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-ctx-chip[aria-current=true]{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-fill-l2);color:var(--dsw-alias-label-primary)}
.dsh-ctx-chip:disabled{opacity:.55;cursor:default}
.dsh-ctx-badge{flex:none;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-label-primary-bluish);padding:0 5px;font-size:10px;line-height:16px}
.dsh-ctx-pending{flex:none;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:16px}
.dsh-ctx-custom{display:flex;align-items:center;gap:6px;padding:2px 8px 8px}
.dsh-ctx-input{flex:1;min-width:0;box-sizing:border-box;height:30px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-mono);font-size:12px;line-height:18px}
.dsh-ctx-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.dsh-ctx-input:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-1px}
.dsh-ctx-apply{flex:none;box-sizing:border-box;height:30px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit;font-size:12px;line-height:28px;white-space:nowrap}
.dsh-ctx-apply:hover,.dsh-ctx-apply:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-ctx-apply:disabled{opacity:.55;cursor:default}
.dsh-ctx-retryRow{display:flex;justify-content:flex-end;padding:2px 4px 6px}
.dsh-ctx-settings{display:flex;flex-direction:column;gap:12px;box-sizing:border-box;width:100%;max-width:640px;padding:16px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dsh-ctx-settingsHead{display:flex;flex-direction:column;gap:4px;min-width:0}
.dsh-ctx-settingsTitle{margin:0;font-size:14px;font-weight:500;line-height:20px}
.dsh-ctx-settingsDesc{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px}
.dsh-ctx-settingsCurrent{display:flex;align-items:center;flex-wrap:wrap;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-ctx-settingsCurrentValue{font-family:var(--dsw-font-mono);color:var(--dsw-alias-label-primary)}
.dsh-ctx-settingsGroup{display:flex;flex-direction:column;gap:6px;min-width:0}
.dsh-ctx-settingsLabel{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-ctx-settingsGrid{display:flex;flex-wrap:wrap;gap:6px}
.dsh-ctx-settingsGrid .dsh-ctx-chip{height:30px;min-width:52px;line-height:28px}
.dsh-ctx-settingsGrid .dsh-ctx-chipWide{min-width:0;font-family:inherit}
.dsh-ctx-settingsCustom{display:flex;align-items:center;gap:6px;max-width:420px;min-width:0}
.dsh-ctx-settingsCustom .dsh-ctx-input{height:30px}
.dsh-ctx-settingsMessage{margin:0;font-size:12px;line-height:18px}
.dsh-ctx-settingsMessageOk{color:var(--dsw-alias-state-success-primary)}
.dsh-ctx-settingsMessageError{color:var(--dsw-alias-state-error-primary)}
.dsh-ctx-settingsNote{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.dsh-ctx-settingsSummary{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsh-ctx-state{padding:10px 12px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;text-align:center}
.dsh-ctx-stateError{color:var(--dsw-alias-state-error-primary);text-align:left}
.dsh-ctx-foot{padding:7px 12px 9px;border-top:.5px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px;flex:none}
`

    function ContextIcon({ size = 14 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('path', {
          d: 'M3.2 2.5h9.6c.9 0 1.7.8 1.7 1.7v7.6c0 .9-.8 1.7-1.7 1.7H3.2c-.9 0-1.7-.8-1.7-1.7V4.2c0-.9.8-1.7 1.7-1.7Zm0 1.2c-.3 0-.5.2-.5.5v7.6c0 .3.2.5.5.5h9.6c.3 0 .5-.2.5-.5V4.2c0-.3-.2-.5-.5-.5H3.2Z',
          fill: 'currentColor',
        }),
        h('path', {
          d: 'M4.6 9.2h4.1v1.3H4.6V9.2Zm0-3.7h2.9v1.3H4.6V5.5Zm5.8 5.4h2.7V9.6h-2.7v1.3Zm0-5.4h2.7V4.2h-2.7v1.3Z',
          fill: 'currentColor',
        }))
    }

    function ModelIcon({ size = 15 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('path', {
          d: 'M8 2.2 13.3 5v6L8 13.8 2.7 11V5L8 2.2Zm0 1.4L4.1 5.6 8 7.7l3.9-2.1L8 3.6Zm-4 3.1v3.6l3.4 1.8V8.5L4 6.7Zm4.6 1.8v3.6l3.4-1.8V6.7L8.6 8.5Z',
          fill: 'currentColor',
        }))
    }

    function ChevronIcon({ size = 12 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('path', { d: 'm4.2 6 3.8 4 3.8-4 .9.8-4.7 5-4.7-5 .9-.8Z', fill: 'currentColor' }))
    }

    function formatTokens(tokens) {
      if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return '0'
      if (tokens >= 1024 * 1024) return `${Math.round(tokens / (1024 * 1024) * 10) / 10}M`
      if (tokens >= 1024) return `${Math.round(tokens / 1024 * 10) / 10}K`
      return String(Math.round(tokens))
    }

    function formatExact(tokens) {
      if (typeof tokens !== 'number' || !Number.isFinite(tokens)) return '0'
      return String(Math.round(tokens)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    function parseClientTokens(text) {
      const cleaned = String(text).trim().replace(/[\s,_]+/g, '').toLowerCase()
      const match = /^(\d+(?:\.\d+)?)([km]?)$/.exec(cleaned)
      if (match === null) return null
      const amount = Number.parseFloat(match[1])
      if (!Number.isFinite(amount) || amount <= 0) return null
      const multiplier = match[2] === 'm' ? 1024 * 1024 : match[2] === 'k' ? 1024 : 1
      const tokens = Math.round(amount * multiplier)
      return Number.isSafeInteger(tokens) && tokens > 0 ? tokens : null
    }

    function remoteErrorText(error, fallback) {
      if (error instanceof Error && error.message) return error.message
      if (error && typeof error === 'object' && typeof error.message === 'string') return error.message
      return fallback
    }

    /**
     * Read this Session's context-limit view when the shared projection store
     * does not carry it yet (a Session opened before this plugin registered).
     * Refreshing the store first lets later control frames land normally; the
     * direct RPC is the fallback when the store marks the Session as loaded
     * and skips the refresh. Returns `{ view }` or `{ error }`.
     */
    async function loadProjectionView({
      sessionId,
      refreshProjections,
      fetchProjections,
      signal,
      labels,
    }) {
      let failure
      if (typeof refreshProjections === 'function') {
        try {
          await refreshProjections(sessionId)
        } catch (error) {
          failure = remoteErrorText(error, labels.unavailable)
        }
      }
      if (typeof fetchProjections !== 'function') {
        return { error: failure ?? labels.unavailable }
      }
      try {
        const result = await fetchProjections(sessionId, signal)
        if (result !== null && typeof result === 'object' && result.ok === false) {
          return { error: remoteErrorText(result.error, failure ?? labels.unavailable) }
        }
        const value = result !== null && typeof result === 'object' && result.ok === true
          ? result.value
          : result
        if (value === null || value === undefined) return { error: labels.missing }
        const values = value.values ?? value
        const view = values[PROJECTION_KEY]
        return view === undefined ? { error: failure ?? labels.missing } : { view }
      } catch (error) {
        return { error: remoteErrorText(error, failure ?? labels.unavailable) }
      }
    }

    function ContextBar({
      sessionId,
      useProjection,
      t,
      commands,
      refreshProjections,
      fetchProjections,
    }) {
      const storedProjection = useProjection(PROJECTION_KEY)
      const pressure = useProjection('contextPressure')
      const menuId = typeof React.useId === 'function' ? React.useId() : 'dsh-context-limit-menu'
      const [open, setOpen] = React.useState(false)
      const [pending, setPending] = React.useState(undefined)
      const [switchError, setSwitchError] = React.useState(undefined)
      const [inputError, setInputError] = React.useState(undefined)
      const [custom, setCustom] = React.useState('')
      const [position, setPosition] = React.useState(undefined)
      // A Session opened before this plugin registered may hold a client
      // projection baseline without our key. The fallback holds a direct RPC
      // reading until the shared store catches up through a later event.
      const [projectionFallback, setProjectionFallback] = React.useState(undefined)
      const [projectionError, setProjectionError] = React.useState(undefined)
      const [reloadTick, setReloadTick] = React.useState(0)
      const triggerRef = React.useRef(null)
      const menuRef = React.useRef(null)
      const focusedForOpenRef = React.useRef(false)

      const projection = storedProjection ?? (projectionFallback?.sessionId === sessionId
        ? projectionFallback.view
        : undefined)
      const loading = projection === undefined
      const loadErrorMessage = projectionError?.sessionId === sessionId
        ? projectionError.message
        : undefined
      const failed = loading && loadErrorMessage !== undefined
      const selectedLimit = typeof projection?.selectedLimit === 'number' ? Math.floor(projection.selectedLimit) : 0
      const pendingUi = projection?.pending === true || pending !== undefined
      const busy = pendingUi
      const ratio = typeof projection?.thresholdRatio === 'number' && projection.thresholdRatio > 0
        ? projection.thresholdRatio
        : 0.85
      const autoCompact = projection?.autoCompact !== false
      const commandsDisabled = projection?.commandsEnabled === false
      const compactionState = typeof projection?.compactionState === 'string' ? projection.compactionState : 'unknown'
      const presets = Array.isArray(projection?.presets)
        ? projection.presets.filter((value) => typeof value === 'number' && value > 0)
        : []
      const minLimit = typeof projection?.minLimitTokens === 'number' ? projection.minLimitTokens : 32768
      const maxLimit = typeof projection?.maxLimitTokens === 'number' ? projection.maxLimitTokens : 16777216
      const modelId = typeof projection?.model === 'string' && projection.model.length > 0 ? projection.model : ''
      const autoMode = !loading && selectedLimit === 0

      const rawUsed = pressure?.projectedTokens ?? pressure?.pressureTokens
      const used = typeof rawUsed === 'number' && rawUsed >= 0 ? Math.floor(rawUsed) : undefined
      const pressureWindow = typeof pressure?.contextWindow === 'number' && pressure.contextWindow > 0
        ? Math.floor(pressure.contextWindow)
        : undefined
      const modelWindow = typeof projection?.modelWindow === 'number' && projection.modelWindow > 0
        ? Math.floor(projection.modelWindow)
        : 0
      const effective = typeof projection?.effectiveLimit === 'number' && projection.effectiveLimit > 0
        ? Math.floor(projection.effectiveLimit)
        : (autoMode ? (pressureWindow ?? 0) : selectedLimit)
      const triggerTokens = typeof projection?.triggerTokens === 'number' && projection.triggerTokens > 0
        ? Math.floor(projection.triggerTokens)
        : (effective > 0 ? Math.max(1, Math.floor(effective * ratio)) : 0)
      const capActive = projection?.capActive === true
      const cappedByModel = !autoMode && modelWindow > 0 && modelWindow < selectedLimit
      const appliesNext = !autoMode && pressureWindow !== undefined && effective > 0 && pressureWindow !== effective
      const customCurrent = !loading && selectedLimit > 0 && !presets.includes(selectedLimit)
      const percent = used !== undefined && effective > 0
        ? Math.min(100, Math.round(used / effective * 100))
        : undefined
      const valueText = failed ? '—' : loading ? '…' : autoMode ? t('ctx.auto') : formatTokens(selectedLimit)
      const displayError = switchError

      React.useEffect(() => {
        if (storedProjection !== undefined) {
          setProjectionError(undefined)
          return undefined
        }
        let cancelled = false
        const controller = typeof AbortController === 'function' ? new AbortController() : undefined
        setProjectionError(undefined)
        void loadProjectionView({
          sessionId,
          refreshProjections,
          fetchProjections,
          signal: controller?.signal,
          labels: {
            missing: t('ctx.loadMissing'),
            unavailable: t('ctx.loadUnavailable'),
          },
        }).then((result) => {
          if (cancelled) return
          if (result.view !== undefined) setProjectionFallback({ sessionId, view: result.view })
          else setProjectionError({ sessionId, message: result.error })
        })
        return () => {
          cancelled = true
          controller?.abort()
        }
      }, [sessionId, storedProjection === undefined, reloadTick])

      const retryLoad = React.useCallback(() => {
        setProjectionError(undefined)
        setProjectionFallback(undefined)
        setReloadTick((current) => current + 1)
      }, [])

      const place = React.useCallback(() => {
        const trigger = triggerRef.current
        if (!trigger) return
        const rect = trigger.getBoundingClientRect()
        const width = Math.min(380, Math.max(240, window.innerWidth - 16))
        const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8))
        const bottom = Math.max(8, Math.min(window.innerHeight - 8, window.innerHeight - rect.top + 6))
        const maxHeight = Math.max(120, Math.min(rect.top - 16, window.innerHeight - bottom - 8))
        setPosition({
          left,
          width,
          bottom,
          maxHeight,
        })
      }, [])

      const choose = async (line, label) => {
        if (busy || commandsDisabled) return false
        if (!commands) {
          setSwitchError(t('ctx.commandsUnavailable'))
          return false
        }
        setPending(label)
        setSwitchError(undefined)
        setInputError(undefined)
        try {
          const result = await commands.execute(sessionId, line, [])
          if (!result.ok) {
            setSwitchError(remoteErrorText(result.error, t('ctx.commandsUnavailable')))
            return false
          }
          const execution = result.value
          if (execution === undefined) {
            setSwitchError(t('ctx.commandGone', { line }))
            return false
          }
          if (execution.result.kind === 'error') {
            setSwitchError(execution.result.text ?? t('ctx.commandsUnavailable'))
            return false
          }
          setOpen(false)
          setCustom('')
          setReloadTick((current) => current + 1)
          triggerRef.current?.focus()
          return true
        } catch (caught) {
          setSwitchError(remoteErrorText(caught, t('ctx.commandsUnavailable')))
          return false
        } finally {
          setPending(undefined)
        }
      }

      const applyCustom = () => {
        const raw = custom.trim()
        if (raw.length === 0 || busy || commandsDisabled) return
        const tokens = parseClientTokens(raw)
        if (tokens === null) {
          setInputError(t('ctx.invalidInput', { input: raw }))
          return
        }
        if (tokens < minLimit) {
          setInputError(t('ctx.tooSmall', { min: formatTokens(minLimit), minExact: formatExact(minLimit) }))
          return
        }
        if (tokens > maxLimit) {
          setInputError(t('ctx.tooLarge', { max: formatTokens(maxLimit), maxExact: formatExact(maxLimit) }))
          return
        }
        setInputError(undefined)
        setSwitchError(undefined)
        void choose(`/context ${raw}`, 'custom')
      }

      React.useEffect(() => {
        if (!open) return undefined
        place()
        const onResize = () => place()
        window.addEventListener('resize', onResize)
        window.addEventListener('scroll', onResize, true)
        return () => {
          window.removeEventListener('resize', onResize)
          window.removeEventListener('scroll', onResize, true)
        }
      }, [open, place])

      React.useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          const node = event.target
          if (triggerRef.current?.contains(node)) return
          if (menuRef.current?.contains(node)) return
          setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
          triggerRef.current?.focus()
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open])

      React.useEffect(() => {
        if (!open) {
          focusedForOpenRef.current = false
          return
        }
        if (position === undefined || focusedForOpenRef.current) return
        focusedForOpenRef.current = true
        menuRef.current?.focus()
      }, [open, position])

      const trigger = h('button', {
        ref: triggerRef,
        type: 'button',
        className: 'dsh-ctx-trigger',
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': open ? menuId : undefined,
        'aria-label': t('ctx.aria', { label: valueText }),
        title: t('ctx.choose'),
        onClick: () => {
          if (open) {
            setOpen(false)
            return
          }
          place()
          setOpen(true)
          setSwitchError(undefined)
          setInputError(undefined)
        },
      }, [
        h(ContextIcon, { key: 'icon' }),
        h('span', { key: 'value', className: 'dsh-ctx-value' }, valueText),
        !loading && !autoMode && percent !== undefined
          ? h('span', { key: 'detail', className: 'dsh-ctx-detail' }, t('ctx.detailPercent', { percent }))
          : null,
        h('span', { key: 'chevron', className: 'dsh-ctx-chevron' }, h(ChevronIcon)),
      ])

      const body = []
      if (loading) {
        body.push(h('div', {
          key: 'loading',
          className: failed ? 'dsh-ctx-state dsh-ctx-stateError' : 'dsh-ctx-state',
          role: failed ? 'alert' : 'status',
        }, failed ? t('ctx.loadFailed', { error: loadErrorMessage }) : t('ctx.loading')))
        if (failed) {
          body.push(h('div', { key: 'retry', className: 'dsh-ctx-retryRow' },
            h('button', {
              type: 'button',
              className: 'dsh-ctx-apply',
              onClick: retryLoad,
            }, t('ctx.retry'))))
        }
      } else {
        const triggerPercent = effective > 0 ? Math.round(triggerTokens / effective * 100) : 0
        let triggerText
        if (autoMode) {
          triggerText = triggerTokens > 0
            ? t('ctx.builtinTriggerLine', { threshold: formatTokens(triggerTokens), percent: triggerPercent })
            : t('ctx.autoPolicy')
        } else if (!autoCompact) {
          triggerText = triggerTokens > 0
            ? t('ctx.autoOffTrigger', { threshold: formatTokens(triggerTokens), percent: triggerPercent })
            : t('ctx.autoOff')
        } else if (triggerTokens > 0 && capActive) {
          triggerText = t('ctx.triggerLine', { threshold: formatTokens(triggerTokens), percent: triggerPercent })
        } else if (triggerTokens > 0) {
          triggerText = t('ctx.builtinTriggerLine', { threshold: formatTokens(triggerTokens), percent: triggerPercent })
        } else {
          triggerText = t('ctx.autoPolicy')
        }
        const usageText = used !== undefined && effective > 0
          ? t('ctx.usage', { used: formatTokens(used), limit: formatTokens(effective), percent })
          : (used !== undefined ? t('ctx.windowUnknown') : t('ctx.usageUnknown'))
        const backendNote = compactionState === 'missing'
          ? t('ctx.noBackend')
          : compactionState === 'disabled' ? t('ctx.backendDisabled') : null
        const notes = [
          h('span', { key: 'usage', className: 'dsh-ctx-summaryMono' }, usageText),
          h('span', { key: 'trigger', className: 'dsh-ctx-summaryNote' }, triggerText),
        ]
        if (backendNote !== null) {
          notes.push(h('span', { key: 'backend', className: 'dsh-ctx-summaryNote' }, backendNote))
        }
        if (commandsDisabled) {
          notes.push(h('span', { key: 'commandsDisabled', className: 'dsh-ctx-summaryNote' }, t('ctx.commandsDisabled')))
        }
        if (!autoMode && autoCompact && triggerTokens > 0 && !capActive) {
          notes.push(h('span', { key: 'capNotEarlier', className: 'dsh-ctx-summaryNote' }, t('ctx.capNotEarlier')))
        }
        if (cappedByModel) {
          notes.push(h('span', { key: 'capped', className: 'dsh-ctx-summaryNote' },
            t('ctx.cappedByModel', { window: formatTokens(modelWindow) })))
        }
        if (appliesNext) {
          notes.push(h('span', { key: 'appliesNext', className: 'dsh-ctx-summaryNote' }, t('ctx.appliesNext')))
        }
        body.push(h('div', { key: 'summary', className: 'dsh-ctx-summary' }, notes))

        body.push(h('button', {
          key: 'auto',
          type: 'button',
          className: 'dsh-ctx-row',
          'aria-current': autoMode,
          disabled: busy || commandsDisabled,
          onClick: () => { void choose('/context auto', 'auto') },
        }, [
          h('span', { key: 'icon', className: 'dsh-ctx-rowIcon' }, h(ModelIcon)),
          h('span', { key: 'main', className: 'dsh-ctx-rowMain' }, [
            h('span', { key: 'label', className: 'dsh-ctx-rowLabel' }, t('ctx.autoRow')),
            h('span', { key: 'detail', className: 'dsh-ctx-rowDetail' }, (modelWindow > 0 || pressureWindow !== undefined)
              ? t('ctx.autoDetail', { window: formatTokens(modelWindow > 0 ? modelWindow : pressureWindow) })
              : t('ctx.autoDetailUnknown')),
          ]),
          pending === 'auto' ? h('span', { key: 'pending', className: 'dsh-ctx-pending' }, t('ctx.switching'))
            : autoMode ? h('span', { key: 'badge', className: 'dsh-ctx-badge' }, t('ctx.current'))
              : null,
        ]))

        if (presets.length > 0 || customCurrent) {
          body.push(h('div', { key: 'presets-section', className: 'dsh-ctx-section' }, t('ctx.presets')))
          const chips = []
          if (customCurrent) {
            chips.push(h('button', {
              key: 'preset-custom-current',
              type: 'button',
              className: 'dsh-ctx-chip',
              'aria-current': true,
              'aria-label': `${formatTokens(selectedLimit)} — ${t('ctx.tokensLabel', { count: formatExact(selectedLimit) })}`,
              title: t('ctx.tokensLabel', { count: formatExact(selectedLimit) }),
              disabled: busy || commandsDisabled,
              onClick: () => { void choose(`/context ${selectedLimit}`, String(selectedLimit)) },
            }, pending === String(selectedLimit) ? t('ctx.switching') : formatTokens(selectedLimit)))
          }
          for (const value of presets) {
            const isCurrent = !autoMode && selectedLimit === value
            chips.push(h('button', {
              key: `preset-${value}`,
              type: 'button',
              className: 'dsh-ctx-chip',
              'aria-current': isCurrent,
              'aria-label': `${formatTokens(value)} — ${t('ctx.tokensLabel', { count: formatExact(value) })}`,
              title: t('ctx.tokensLabel', { count: formatExact(value) }),
              disabled: busy || commandsDisabled,
              onClick: () => { void choose(`/context ${value}`, String(value)) },
            }, pending === String(value) ? t('ctx.switching') : formatTokens(value)))
          }
          body.push(h('div', { key: 'presets-grid', className: 'dsh-ctx-grid' }, chips))
        }

        body.push(h('div', { key: 'custom-section', className: 'dsh-ctx-section' }, t('ctx.custom')))
        body.push(h('div', { key: 'custom', className: 'dsh-ctx-custom' }, [
          h('input', {
            key: 'input',
            type: 'text',
            className: 'dsh-ctx-input',
            value: custom,
            placeholder: t('ctx.customPlaceholder'),
            'aria-label': t('ctx.custom'),
            'aria-invalid': inputError !== undefined,
            'aria-describedby': inputError !== undefined ? `${menuId}-error` : undefined,
            disabled: busy || commandsDisabled,
            onChange: (event) => {
              setCustom(event.target.value)
              if (inputError !== undefined) setInputError(undefined)
              if (switchError !== undefined) setSwitchError(undefined)
            },
            onKeyDown: (event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              applyCustom()
            },
          }),
          h('button', {
            key: 'apply',
            type: 'button',
            className: 'dsh-ctx-apply',
            disabled: busy || commandsDisabled || custom.trim().length === 0,
            onClick: applyCustom,
          }, pending === 'custom' ? t('ctx.applying') : t('ctx.apply')),
        ]))
        if (inputError !== undefined) {
          body.push(h('div', {
            key: 'inputError',
            id: `${menuId}-error`,
            className: 'dsh-ctx-state dsh-ctx-stateError',
            role: 'alert',
          }, inputError))
        }
      }

      const hint = autoMode ? t('ctx.hintAuto') : (!autoCompact ? t('ctx.hintBuiltin') : t('ctx.hint'))

      const menu = open && position !== undefined ? createPortal(h('div', {
        id: menuId,
        ref: menuRef,
        className: 'dsh-ctx-menu',
        role: 'menu',
        'aria-label': t('ctx.choose'),
        tabIndex: -1,
        style: {
          left: `${position.left}px`,
          bottom: `${position.bottom}px`,
          width: `${position.width}px`,
          maxHeight: `${position.maxHeight}px`,
        },
      }, [
        h('div', { key: 'head', className: 'dsh-ctx-head' }, [
          h('span', { key: 'title', className: 'dsh-ctx-title' }, t('ctx.choose')),
          modelId.length > 0 ? h('span', { key: 'model', className: 'dsh-ctx-model' }, t('ctx.model', { model: modelId })) : null,
        ]),
        h('div', { key: 'body', className: 'dsh-ctx-body' }, body),
        projection?.pending === true && pending === undefined
          ? h('div', { key: 'pending', className: 'dsh-ctx-state' }, t('ctx.switching'))
          : null,
        displayError === undefined ? null : h('div', {
          key: 'error',
          className: 'dsh-ctx-state dsh-ctx-stateError',
          role: 'alert',
        }, t('ctx.failed', { error: displayError })),
        loading ? null : h('div', { key: 'foot', className: 'dsh-ctx-foot' }, hint),
      ]), document.body) : null

      return h(React.Fragment, null,
        trigger,
        menu,
      )
    }

    function defaultLimitText(tokens, t) {
      if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return t('defaults.auto')
      return t('defaults.valueWithExact', {
        short: formatTokens(tokens),
        exact: formatExact(tokens),
      })
    }

    /** Settings path operations that save one default cap; `0` clears the override. */
    function defaultLimitOps(tokens) {
      return tokens === 0
        ? [{ op: 'unset', path: ['defaultLimitTokens'] }]
        : [{ op: 'set', path: ['defaultLimitTokens'], value: tokens }]
    }

    function DefaultLimitPanel({ view, form, t }) {
      const snapshot = form?.state
      const status = snapshot?.status ?? (form === undefined ? 'unavailable' : 'loading')
      const rawDefault = snapshot?.value?.defaultLimitTokens
      const current = status === 'ready' && typeof rawDefault === 'number' && Number.isFinite(rawDefault)
        ? Math.max(0, Math.floor(rawDefault))
        : 0
      const writable = snapshot?.writable !== false
      const [busy, setBusy] = React.useState(false)
      const [pendingValue, setPendingValue] = React.useState(undefined)
      const [custom, setCustom] = React.useState('')
      const [customDirty, setCustomDirty] = React.useState(false)
      const [customError, setCustomError] = React.useState(undefined)
      const [notice, setNotice] = React.useState(undefined)
      const ready = status === 'ready' && typeof form?.mutate === 'function'
      const editable = ready && writable && !busy

      React.useEffect(() => {
        if (customDirty || !ready) return
        if (current > 0 && !DEFAULT_PRESETS.includes(current)) setCustom(String(current))
      }, [customDirty, ready, current])

      const save = async (tokens) => {
        if (!editable || typeof form?.mutate !== 'function') return
        setBusy(true)
        setPendingValue(tokens)
        setCustomError(undefined)
        setNotice(undefined)
        try {
          const accepted = await form.mutate(defaultLimitOps(tokens))
          if (!accepted) {
            setNotice({ kind: 'error', text: t('defaults.failed', { error: t('defaults.refused') }) })
            return
          }
          setCustomDirty(false)
          if (tokens === 0 || DEFAULT_PRESETS.includes(tokens)) setCustom('')
          setNotice({ kind: 'ok', text: t('defaults.saved') })
        } catch (error) {
          setNotice({
            kind: 'error',
            text: t('defaults.failed', { error: remoteErrorText(error, t('defaults.refused')) }),
          })
        } finally {
          setBusy(false)
          setPendingValue(undefined)
        }
      }

      const applyCustom = () => {
        if (!editable) return
        const raw = custom.trim()
        if (raw.length === 0) return
        const tokens = parseClientTokens(raw)
        if (tokens === null) {
          setCustomError(t('defaults.invalid', { input: raw }))
          return
        }
        if (tokens < DEFAULT_MIN_LIMIT || tokens > DEFAULT_MAX_LIMIT) {
          setCustomError(t('defaults.range', {
            min: formatTokens(DEFAULT_MIN_LIMIT),
            max: formatTokens(DEFAULT_MAX_LIMIT),
            minExact: formatExact(DEFAULT_MIN_LIMIT),
            maxExact: formatExact(DEFAULT_MAX_LIMIT),
          }))
          return
        }
        return save(tokens)
      }

      if (view === 'summary') {
        if (!ready) return null
        return h('span', { className: 'dsh-ctx-settingsSummary' }, t('defaults.summary', { value: defaultLimitText(current, t) }))
      }

      const currentValue = defaultLimitText(current, t)
      const chips = [
        h('button', {
          key: 'auto',
          type: 'button',
          className: 'dsh-ctx-chip dsh-ctx-chipWide',
          title: t('defaults.autoDetail'),
          'aria-current': (busy ? pendingValue === 0 : current === 0) ? 'true' : undefined,
          disabled: !editable,
          onClick: () => save(0),
        }, t('defaults.auto')),
      ]
      for (const preset of DEFAULT_PRESETS) {
        const active = busy ? pendingValue === preset : current === preset
        chips.push(h('button', {
          key: `preset-${preset}`,
          type: 'button',
          className: 'dsh-ctx-chip',
          'aria-current': active ? 'true' : undefined,
          title: `${formatExact(preset)} tokens`,
          disabled: !editable,
          onClick: () => save(preset),
        }, formatTokens(preset)))
      }

      const customRow = h('div', { key: 'custom', className: 'dsh-ctx-settingsCustom' }, [
        h('input', {
          key: 'input',
          type: 'text',
          className: 'dsh-ctx-input',
          value: custom,
          placeholder: t('defaults.customPlaceholder'),
          'aria-label': t('defaults.custom'),
          'aria-invalid': customError !== undefined,
          disabled: !editable,
          onChange: (event) => {
            setCustom(event.target.value)
            setCustomDirty(true)
            if (customError !== undefined) setCustomError(undefined)
            if (notice !== undefined) setNotice(undefined)
          },
          onKeyDown: (event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            applyCustom()
          },
        }),
        h('button', {
          key: 'apply',
          type: 'button',
          className: 'dsh-ctx-apply',
          disabled: !editable || custom.trim().length === 0,
          onClick: applyCustom,
        }, busy && pendingValue !== 0 && !DEFAULT_PRESETS.includes(pendingValue) ? t('defaults.saving') : t('defaults.apply')),
      ])

      const messages = []
      if (customError !== undefined) {
        messages.push(h('p', {
          key: 'customError',
          className: 'dsh-ctx-settingsMessage dsh-ctx-settingsMessageError',
          role: 'alert',
        }, customError))
      }
      if (notice !== undefined) {
        messages.push(h('p', {
          key: 'notice',
          className: `dsh-ctx-settingsMessage ${notice.kind === 'ok' ? 'dsh-ctx-settingsMessageOk' : 'dsh-ctx-settingsMessageError'}`,
          role: notice.kind === 'ok' ? 'status' : 'alert',
        }, notice.text))
      }

      let content
      if (form === undefined || status === 'unavailable') {
        content = [h('p', { key: 'unavailable', className: 'dsh-ctx-settingsMessage dsh-ctx-settingsMessageError', role: 'alert' }, t('defaults.unavailable'))]
      } else if (status === 'loading') {
        content = [h('p', { key: 'loading', className: 'dsh-ctx-settingsNote', role: 'status' }, t('defaults.loading'))]
      } else if (!writable) {
        content = [h('p', { key: 'readonly', className: 'dsh-ctx-settingsMessage dsh-ctx-settingsMessageError', role: 'alert' }, t('defaults.readOnly'))]
      } else {
        content = [
          h('div', { key: 'current', className: 'dsh-ctx-settingsCurrent' }, [
            h('span', { key: 'label' }, t('defaults.currentLabel')),
            h('span', { key: 'value', className: 'dsh-ctx-settingsCurrentValue' }, currentValue),
            busy ? h('span', { key: 'saving', className: 'dsh-ctx-settingsNote' }, t('defaults.saving')) : null,
          ]),
          h('div', { key: 'presets', className: 'dsh-ctx-settingsGroup' }, [
            h('span', { key: 'label', className: 'dsh-ctx-settingsLabel' }, t('defaults.presets')),
            h('div', { key: 'options', className: 'dsh-ctx-settingsGrid' }, chips),
          ]),
          h('div', { key: 'custom', className: 'dsh-ctx-settingsGroup' }, [
            h('span', { key: 'label', className: 'dsh-ctx-settingsLabel' }, t('defaults.custom')),
            customRow,
          ]),
          messages,
          h('p', { key: 'note', className: 'dsh-ctx-settingsNote' }, t('defaults.note')),
        ]
      }

      return h('section', { className: 'dsh-ctx-settings' }, [
        h('div', { key: 'head', className: 'dsh-ctx-settingsHead' }, [
          h('h3', { key: 'title', className: 'dsh-ctx-settingsTitle' }, t('defaults.title')),
          h('p', { key: 'desc', className: 'dsh-ctx-settingsDesc' }, t('defaults.desc')),
        ]),
        ...content,
      ])
    }

    const inject = ['slots', 'locale', 'remote', 'remote:commands', 'remote:session', 'sessions']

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
      }, 'context-limit: client styles')

      ctx.effect(
        () => ctx.locale.register('context-limit', { zh, en }),
        'context-limit: dictionaries',
      )

      ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
        name: 'conversation.input.right',
        id: 'context-limit',
        order: 19,
        locale: 'context-limit',
        inject: () => ({
          commands: ctx.remote.commands,
          refreshProjections: (id) => ctx.sessions.refreshProjections(id),
          fetchProjections: (id, signal) => ctx.remote.session.projections({ sessionId: id }, signal),
        }),
      }, ContextBar))

      ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config',
        key: ROW_CONFIG_KEY,
        locale: 'context-limit',
      }, DefaultLimitPanel))
    }

    // `__test` exposes the pure loader so the offline harness can drive it
    // without a browser; the module loader only reads `inject` and `apply`.
    return { inject, apply, __test: { loadProjectionView, defaultLimitOps, DefaultLimitPanel } }
  },
})
