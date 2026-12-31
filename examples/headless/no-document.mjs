import assert from 'node:assert/strict'

function check() {
  assert.equal(typeof document, 'undefined')
}

check()
process.on('exit', check)
