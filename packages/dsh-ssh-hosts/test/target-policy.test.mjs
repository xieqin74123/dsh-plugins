import assert from 'node:assert/strict'
import test from 'node:test'

import {
  findBashSshHosts,
  findForeignBashSshHosts,
  splitSelectionArgs,
  sshDestinationHost,
} from '../lib/target-policy.js'

test('finds direct ssh invocations in command position', () => {
  assert.deepEqual(findBashSshHosts('ssh -o BatchMode=yes ly-pc hostname'), ['ly-pc'])
  assert.deepEqual(findBashSshHosts('sleep 5; ssh -p 2222 user@spark uptime'), ['spark'])
  assert.deepEqual(findBashSshHosts('cd /tmp && ssh -- ly-pc uptime'), ['ly-pc'])
  assert.deepEqual(findBashSshHosts('X=1 ssh spark uptime'), ['spark'])
  assert.deepEqual(findBashSshHosts('ssh -J jump-host -vvv spark uptime'), ['spark'])
  assert.deepEqual(findBashSshHosts('sudo ssh -p 2222 ly-pc uptime'), ['ly-pc'])
  assert.deepEqual(
    findBashSshHosts('cd /tmp\nssh ly-pc uptime\nls'),
    ['ly-pc'],
  )
})

test('ignores quoted text, comments, redirects, and the remote command of an outer ssh', () => {
  assert.deepEqual(findBashSshHosts('echo "ssh ly-pc" && grep -n ssh ~/.ssh/config'), [])
  assert.deepEqual(findBashSshHosts('ssh spark "ssh ly-pc hostname"'), ['spark'])
  assert.deepEqual(findBashSshHosts('echo hi > ssh'), [])
  assert.deepEqual(findBashSshHosts('ssh ly-pc # ssh spark'), ['ly-pc'])
  assert.deepEqual(findBashSshHosts('# ssh spark\nssh ly-pc uptime'), ['ly-pc'])
})

test('leaves unresolved hosts and data-only inputs alone', () => {
  assert.deepEqual(findBashSshHosts('ssh $HOST uptime'), [])
  assert.deepEqual(findBashSshHosts('ssh "$HOST" uptime'), [])
  assert.deepEqual(findBashSshHosts('ssh -p 2222 "$HOST" uptime'), [])
  assert.deepEqual(findBashSshHosts('ssh -p "$PORT" ly-pc uptime'), ['ly-pc'])
  assert.deepEqual(findBashSshHosts("cat > script.sh <<'EOF'\nssh ly-pc\nEOF"), [])
  assert.deepEqual(findBashSshHosts('python3 - <<PY\nprint("ssh spark")\nPY'), [])
  assert.deepEqual(findBashSshHosts('ssh -G ly-pc'), [])
  assert.deepEqual(findBashSshHosts('ssh ssh://user@spark uptime'), ['spark'])
})

test('destination parsing normalizes the host portion', () => {
  assert.equal(sshDestinationHost('user@ly-pc'), 'ly-pc')
  assert.equal(sshDestinationHost('ssh://user@spark:2222/work'), 'spark')
  assert.equal(sshDestinationHost('$HOST'), undefined)
  assert.equal(sshDestinationHost('*'), undefined)
  assert.equal(sshDestinationHost('-o'), undefined)
})

test('splits multi-target selection arguments', () => {
  assert.deepEqual(splitSelectionArgs('ly-pc spark'), ['ly-pc', 'spark'])
  assert.deepEqual(splitSelectionArgs('ly-pc,spark'), ['ly-pc', 'spark'])
  assert.deepEqual(splitSelectionArgs('  ly-pc   spark  '), ['ly-pc', 'spark'])
  assert.deepEqual(splitSelectionArgs(''), [])
  assert.deepEqual(splitSelectionArgs(undefined), [])
})

test('finds the first bash ssh destination outside the selection', () => {
  assert.equal(findForeignBashSshHosts('ssh ly-pc uptime', ['spark']), 'ly-pc')
  assert.equal(findForeignBashSshHosts('ssh -J jump-host spark uptime', ['spark']), undefined)
  assert.equal(findForeignBashSshHosts('ssh a; ssh b', ['a']), 'b')
  assert.equal(findForeignBashSshHosts('ssh a; ssh b', ['a', 'b']), undefined)
  assert.equal(findForeignBashSshHosts('echo hi', []), undefined)
  assert.equal(
    findForeignBashSshHosts('ssh old-slug', ['real'], (alias) => (alias === 'old-slug' ? 'real' : alias)),
    undefined,
  )
  assert.equal(findForeignBashSshHosts('ssh old-slug', ['other'], (alias) => (alias === 'old-slug' ? 'real' : alias)), 'old-slug')
})
