/**
 * SSH host plugin for DeepSeek Harness.
 *
 * The User-facing half discovers the hosts in `~/.ssh/config`, exposes each one
 * as a human command (the Web target bar lists those commands), and records the
 * conversation's current execution target as a durable session projection. The
 * model-facing half registers `ssh_hosts` / `ssh_exec` tools so the Agent can
 * inspect the discovered hosts and run commands through the system OpenSSH
 * client. The target selection is a set of `localhost` and/or SSH hosts, chosen
 * with multi-select in the target bar; only selected hosts are reachable.
 *
 * @module @local/dsh-ssh-hosts
 */

import { watch } from 'node:fs'
import { basename, dirname } from 'node:path'

import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { z as zod } from 'zod'

import {
  expandHome,
  formatHostAddress,
  formatHostTable,
  loadSshHosts,
} from './lib/ssh-config.js'
import { runLocalCommand } from './lib/local-exec.js'
import { runRemoteCommand } from './lib/ssh-exec.js'
import { findForeignBashSshHosts, splitSelectionArgs } from './lib/target-policy.js'

/* ── Per-turn session settings snapshot ───────────────────────────────────
   A long run or a compaction must not lose these dock settings, so every
   user-initiated step carries one durable snapshot naming the current
   execution target, Python environment, CPU allocation, and GPU switch. The
   agent's own follow-up steps never add one: the snapshot is built only when
   the claimed inbox carries a real user message. Each plugin merges its line
   into the same message, so one turn shows one settings card that supersedes
   the previous one. */
const SETTINGS_KIND = 'session-settings'
const SETTINGS_HEADER = 'Session settings — set by the user in the composer bars and in effect until the user changes them:'
const SETTINGS_SECTIONS = ['Execution target', 'Python environment', 'CPU allocation', 'GPU access']

function settingsSnapshot(sections) {
  const ordered = [...sections].sort(
    (left, right) => SETTINGS_SECTIONS.indexOf(left.name) - SETTINGS_SECTIONS.indexOf(right.name),
  )
  return createUserMessage({
    content: [
      {
        type: 'text',
        text: `${SETTINGS_HEADER}\n\n${ordered.map((section) => `- ${section.name}: ${section.text}`).join('\n')}`,
      },
    ],
    source: { kind: SETTINGS_KIND, form: 'snapshot', sections: ordered },
  })
}

function withSettingsSection(messages, section) {
  const index = messages.findIndex((message) => message?.source?.kind === SETTINGS_KIND)
  if (index < 0) return [...messages, settingsSnapshot([section])]
  const sections = (messages[index].source.sections ?? []).filter((entry) => entry.name !== section.name)
  return messages.map((message, at) => (at === index ? settingsSnapshot([...sections, section]) : message))
}

function hasUserMessage(messages) {
  return messages.some((message) => message?.source?.kind === 'user')
}

/** Loader plugin name. */
export const name = 'ssh-hosts'

/** Services this plugin needs; commands is optional and injected below. */
export const inject = ['tools', 'systemPrompt', 'sessionProjections']

/** Tunables live in the user's patch layer so they survive upgrades. */
export const Config = z.object({
  /** OpenSSH client configuration file to read. */
  configPath: z.string().default('~/.ssh/config'),
  /** OpenSSH binary used for connection and configuration resolution. */
  sshBinary: z.string().default('ssh'),
  /** Host aliases to hide from the picker and the model. */
  excludeHosts: z.array(z.string()).default([]),
  /** TCP connect timeout handed to OpenSSH, in seconds. */
  connectTimeoutSeconds: z.number().default(10),
  /** Timeout used when a call does not pass `timeoutMs`. */
  defaultTimeoutMs: z.number().default(120_000),
  /** Upper bound for a single `ssh_exec` call, in milliseconds. */
  maxTimeoutMs: z.number().default(600_000),
  /** Tail retained per output stream, in bytes/characters. */
  maxOutputBytes: z.number().default(131_072),
  /** Register the human `/ssh` list/switch command. */
  enableCommands: z.boolean().default(true),
  /** Reject remote commands that leave the selected SSH target set. */
  strictTarget: z.boolean().default(true),
})

/** Stable prefix for per-host human commands. */
const COMMAND_PREFIX = 'ssh-'
const LOCAL_COMMAND = 'ssh-local'
const COMMAND_SLUG_MAX = 48
const PROMPT_ORDER = 5000
const TARGET_PROJECTION_KEY = 'ssh-target'

/** Session target state: the last target-changing human command, plus a catalog revision. */
const targetStateSchema = zod.object({
  command: zod.string(),
  args: zod.string(),
  revision: zod.number(),
  /**
   * In-flight `/ssh` invocation. The target only changes once `command/done`
   * reports success, so a rejected alias (or a failed context injection) cannot
   * become the durable target. An empty `args` listing republishes the catalog
   * when it settles.
   */
  pendingRun: zod.object({
    id: zod.string(),
    args: zod.string(),
  }).optional(),
})

/** Client-visible target label and the host catalog the picker renders. */
const targetViewSchema = zod.object({
  target: zod.string(),
  kind: zod.enum(['localhost', 'host', 'unknown']),
  primary: zod.string().nullable(),
  targets: zod.array(zod.object({
    kind: zod.enum(['localhost', 'host', 'unknown']),
    name: zod.string(),
    alias: zod.string().optional(),
    address: zod.string().optional(),
  })),
  hosts: zod.array(zod.object({
    alias: zod.string(),
    address: zod.string(),
  })),
})

