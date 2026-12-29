/*
  Unit tests for the msg-pqkey command.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'

// Local libraries
import MsgPqKey from '../../../src/commands/msg-pqkey.js'

const ADDR = 'bitcoincash:qzzchl3xlcmmctk36e8dla4ltpr3ef6dsyxm06e8l5'

// Deterministic 1184-byte fixture (NOT a real key).
const EK_B64 = Buffer.alloc(1184, 3).toString('base64')

describe('#msg-pqkey', () => {
  let uut
  let sandbox
  let tmpDir
  let cacheFile
  let previousEnv

  beforeEach(async () => {
    sandbox = sinon.createSandbox()
    uut = new MsgPqKey()

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-pqkey-'))
    cacheFile = path.join(tmpDir, 'pq-keys.json')

    previousEnv = process.env.PQ_KEYS_FILE
    process.env.PQ_KEYS_FILE = cacheFile
  })

  afterEach(async () => {
    sandbox.restore()

    if (previousEnv === undefined) delete process.env.PQ_KEYS_FILE
    else process.env.PQ_KEYS_FILE = previousEnv

    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('should add a key with --addr and --key', async () => {
    const logStub = sandbox.stub(console, 'log')

    const result = await uut.run({ addr: ADDR, key: EK_B64 })

    assert.equal(result, true)

    const raw = await fs.readFile(cacheFile, 'utf8')
    assert.equal(JSON.parse(raw)[ADDR], EK_B64)

    const output = logStub.args.map((args) => args.join(' ')).join('\n')
    assert.include(output, ADDR)
  })

  it('should list cached keys with --list', async () => {
    await uut.run({ addr: ADDR, key: EK_B64 })

    const logStub = sandbox.stub(console, 'log')
    const keys = await uut.run({ list: true })

    assert.deepEqual(keys, { [ADDR]: EK_B64 })

    const output = logStub.args.map((args) => args.join(' ')).join('\n')
    assert.include(output, ADDR)
    assert.include(output, EK_B64)
  })

  it('should report an empty cache', async () => {
    const logStub = sandbox.stub(console, 'log')

    const keys = await uut.run({ list: true })

    assert.deepEqual(keys, {})
    assert.include(logStub.firstCall.args[0], 'No PQ keys cached')
  })

  it('should return 0 for invalid flags', async () => {
    sandbox.stub(console, 'error')

    assert.equal(await uut.run({ addr: ADDR }), 0)
    assert.equal(await uut.run({ key: EK_B64 }), 0)
  })

  it('validateFlags() should accept --list without addr/key', () => {
    assert.equal(uut.validateFlags({ list: true }), true)
  })
})
