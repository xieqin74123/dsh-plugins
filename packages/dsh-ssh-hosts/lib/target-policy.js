/**
 * Pure helpers for enforcing the selected execution target on raw shell
 * commands. The Cordis side remains in index.js; keeping the shell scan here
 * makes the policy testable with plain Node.
 */

/** OpenSSH short options that consume the following word as their argument. */
const SSH_OPTIONS_WITH_ARGUMENT = new Set([
  'B', 'b', 'c', 'D', 'E', 'e', 'F', 'I', 'i', 'J', 'L', 'l',
  'm', 'O', 'o', 'p', 'Q', 'R', 'S', 'W', 'w',
])

/** Words that introduce a command rather than name one. */
const COMMAND_PREFIXES = new Set([
  'if', 'then', 'do', 'else', 'elif', 'while', 'until', '!', 'time', '{',
  'command', 'exec', 'nohup', 'setsid', 'env', 'sudo',
])

function isAssignment(word) {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)
}

/**
 * Split a shell command into words and the operators that separate commands.
 * Returns null for inputs whose quoting or here-documents cannot be safely
 * classified; callers then leave the command alone rather than guess.
 */
function tokenizeShell(input) {
  const tokens = []
  let word = ''
  let started = false
  let i = 0

  const flush = () => {
    if (!started) return
    tokens.push({ type: 'word', value: word })
    word = ''
    started = false
  }

  while (i < input.length) {
    const character = input[i]

    if (character === ' ' || character === '\t' || character === '\r') {
      flush()
      i += 1
      continue
    }
    if (character === '\n') {
      flush()
      tokens.push({ type: 'op', value: '\n' })
      i += 1
      continue
    }
    if (character === '\\') {
      if (input[i + 1] === '\n') {
        i += 2
        continue
      }
      if (i + 1 < input.length) {
        word += input[i + 1]
        started = true
      }
      i += 2
      continue
    }
    if (character === "'") {
      started = true
      i += 1
      const end = input.indexOf("'", i)
      if (end < 0) return null
      word += input.slice(i, end)
      i = end + 1
      continue
    }
    if (character === '"') {
      started = true
      i += 1
      let closed = false
      while (i < input.length) {
        const current = input[i]
        if (current === '"') {
          closed = true
          i += 1
          break
        }
        if (current === '\\' && i + 1 < input.length) {
          const next = input[i + 1]
          if (next === '"' || next === '\\' || next === '$' || next === '`') {
            word += next
          } else if (next !== '\n') {
            word += `\\${next}`
          }
          i += 2
          continue
        }
        word += current
        i += 1
      }
      if (!closed) return null
      continue
    }
    if (character === '#' && !started) {
      while (i < input.length && input[i] !== '\n') i += 1
      continue
    }

    const rest = input.slice(i)
    const operator = ['<<<', '&&', '||', ';;', '<<', '>>', ';', '&', '|', '(', ')', '<', '>']
      .find((candidate) => rest.startsWith(candidate))
    if (operator !== undefined) {
      flush()
      // Reading here-document or here-string data as shell commands produces
      // false positives; skip policy for the whole command in that case.
      if (operator === '<<<' || operator === '<<') return null
      tokens.push({ type: 'op', value: operator })
      i += operator.length
      continue
    }

    word += character
    started = true
    i += 1
  }

  flush()
  return tokens
}

/** Extract the host portion of one ssh destination token. */
export function sshDestinationHost(value) {
  let text = String(value ?? '').trim()
  if (text.length === 0) return undefined
  if (/^ssh:\/\//i.test(text)) {
    try {
      return new URL(text).hostname || undefined
    } catch {
      return undefined
    }
  }
  const at = text.lastIndexOf('@')
  if (at >= 0) text = text.slice(at + 1)
  if (text.length === 0 || text === '-' || text.startsWith('-')) return undefined
  // Shell expansions, bracket globs, and URLs are not literal host aliases.
  if (/[$`*?[\]{}()<>|&;]/.test(text)) return undefined
  return text
}

/** Whether this option token consumes the next word as its value. */
function optionConsumesNext(token) {
  if (!token.startsWith('-') || token.startsWith('--')) return false
  for (let index = 1; index < token.length; index += 1) {
    const option = token[index]
    if (SSH_OPTIONS_WITH_ARGUMENT.has(option)) {
      return index === token.length - 1
    }
  }
  return false
}

/** Read the destination of an `ssh` command starting after the command name. */
function readSshDestination(tokens, start) {
  let index = start
  let noConnection = false
  while (index < tokens.length) {
    const token = tokens[index]
    if (token.type !== 'word') return undefined
    const value = token.value
    if (value === '--') {
      index += 1
      break
    }
    if (value === '-G') noConnection = true
    if (value.startsWith('-') && value.length > 1) {
      index += optionConsumesNext(value) ? 2 : 1
      continue
    }
    break
  }
  if (noConnection) return { host: undefined }
  const destination = tokens[index]
  if (destination?.type !== 'word') return { host: undefined }
  return { host: sshDestinationHost(destination.value) }
}

/**
 * Find SSH destinations that a bash tool call would use. Only command-position
 * `ssh` words count, so quoted text, grep patterns, and the remote command of
 * an outer ssh invocation are not misread as local SSH calls.
 *
 * @param {string} command
 * @returns {string[]} destination aliases in command order
 */
export function findBashSshHosts(command) {
  if (typeof command !== 'string' || command.trim().length === 0) return []
  const tokens = tokenizeShell(command)
  if (tokens === null) return []

  const hosts = []
  let atCommandStart = true
  let redirectTarget = false

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]

    if (token.type === 'op') {
      if (token.value === '>' || token.value === '>>' || token.value === '<') {
        redirectTarget = true
      } else if (token.value === ')') {
        atCommandStart = false
        redirectTarget = false
      } else {
        atCommandStart = true
        redirectTarget = false
      }
      continue
    }
    if (redirectTarget) {
      redirectTarget = false
      continue
    }
    if (!atCommandStart) continue

    const word = token.value
    if (word.length === 0) continue
    if (isAssignment(word) || COMMAND_PREFIXES.has(word)) continue
    if (word.startsWith('-')) continue

    if (word === 'ssh' || word.endsWith('/ssh')) {
      const parsed = readSshDestination(tokens, index + 1)
      if (parsed?.host !== undefined) hosts.push(parsed.host)
      atCommandStart = false
      continue
    }

    atCommandStart = false
  }

  return hosts
}

/**
 * Split the argument text of a `/ssh` selection command into target tokens.
 * Whitespace and commas both separate tokens; an empty result means localhost.
 *
 * @param {string} args
 * @returns {string[]}
 */
export function splitSelectionArgs(args) {
  return String(args ?? '')
    .trim()
    .split(/[\s,]+/)
    .filter((token) => token.length > 0)
}

/**
 * Find the first SSH destination in a bash command that the current selection
 * does not allow. `canonicalize` maps historical aliases to catalog aliases.
 *
 * @param {string} command
 * @param {Iterable<string>} allowedHosts
 * @param {(alias: string) => string} [canonicalize]
 * @returns {string | undefined}
 */
export function findForeignBashSshHosts(command, allowedHosts, canonicalize = (alias) => alias) {
  const allowed = new Set(allowedHosts)
  return findBashSshHosts(command).find((alias) => !allowed.has(canonicalize(alias)))
}