function warn(ctx, message) {
  try {
    ctx.logger?.warn(`ssh-hosts: ${message}`)
  } catch {
    // Logging must never fail a tool call or a reload.
  }
}

function positiveInteger(value, fallback, minimum, maximum) {
  if (!Number.isFinite(value)) return fallback
  return Math.min(maximum, Math.max(minimum, Math.floor(value)))
}

function slugify(alias) {
  const slug = alias
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return (slug.length === 0 ? 'host' : slug).slice(0, COMMAND_SLUG_MAX)
}

function selectionSummary(targets) {
  return targets.map((target) => {
    if (target.kind === 'host' && target.host !== undefined) {
      return `${target.name} (${formatHostAddress(target.host)})`
    }
    if (target.kind === 'unknown') return `${target.name} (unresolved)`
    return 'localhost'
  }).join(', ')
}

/** The primary host is the first entry of the selection; localhost otherwise. */
function primaryTargetOf(targets) {
  return targets[0] ?? { kind: 'localhost', name: 'localhost' }
}

function primaryHostLabel(targets) {
  return primaryTargetOf(targets).name
}

function settingsTargetText(targets, strict) {
  const hosts = targets.filter((target) => target.kind === 'host')
  const unresolved = targets.filter((target) => target.kind === 'unknown')
  const primary = primaryTargetOf(targets)
  if (unresolved.length > 0) {
    return `Unresolved selection ${unresolved.map((target) => `\`${target.name}\``).join(', ')}. Do not run remote commands; ask the user to fix the target selection in the target bar. localhost remains available for local tools.`
  }
  if (hosts.length === 0) {
    return strict
      ? 'Primary host is localhost (this machine, always available). Use the local tools; no SSH host is selected, so do not call `ssh_exec` or bash `ssh` until the user selects one in the target bar.'
      : 'Primary host is localhost (this machine, always available). Use the local tools; call `ssh_exec` only when the user explicitly names a remote host.'
  }
  const selected = hosts.map((target) => `\`${target.name}\` (${formatHostAddress(target.host)})`).join(', ')
  const primaryText = primary.kind === 'localhost'
    ? 'Primary host is localhost (this machine, always available).'
    : `Primary host is \`${primary.name}\` (${formatHostAddress(primary.host)}).`
  const selectionText = `Selected SSH hosts: ${selected}; localhost remains available for local tools.`
  const how = primary.kind === 'localhost'
    ? '`ssh_exec` requires an explicit `host` for one of the selected SSH hosts; the primary target is localhost via the local tools.'
    : '`ssh_exec` without `host` runs on the primary host; pass `host` explicitly to target another selected host.'
  if (!strict) {
    return `${primaryText} ${selectionText} Selected targets are not locked (strictTarget is off): ${how} Another configured alias from \`ssh_hosts\` is accepted only when the user explicitly names it. Do not reach other hosts through bash ssh, scp, rsync, or scripts.`
  }
  return `${primaryText} ${selectionText} Selected targets are binding: ${how} Do not reach unselected hosts through bash ssh, scp, rsync, or scripts. Ask the user to change the target bar first.`
}

function localhostContextText(strict) {
  const lines = [
    'The user cleared the SSH host selection. Primary host: localhost (this machine, where DSH runs, always available).',
    'Use the local tools (bash, read, write, edit) for commands about the target environment.',
  ]
  lines.push(strict
    ? 'No SSH host is selected, so ssh_exec and bash ssh are rejected until the user selects one in the target bar.'
    : 'Do not call ssh_exec unless the user explicitly asks for a remote host.')
  return lines.join('\n')
}

function selectionContextText(targets, strict) {
  const hosts = targets.filter((target) => target.kind === 'host')
  const unresolved = targets.filter((target) => target.kind === 'unknown')
  if (hosts.length === 0 && unresolved.length === 0) return localhostContextText(strict)
  const lines = []
  if (unresolved.length > 0) {
    lines.push(`The current execution target selection contains unresolved entries: ${unresolved.map((target) => `"${target.name}"`).join(', ')}.`)
  }
  if (hosts.length > 0) {
    const primary = primaryTargetOf(targets)
    const others = primary.kind === 'host'
      ? hosts.filter((target) => target.name !== primary.name)
      : hosts
    const describe = (target) => {
      const proxy = target.host.proxyJump === undefined ? '' : `, proxied through ${target.host.proxyJump}`
      return `${target.name} (${formatHostAddress(target.host)}${proxy})`
    }
    lines.push('The user switched the current execution target selection. localhost remains available for local tools (bash, read, write, edit).')
    if (primary.kind === 'localhost') {
      lines.push(
        'Primary host: localhost (this machine, always available).',
        'Selected SSH hosts:',
        ...hosts.map((target) => `- ${describe(target)}`),
      )
    } else {
      const primaryProxy = primary.host.proxyJump === undefined ? '' : `, proxied through ${primary.host.proxyJump}`
      lines.push(`Primary host: "${primary.name}" (${formatHostAddress(primary.host)}${primaryProxy}).`)
      if (others.length > 0) {
        lines.push('Other selected SSH hosts:', ...others.map((target) => `- ${describe(target)}`))
      }
    }
    if (strict) {
      lines.push(primary.kind === 'localhost'
        ? '`ssh_exec` requires an explicit `host` for one of the selected SSH hosts; unselected hosts are rejected. Use the local tools for the primary localhost target.'
        : others.length === 0
          ? `This is the only remote host the user authorized. \`ssh_exec\` without \`host\` uses the primary host "${primary.name}"; other hosts are rejected.`
          : `\`ssh_exec\` without \`host\` uses the primary host "${primary.name}"; pass \`host\` explicitly for the other selected hosts. Unselected hosts are rejected.`)
    } else {
      lines.push(primary.kind === 'localhost'
        ? '`ssh_exec` requires an explicit `host`; target locking is off, so another configured alias from `ssh_hosts` is accepted only when the user explicitly names it.'
        : `\`ssh_exec\` without \`host\` uses the primary host "${primary.name}"; target locking is off, so another configured alias from \`ssh_hosts\` is accepted only when the user explicitly names it.`)
    }
    lines.push('Commands are non-interactive (BatchMode): the host must already accept this machine\'s key and its host key must already be trusted.')
  } else {
    lines.push('Use the local tools (bash, read, write, edit) for commands about the target environment.')
  }
  return lines.join('\n')
}

