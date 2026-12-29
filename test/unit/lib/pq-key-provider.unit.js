/*
  Unit tests for the post-quantum key provider.

  No network calls or real keys are used: the ML-KEM-768 encapsulation key
  fixture is 1184 deterministic bytes, and bch-message-lib's getPqEk() is
  stubbed for the self-address path.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import MsgLib from 'bch-message-lib'

// Local libraries
import createPqKeyProvider, { MLKEM_EK_BYTES } from '../../../src/lib/pq-key-provider.js'

const RECIPIENT = 'bitcoincash:qr2zqrnqdulfmeqs2qe9c5p605lrwe90v5v735s2jl'
const OTHER_ADDR = 'bitcoincash:qzzchl3xlcmmctk36e8dla4ltpr3ef6dsyxm06e8l5'

// Deterministic 1184-byte fixture (NOT a real key).
const EK_BYTES = new Uint8Array(Buffer.alloc(MLKEM_EK_BYTES, 7))
const EK_B64 = Buffer.from(EK_BYTES).toString('base64')
const OTHER_EK_BYTES = new Uint8Array(Buffer.alloc(MLKEM_EK_BYTES, 9))
const OTHER_EK_B64 = Buffer.from(OTHER_EK_BYTES).toString('base64')

describe('#pq-key-provider', () => {
  let sandbox
  let tmpDir
  let cacheFile
  let wallet

  beforeEach(async () => {
    sandbox = sinon.createSandbox()

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pq-key-provider-'))
    cacheFile = path.join(tmpDir, 'pq-keys.json')

    wallet = {
      walletInfo: {
        cashAddress: RECIPIENT,
        privateKey: 'SENTINEL_WIF',
        mnemonic: 'SENTINEL_MNEMONIC'
      }
    }
  })

  afterEach(async () => {
    sandbox.restore()
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('should resolve the wallet own address to its own ek', async () => {
    const getPqEk = sandbox.stub(MsgLib, 'getPqEk').resolves(EK_BYTES)

    const provider = createPqKeyProvider({ wallet, cacheFile })
    const ek = await provider.getPqPubkeyFor(RECIPIENT)

    assert.equal(getPqEk.callCount, 1)
    assert.equal(getPqEk.firstCall.args[0], wallet)
    assert.instanceOf(ek, Uint8Array)
    assert.equal(ek.length, MLKEM_EK_BYTES)
    assert.deepEqual(Array.from(ek), Array.from(EK_BYTES))
  })

  it('should return a validated cached key for a peer', async () => {
    const provider = createPqKeyProvider({ wallet, cacheFile })
    await provider.recordKey(OTHER_ADDR, OTHER_EK_B64)

    const ek = await provider.getPqPubkeyFor(OTHER_ADDR)

    assert.instanceOf(ek, Uint8Array)
    assert.equal(ek.length, MLKEM_EK_BYTES)
    assert.deepEqual(Array.from(ek), Array.from(OTHER_EK_BYTES))
  })

  it('should return null for an unknown recipient', async () => {
    const provider = createPqKeyProvider({ wallet, cacheFile })
    assert.isNull(await provider.getPqPubkeyFor(OTHER_ADDR))
  })

  it('should ignore a corrupt cache entry without throwing', async () => {
    await fs.writeFile(
      cacheFile,
      JSON.stringify({ [OTHER_ADDR]: 'not-a-valid-base64-key' }),
      'utf8'
    )

    const provider = createPqKeyProvider({ wallet, cacheFile })
    assert.isNull(await provider.getPqPubkeyFor(OTHER_ADDR))
  })

  it('should ignore a wrong-length cache entry without throwing', async () => {
    const shortKey = Buffer.alloc(32, 1).toString('base64')
    await fs.writeFile(
      cacheFile,
      JSON.stringify({ [OTHER_ADDR]: shortKey }),
      'utf8'
    )

    const provider = createPqKeyProvider({ wallet, cacheFile })
    assert.isNull(await provider.getPqPubkeyFor(OTHER_ADDR))
  })

  it('should ignore a corrupt cache file without throwing', async () => {
    await fs.writeFile(cacheFile, '{not json', 'utf8')

    const provider = createPqKeyProvider({ wallet, cacheFile })
    assert.isNull(await provider.getPqPubkeyFor(OTHER_ADDR))
  })

  it('should persist recorded keys to the cache file', async () => {
    const provider = createPqKeyProvider({ wallet, cacheFile })
    await provider.recordKey(OTHER_ADDR, OTHER_EK_B64)

    const raw = await fs.readFile(cacheFile, 'utf8')
    const parsed = JSON.parse(raw)

    assert.equal(parsed[OTHER_ADDR], OTHER_EK_B64)
  })

  it('should overwrite a corrupt entry when recording a valid key', async () => {
    await fs.writeFile(
      cacheFile,
      JSON.stringify({ [OTHER_ADDR]: 'corrupt' }),
      'utf8'
    )

    const provider = createPqKeyProvider({ wallet, cacheFile })
    await provider.recordKey(OTHER_ADDR, OTHER_EK_B64)

    const ek = await provider.getPqPubkeyFor(OTHER_ADDR)
    assert.deepEqual(Array.from(ek), Array.from(OTHER_EK_BYTES))
  })

  it('should reject recording an invalid key', async () => {
    const provider = createPqKeyProvider({ wallet, cacheFile })

    try {
      await provider.recordKey(OTHER_ADDR, 'bogus')
      assert.fail('Unexpected code path')
    } catch (err) {
      assert.include(err.message, 'base64-encoded 1184-byte')
    }
  })

  it('should list valid cached entries', async () => {
    const provider = createPqKeyProvider({ wallet, cacheFile })
    await provider.recordKey(OTHER_ADDR, OTHER_EK_B64)
    await provider.recordKey(RECIPIENT, EK_B64)

    const keys = await provider.listKeys()

    assert.deepEqual(keys, {
      [OTHER_ADDR]: OTHER_EK_B64,
      [RECIPIENT]: EK_B64
    })
  })

  it('should honor the PQ_KEYS_FILE environment override', async () => {
    const previous = process.env.PQ_KEYS_FILE
    process.env.PQ_KEYS_FILE = cacheFile

    try {
      const provider = createPqKeyProvider({ wallet })
      await provider.recordKey(OTHER_ADDR, OTHER_EK_B64)

      const raw = await fs.readFile(cacheFile, 'utf8')
      assert.equal(JSON.parse(raw)[OTHER_ADDR], OTHER_EK_B64)
    } finally {
      if (previous === undefined) delete process.env.PQ_KEYS_FILE
      else process.env.PQ_KEYS_FILE = previous
    }
  })
})