function renderExecResult(value) {
  const lines = [`host: ${value.host}`]
  const prefix = value.workdir === undefined ? '' : `cd ${value.workdir} && `
  lines.push(`$ ${prefix}${value.command}`)
  if (value.stdout.length > 0) lines.push(value.stdout.replace(/\n$/, ''))
  if (value.stderr.length > 0) {
    lines.push('[stderr]', value.stderr.replace(/\n$/, ''))
  }
  if (value.spawnError !== undefined) lines.push(`[ssh could not start: ${value.spawnError}]`)
  if (value.timedOut) lines.push(`[timed out after ${Math.round(value.durationMs)}ms; the ssh client was killed]`)
  if (value.aborted) lines.push('[aborted: the tool call was cancelled]')
  if (value.exitSignal !== undefined) lines.push(`[signal: ${value.exitSignal}]`)
  if (value.exitCode !== undefined) lines.push(`[exit code: ${value.exitCode}]`)
  if (value.stdoutTruncated) lines.push(`[stdout truncated to its last ${value.stdout.length} characters]`)
  if (value.stderrTruncated) lines.push(`[stderr truncated to its last ${value.stderr.length} characters]`)
  return lines.join('\n')
}

export function apply(ctx, config = {}) {
  const settings = {
    configPath: expandHome(config.configPath ?? '~/.ssh/config'),
    sshBinary: config.sshBinary ?? 'ssh',
    excludeHosts: config.excludeHosts ?? [],
    connectTimeoutSeconds: positiveInteger(config.connectTimeoutSeconds, 10, 1, 600),
    defaultTimeoutMs: positiveInteger(config.defaultTimeoutMs, 120_000, 1_000, 86_400_000),
    maxTimeoutMs: positiveInteger(config.maxTimeoutMs, 600_000, 1_000, 86_400_000),
    maxOutputBytes: positiveInteger(config.maxOutputBytes, 131_072, 1_024, 16 * 1024 * 1024),
    enableCommands: config.enableCommands !== false,
    strictTarget: config.strictTarget !== false,
  }
  if (settings.maxTimeoutMs < settings.defaultTimeoutMs) {
    settings.maxTimeoutMs = settings.defaultTimeoutMs
  }

  const state = {
    hosts: [],
    loaded: false,
    error: undefined,
  }

  let commandContext
  let commandDisposers = []
  let disposed = false
  let refreshChain = Promise.resolve()

  function findHost(input) {
    if (typeof input !== 'string') return undefined
    const wanted = input.trim().replace(/^@/, '')
    if (wanted.length === 0) return undefined
    const exact = state.hosts.find((host) => host.alias === wanted)
    if (exact !== undefined) return exact
    const wantedSlug = slugify(wanted)
    return state.hosts.find((host) => slugify(host.alias) === wantedSlug)
  }

  /** Resolve the projected selection into one or more targets, in selection order. */
  function targetsForState(projected) {
    const command = typeof projected?.command === 'string' ? projected.command : LOCAL_COMMAND
    const args = typeof projected?.args === 'string' ? projected.args : ''
    const localhost = { kind: 'localhost', name: 'localhost' }
    if (command === LOCAL_COMMAND) {
      return [localhost]
    }
    if (command === 'ssh') {
      const tokens = splitSelectionArgs(args)
      if (tokens.length === 0) return [localhost]
      const targets = []
      const seen = new Set()
      for (const token of tokens) {
        let target
        if (token === 'localhost' || token === 'local') {
          target = localhost
        } else {
          const host = findHost(token)
          target = host === undefined
            ? { kind: 'unknown', name: token }
            : { kind: 'host', name: host.alias, host }
        }
        const key = targetKeyOf(target)
        if (seen.has(key)) continue
        seen.add(key)
        targets.push(target)
      }
      return targets
    }
    if (command.startsWith(COMMAND_PREFIX)) {
      // Historical selections used /ssh-<slug>; resolve them against the
      // current catalog so old sessions keep their target after this upgrade.
      const slug = command.slice(COMMAND_PREFIX.length)
      const host = state.hosts.find((candidate) => slugify(candidate.alias) === slug)
      return [host === undefined
        ? { kind: 'unknown', name: command }
        : { kind: 'host', name: host.alias, host }]
    }
    return [localhost]
  }

  /**
   * Single target visible to plugins that still work with one execution target:
   * the primary host (the first selected entry) or localhost.
   */
  function primaryTarget(targets) {
    return targets[0] ?? { kind: 'localhost', name: 'localhost' }
  }

  function targetForState(projected) {
    return primaryTarget(targetsForState(projected))
  }

  /** Stable identity used to compare two resolved targets across catalogs. */
  function targetKeyOf(target) {
    if (target.kind === 'host') return `host:${target.name}`
    if (target.kind === 'unknown') return `unknown:${target.name}`
    return 'localhost'
  }

  /** Public, JSON-friendly view of a resolved target for dependent plugins. */
  function describeTarget(target) {
    const described = {
      kind: target.kind,
      name: target.name,
      key: targetKeyOf(target),
    }
    if (target.kind === 'host' && target.host !== undefined) {
      described.address = formatHostAddress(target.host)
      described.alias = target.host.alias
    }
    return described
  }

  let targetProjection
  let resolveProjectionReady
  const projectionReady = new Promise((resolve) => {
    resolveProjectionReady = resolve
  })

  function readTargetState(session) {
    if (targetProjection !== undefined) {
      try {
        return targetProjection.stateOf(session)
      } catch {
        // Fall through to the registry read.
      }
    }
    try {
      return ctx.sessionProjections.stateOf(session, TARGET_PROJECTION_KEY)
    } catch {
      return undefined
    }
  }

  // Durable selection: every target-changing human command is folded from the
  // session log, so the target survives reloads, resumes, and multiple clients.
  // Registration starts after the catalog load, but apply itself stays
  // synchronous so an HMR replacement never leaves the tools unregistered while
  // an asynchronous projection registration is still settling.
  async function initializeTargetProjection() {
    // `refreshChain` is seeded with the initial catalog load so tools and the
    // `sshExecution` service never observe the empty pre-load catalog.
    await refreshChain
    if (disposed || targetProjection !== undefined) {
      resolveProjectionReady()
      return
    }
    try {
      targetProjection = await ctx.sessionProjections.register({
        key: TARGET_PROJECTION_KEY,
        stateSchema: targetStateSchema,
        stateVersion: 2,
        init: () => ({ command: LOCAL_COMMAND, args: '', revision: 0 }),
        apply: (previous, event) => {
          // `command/run` is appended before the handler runs; commit only after
          // `command/done` reports success. A rejected alias or a failed context
          // injection therefore cannot become the durable target.
          if (event.type === 'command/done') {
            const pending = previous.pendingRun
            if (pending === undefined || pending.id !== event.data.commandId) return previous
            if (pending.args.length === 0) {
              // A listing refreshes the catalog inside its handler; bumping the
              // revision now recomputes the view against the fresh hosts.
              return { ...previous, pendingRun: undefined, revision: previous.revision + 1 }
            }
            if (event.data.kind !== 'success') return { ...previous, pendingRun: undefined }
            if (previous.command === 'ssh' && previous.args === pending.args) {
              return { ...previous, pendingRun: undefined }
            }
            return { command: 'ssh', args: pending.args, revision: previous.revision, pendingRun: undefined }
          }
          if (event.type !== 'command/run') return previous
          const name = event.data.name
          if (name === 'ssh') {
            const args = (event.data.args ?? '').trim()
            return {
              ...previous,
              pendingRun: { id: event.data.commandId, args },
            }
          }
          if (name === LOCAL_COMMAND) {
            return previous.command === LOCAL_COMMAND && previous.args === ''
              ? previous
              : { command: LOCAL_COMMAND, args: '', revision: previous.revision }
          }
          if (name.startsWith(COMMAND_PREFIX)) {
            return previous.command === name
              ? previous
              : { command: name, args: '', revision: previous.revision }
          }
          return previous
        },
        wire: {
          viewSchema: targetViewSchema,
          view: (projected) => {
            const targets = targetsForState(projected)
            const target = primaryTarget(targets)
            const primary = primaryTargetOf(targets)
            return {
              target: target.name,
              kind: target.kind,
              primary: primary.name,
              targets: targets.map((entry) => {
                const described = describeTarget(entry)
                return {
                  kind: described.kind,
                  name: described.name,
                  ...described.alias === undefined ? {} : { alias: described.alias },
                  ...described.address === undefined ? {} : { address: described.address },
                }
              }),
              hosts: state.hosts.map((host) => ({ alias: host.alias, address: formatHostAddress(host) })),
            }
          },
          summary: true,
        },
      })
    } catch (error) {
      // A reload can race the old registration's disposal. Keep the tools and
      // the prompt working; the old projection (if still alive) keeps serving
      // the client and `stateOf` below reads it when the key is available.
      warn(ctx, `could not register target projection: ${String(error)}`)
    } finally {
      // The environment selector waits for this, then registers its own
      // projection. A failed registration must not leave that waiter hanging.
      resolveProjectionReady()
    }
  }

  function disposeCommands() {
    for (const dispose of commandDisposers) {
      try { dispose() } catch { /* already gone */ }
    }
    commandDisposers = []
  }

  function registerHostCommands() {
    disposeCommands()
    if (disposed || !settings.enableCommands || commandContext === undefined) return

    try {
      commandDisposers.push(commandContext.commands.register({
        name: 'ssh',
        description: 'List SSH hosts, or set the current execution target selection',
        input: { hint: '[host ... | localhost]' },
        handler: async ({ agent, rawInput }) => {
          const input = rawInput.trim().replace(/^@/, '')
          // Every invocation rereads the config: a switch must not use a host that
          // was removed, and the picker's catalog is refreshed by the same call.
          await requestRefresh()
          if (input.length === 0) {
            const targets = targetsForState(readTargetState(agent.session))
            if (state.error !== undefined) {
              return {
                kind: 'error',
                text: `Could not read ${settings.configPath}: ${state.error}`,
              }
            }
            return {
              kind: 'success',
              text: state.hosts.length === 0
                ? `No SSH hosts were found in ${settings.configPath}. Current targets: ${selectionSummary(targets)}. Primary host: ${primaryHostLabel(targets)}.`
                : `Current targets: ${selectionSummary(targets)}\nPrimary host: ${primaryHostLabel(targets)}\n\nSSH hosts from ${settings.configPath}:\n${formatHostTable(state.hosts)}\n\nUse /ssh <primary> [<host> ...] to select hosts; the first entry (localhost or a host) is the primary host. /ssh localhost clears the SSH host selection and makes localhost primary.`,
            }
          }
          const tokens = splitSelectionArgs(input)
          const needsCatalog = tokens.some((token) => token !== 'localhost' && token !== 'local')
          if (needsCatalog && state.error !== undefined) {
            return {
              kind: 'error',
              text: `Could not read ${settings.configPath}: ${state.error}`,
            }
          }
          const targets = []
          const seen = new Set()
          for (const token of tokens) {
            let target
            if (token === 'localhost' || token === 'local') {
              target = { kind: 'localhost', name: 'localhost' }
            } else {
              const host = findHost(token)
              if (host === undefined) {
                return {
                  kind: 'error',
                  text: `Unknown SSH host "${token}". Available: ${state.hosts.map((candidate) => candidate.alias).join(', ') || '(none)'}.`,
                }
              }
              target = { kind: 'host', name: host.alias, host }
            }
            const key = targetKeyOf(target)
            if (seen.has(key)) continue
            seen.add(key)
            targets.push(target)
          }
          if (targets.length === 0) {
            return { kind: 'error', text: 'No target was selected.' }
          }
          return switchToTargets(agent, targets)
        },
      }))
    } catch (error) {
      warn(ctx, `could not register /ssh: ${String(error)}`)
    }
  }

  function switchToTargets(agent, targets) {
    try {
      agent.inject(createUserMessage({
        content: [{ type: 'text', text: selectionContextText(targets, settings.strictTarget) }],
        source: { kind: 'user' },
      }))
    } catch (error) {
      return {
        kind: 'error',
        text: `Could not switch execution target: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
    const primary = primaryTargetOf(targets)
    const label = targets.filter((target) => target.kind === 'host').length === 1 ? 'Current target' : 'Current targets'
    if (primary.kind === 'localhost' && targets.every((target) => target.kind !== 'host')) {
      return {
        kind: 'success',
        text: 'Current target: localhost (always available). Primary host: localhost. No SSH host is selected. The Agent will use local tools with your next message.',
      }
    }
    if (primary.kind === 'localhost') {
      return {
        kind: 'success',
        text: `${label}: ${selectionSummary(targets)}. Primary host: localhost (always available). The Agent will use local tools as the default; selected SSH hosts remain available via an explicit host.`,
      }
    }
    return {
      kind: 'success',
      text: `${label}: ${selectionSummary(targets)}. Primary host: ${primary.name}. The Agent will use it as the default with your next message; localhost remains available.`,
    }
  }

  async function refresh() {
    try {
      const hosts = await loadSshHosts({
        configPath: settings.configPath,
        sshBinary: settings.sshBinary,
        excludeHosts: settings.excludeHosts,
        resolveTimeoutMs: 4_000,
      })
      if (disposed) return
      state.hosts = hosts
      state.loaded = true
      state.error = undefined
    } catch (error) {
      if (disposed) return
      state.loaded = true
      state.error = error instanceof Error ? error.message : String(error)
      warn(ctx, `could not read ${settings.configPath}: ${state.error}`)
    }
  }

  function requestRefresh() {
    refreshChain = refreshChain
      .then(() => refresh())
      .catch((error) => {
        warn(ctx, `refresh failed: ${String(error)}`)
      })
    return refreshChain
  }

  ctx.effect(() => () => {
    disposed = true
    disposeCommands()
  }, 'ssh-hosts: registration lifetime')

  // Model-facing tools. They read the live catalog, so a config edit is
  // reflected by the next call without re-registering a schema.
  ctx.tools.register(defineTool({
    name: 'ssh_hosts',
    description: [
      'List the SSH hosts defined in the user\'s ~/.ssh/config.',
      'The first lines show the current execution target selection and the primary host.',
      'Each entry shows the alias, the effective user@hostname:port resolved by OpenSSH, and an optional ProxyJump host.',
      'Use the returned alias verbatim as the host argument of ssh_exec. The file is re-read on each call.',
    ].join(' '),
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(_args, exec) {
      if (exec.signal.aborted) throw new Error('ssh_hosts was cancelled')
      // Listings are rare; reread the config so a host added since the last
      // watcher tick is visible to the model immediately.
      await requestRefresh()
      const targets = targetsForState(readTargetState(exec.agent?.session))
      const selected = `Current targets: ${selectionSummary(targets)}\nPrimary host: ${primaryHostLabel(targets)}`
      const table = formatHostTable(state.hosts)
      if (state.error !== undefined) return `Could not fully read ${settings.configPath}: ${state.error}\n\n${selected}\n\n${table}`
      if (state.hosts.length === 0) return `No SSH hosts were found in ${settings.configPath}. ${selected}.`
      return `${selected}\n\n${table}`
    },
    presentCall: () => ({ card: 'generic', title: 'List SSH hosts', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'ssh_exec',
    description: [
      'Run a shell command on a remote host defined in the user\'s ~/.ssh/config, through the system OpenSSH client.',
      'Remote hosts are limited to the user\'s current target selection in the target bar. The primary host is the first selected entry and may be localhost or an SSH host. When the primary host is an SSH host, omitting host runs on it; when the primary host is localhost, pass host explicitly for one of the selected SSH hosts. A host that is not selected is rejected until the user changes the selection. localhost is always available through the local tools.',
      'Pass the exact alias returned by ssh_hosts. Execution is non-interactive (BatchMode): the host must already trust this machine\'s key, and an unknown host key fails instead of prompting.',
      'stdout and stderr are returned with the exit code; a non-zero exit is a normal result to interpret, not a tool failure.',
      'Set workdir to enter a remote directory first; leading ~ and ~/ are expanded on the remote side. Commands run in a fresh remote shell, so use workdir instead of relying on a previous cd.',
      'Long output is truncated to its tail. The timeout kills the local ssh client; the remote process may keep running.',
    ].join(' '),
    parameters: {
      host: {
        type: 'string',
        description: 'Exact SSH host alias from ssh_hosts, for example "gpu-pro6000". Omit it to use the primary host when that host is an SSH host; if the primary host is localhost, pass a selected host explicitly. Only selected hosts are accepted.',
      },
      command: {
        type: 'string',
        required: true,
        description: 'Shell command to execute on the remote host.',
      },
      workdir: {
        type: 'string',
        description: 'Remote directory to enter before running the command.',
      },
      timeoutMs: {
        type: 'number',
        description: `Milliseconds before the local ssh client is killed. Defaults to ${settings.defaultTimeoutMs}; at most ${settings.maxTimeoutMs}.`,
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          host: { type: 'string', required: true },
          command: { type: 'string', required: true },
          workdir: { type: 'string' },
          stdout: { type: 'string', required: true },
          stderr: { type: 'string', required: true },
          exitCode: { type: 'integer' },
          exitSignal: { type: 'string' },
          timedOut: { type: 'boolean', required: true },
          aborted: { type: 'boolean', required: true },
          spawnError: { type: 'string' },
          durationMs: { type: 'number', required: true },
          stdoutTruncated: { type: 'boolean', required: true },
          stderrTruncated: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderExecResult(value) }],
    },
    async execute(args, exec) {
      await refreshChain
      const targets = targetsForState(readTargetState(exec.agent?.session))
      const selectedHosts = targets.filter((target) => target.kind === 'host')
      const unresolved = targets.filter((target) => target.kind === 'unknown')
      let requested = String(args.host ?? '').trim().replace(/^@/, '')
      if (settings.strictTarget && unresolved.length > 0) {
        throw new Error(
          `The current target selection includes unresolved entries (${unresolved.map((target) => target.name).join(', ')}). Ask the user to choose valid targets in the target bar before running remote commands.`,
        )
      }
      if (requested.length === 0) {
        const primary = primaryTarget(targets)
        if (primary.kind === 'host') {
          requested = primary.name
        } else if (primary.kind === 'unknown') {
          throw new Error(
            `The primary host "${primary.name}" is not defined in ${settings.configPath}; pass host explicitly or ask the user to fix the target selection.`,
          )
        } else if (selectedHosts.length > 0) {
          throw new Error(
            `The primary host is localhost (this machine); pass host explicitly to run on one of the selected SSH hosts (${selectedHosts.map((target) => target.name).join(', ')}).`,
          )
        } else {
          throw new Error(settings.strictTarget
            ? 'ssh_exec requires a host: no SSH host is selected in the target bar. Ask the user to select one first.'
            : 'ssh_exec requires a host when the current execution target is not an SSH host')
        }
      }
      const host = findHost(requested)
      if (host === undefined) {
        const available = state.hosts.map((candidate) => candidate.alias).join(', ')
        throw new Error(`unknown SSH host "${requested}". Available hosts: ${available || '(none — check ~/.ssh/config)'}`)
      }
      if (settings.strictTarget && !selectedHosts.some((target) => target.name === host.alias)) {
        const selected = selectionSummary(targets)
        throw new Error(
          `The current target selection is ${selected || 'localhost'}; ssh_exec is limited to those targets and will not run on "${host.alias}". Ask the user to select "${host.alias}" in the target bar (or run /ssh ${host.alias}) first.`,
        )
      }
      if (args.command.trim().length === 0) {
        throw new Error('ssh_exec command must be a non-empty string')
      }
      const timeoutMs = positiveInteger(args.timeoutMs, settings.defaultTimeoutMs, 1_000, settings.maxTimeoutMs)
      const result = await runRemoteCommand({
        sshBinary: settings.sshBinary,
        configPath: settings.configPath,
        alias: host.alias,
        command: args.command,
        workdir: args.workdir,
        timeoutMs,
        connectTimeoutSeconds: settings.connectTimeoutSeconds,
        maxOutputBytes: settings.maxOutputBytes,
        signal: exec.signal,
      })
      return {
        host: host.alias,
        command: args.command,
        ...args.workdir === undefined ? {} : { workdir: args.workdir },
        stdout: result.stdout,
        stderr: result.stderr,
        ...result.exitCode === undefined ? {} : { exitCode: result.exitCode },
        ...result.exitSignal === undefined ? {} : { exitSignal: result.exitSignal },
        timedOut: result.timedOut,
        aborted: result.aborted,
        ...result.spawnError === undefined ? {} : { spawnError: result.spawnError },
        durationMs: result.durationMs,
        stdoutTruncated: result.stdoutTruncated,
        stderrTruncated: result.stderrTruncated,
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: args.host === undefined || args.host === '' ? 'ssh_exec (primary host)' : `ssh_exec ${args.host}`,
      kind: 'execute',
      rawInput: args.command,
    }),
  }))

  // The selected target set is binding, not just a hint. The ssh_exec tool
  // enforces the set itself; raw `ssh` calls through the bash tool are rejected
  // here too. The system prompt asks the model not to hide ssh calls in scripts.
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (!settings.strictTarget || exec.name !== 'bash') return next()
    const session = exec.agent?.session
    if (session === undefined) return next()
    if (!state.loaded) await refreshChain
    const targets = targetsForState(readTargetState(session))
    const allowedHosts = new Set(
      targets.filter((target) => target.kind === 'host').map((target) => target.name),
    )
    const args = exec.arguments
    const command = args !== null && typeof args === 'object' && typeof args.command === 'string'
      ? args.command
      : undefined
    if (command === undefined) return next()
    const foreign = findForeignBashSshHosts(
      command,
      allowedHosts,
      (alias) => findHost(alias)?.alias ?? alias,
    )
    if (foreign === undefined) return next()
    const selected = selectionSummary(targets)
    return {
      kind: 'deny',
      reason: `The current target selection is "${selected}". Refusing a bash command that invokes ssh for "${foreign}" because it is not a selected target. Select it in the target bar and use ssh_exec, or ask the user to change the selection.`,
    }
  })

  ctx.systemPrompt.section({
    name: 'ssh:target',
    order: PROMPT_ORDER,
    interpolate: false,
    text: (promptContext) => {
      const agent = promptContext?.agent
      const lines = ['## Execution target', '']
      if (!state.loaded) {
        lines.push(
          'The SSH host catalog is still loading.',
          'Call `ssh_hosts` to load the current host list before running remote commands.',
        )
        return lines.join('\n')
      }
      const projected = agent === undefined ? undefined : readTargetState(agent.session)
      const targets = targetsForState(projected)
      const hosts = targets.filter((target) => target.kind === 'host')
      const unresolved = targets.filter((target) => target.kind === 'unknown')
      const primary = primaryTargetOf(targets)
      if (unresolved.length > 0) {
        lines.push(
          `Current targets include unresolved entries: ${unresolved.map((target) => `\`${target.name}\``).join(', ')}.`,
          'Do not run remote commands against them; ask the user to fix the selection in the target bar.',
        )
      }
      if (hosts.length > 0) {
        lines.push(
          `Selected SSH hosts: **${hosts.map((target) => target.name).join('**, **')}**. localhost is always available for local tools.`,
          primary.kind === 'localhost'
            ? 'Primary host: **localhost** — this machine, always available.'
            : `Primary host: **${primary.name}** — ${formatHostAddress(primary.host)}.`,
          primary.kind === 'localhost'
            ? 'Use the local tools for primary-target commands; `ssh_exec` requires an explicit `host` for one of the selected SSH hosts.'
            : '`ssh_exec` without `host` runs on the primary host; pass `host` explicitly to target another selected host.',
          hosts.length === 1
            ? 'This target is binding: a host outside the selection is rejected.'
            : 'These targets are binding: only selected SSH hosts are accepted; a host outside the selection is rejected.',
          'Do not use bash `ssh`, `scp`, `rsync`, or script files to reach an unselected host.',
          'Local tools (bash, read, write, edit) always operate on localhost.',
          settings.strictTarget
            ? 'The user can multi-select hosts and change the primary host in the target bar; if the desired host is not selected, ask them to change the selection (or run `/ssh <host>`).'
            : 'Target locking is disabled (strictTarget=false): an unselected configured host is accepted only when the user explicitly names it.',
        )
      } else {
        lines.push(
          'Primary host: **localhost** — this machine, always available.',
          'Use the local tools (bash, read, write, edit) for commands about the target environment.',
          settings.strictTarget
            ? 'No SSH host is selected: `ssh_exec` and bash `ssh` are rejected until the user selects one in the target bar.'
            : 'Do not call `ssh_exec` unless the user explicitly asks for a remote host.',
        )
      }

      if (state.hosts.length > 0) {
        lines.push(
          '',
          '### SSH hosts',
          '',
          `The user's ${settings.configPath} defines these SSH hosts:`,
          formatHostTable(state.hosts),
          '',
          'Use `ssh_exec` with an exact alias from the current target selection; use `ssh_hosts` to list the catalog, current selection, and primary host again.',
          'Only configured aliases are accepted. Execution is non-interactive, so a host must already trust this machine\'s key and have an accepted host key.',
          'When the user changes the target selection, a user message names the new selection: follow it until the user changes it.',
        )
      } else {
        lines.push('', `No SSH hosts were found in ${settings.configPath}.`)
      }
      return lines.join('\n')
    },
  })

  ctx.inject(['commands'], (commandsCtx) => {
    commandContext = commandsCtx
    registerHostCommands()
    return () => {
      commandContext = undefined
      disposeCommands()
    }
  })

  ctx.effect(() => {
    let watcher
    let timer
    try {
      watcher = watch(dirname(settings.configPath), { persistent: false }, (_event, filename) => {
        if (filename !== null && filename !== undefined && String(filename) !== basename(settings.configPath)) return
        if (timer !== undefined) clearTimeout(timer)
        timer = setTimeout(() => {
          timer = undefined
          requestRefresh()
        }, 500)
      })
      watcher.on('error', (error) => warn(ctx, `config watcher: ${String(error)}`))
    } catch (error) {
      warn(ctx, `could not watch ${settings.configPath}: ${String(error)}`)
    }
    return () => {
      if (timer !== undefined) clearTimeout(timer)
      try { watcher?.close() } catch { /* already closed */ }
    }
  }, 'ssh-hosts: config watcher')

  // Seed the shared chain before publishing the service: tools, `sshExecution`
  // callers, and the projection registration all wait for the first catalog.
  refreshChain = refresh().catch((error) => {
    warn(ctx, `refresh failed: ${String(error)}`)
  })

  // Dependent plugins (for example the Python environment selector) need the
  // same target resolution and the same non-interactive execution path without
  // re-reading ~/.ssh/config or duplicating the ssh argument policy.
  ctx.provide('sshExecution', {
    /** Resolves once the host catalog and the target projection are ready. */
    ready: () => Promise.all([refreshChain, projectionReady]),
    /** Current host catalog as plain objects. */
    hosts: () => state.hosts.map((host) => ({ ...host })),
    /** Resolve one alias exactly as the target bar and ssh_exec do. */
    findHost: (alias) => findHost(alias),
    /** Resolve a projected `command`/`args` pair to its primary target. */
    resolveState: (projected) => describeTarget(targetForState(projected)),
    /** Resolve every target in a projected `command`/`args` selection. */
    resolveStateAll: (projected) => targetsForState(projected).map((target) => describeTarget(target)),
    /** Resolve the current session's primary target. */
    resolveSession: (session) => describeTarget(targetForState(readTargetState(session))),
    /** Resolve every target in the current session's selection. */
    resolveSessionAll: (session) => targetsForState(readTargetState(session)).map((target) => describeTarget(target)),
    /** Stable identity for comparing targets from different commands. */
    keyOf: (target) => targetKeyOf(target),
    /**
     * Run one command on a resolved target. `target` may be the object returned
     * by resolveState/resolveSession, or `host` may name an alias (or
     * `localhost`). Localhost uses the local shell; a host uses OpenSSH with the
     * same BatchMode/ConnectTimeout policy as ssh_exec.
     */
    async run(options = {}) {
      await refreshChain
      const command = typeof options.command === 'string' ? options.command : ''
      if (command.trim().length === 0) {
        throw new Error('target command must be a non-empty string')
      }
      const timeoutMs = positiveInteger(options.timeoutMs, settings.defaultTimeoutMs, 1_000, settings.maxTimeoutMs)
      const maxOutputBytes = positiveInteger(options.maxOutputBytes, settings.maxOutputBytes, 1_024, 16 * 1024 * 1024)
      let target = options.target

      if (target === undefined) {
        const alias = typeof options.host === 'string' ? options.host.trim().replace(/^@/, '') : ''
        if (alias.length === 0 || alias === 'localhost' || alias === 'local') {
          target = { kind: 'localhost', name: 'localhost' }
        } else {
          const host = state.hosts.find((candidate) => candidate.alias === alias)
          if (host === undefined) {
            const available = state.hosts.map((candidate) => candidate.alias).join(', ')
            throw new Error(`unknown SSH host "${alias}". Available hosts: ${available || '(none — check ~/.ssh/config)'}`)
          }
          target = { kind: 'host', name: host.alias, host }
        }
      }

      if (target.kind === 'host') {
        const host = state.hosts.find((candidate) => candidate.alias === target.name) ?? target.host
        if (host === undefined) {
          throw new Error(`unknown SSH host "${target.name}"`)
        }
        return runRemoteCommand({
          sshBinary: settings.sshBinary,
          configPath: settings.configPath,
          alias: host.alias,
          command,
          workdir: options.workdir,
          timeoutMs,
          connectTimeoutSeconds: settings.connectTimeoutSeconds,
          maxOutputBytes,
          signal: options.signal,
        })
      }
      if (target.kind === 'localhost') {
        return runLocalCommand({
          command,
          workdir: options.workdir,
          timeoutMs,
          maxOutputBytes,
          signal: options.signal,
        })
      }
      throw new Error(`cannot run commands on unresolved target "${target.name}"`)
    },
  })

  // Re-assert the execution target on every user turn so a long run or a
  // compaction cannot lose it.
  ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || !hasUserMessage(messages)) return decision
    try {
      await refreshChain
      const targets = targetsForState(readTargetState(agent.session))
      return {
        ...decision,
        messages: withSettingsSection(decision.messages, {
          name: 'Execution target',
          text: settingsTargetText(targets, settings.strictTarget),
        }),
      }
    } catch (error) {
      warn(ctx, `settings reminder failed: ${String(error)}`)
      return decision
    }
  })

  void initializeTargetProjection()
}
