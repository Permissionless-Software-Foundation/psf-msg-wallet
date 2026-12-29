/*
  Unit tests for the msg-read command.

  The bch-message-lib orchestrator (BchMessage.msg) is mocked: these tests
  cover CLI wiring, flag validation, output formatting and the scoped-out
  attachment download path. No network calls are made.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'

// Local libraries
import MsgRead, { DOWNLOAD_NOT_CONFIGURED } from '../../../src/commands/msg-read.js'

const WALLET_ADDR = 'bitcoincash:qr2zqrnqdulfmeqs2qe9c5p605lrwe90v5v735s2jl'
const OTHER_ADDR = 'bitcoincash:qzzchl3xlcmmctk36e8dla4ltpr3ef6dsyxm06e8l5'

// A fake minimal-slp-wallet. The WIF is a sentinel used to verify it never
// leaks to the terminal.
const FAKE_WIF = 'SENTINEL_WIF_MUST_NOT_BE_PRINTED'

describe('#msg-read', () => {
  let uut
  let sandbox
  let fakeOrch

  beforeEach(() => {
    sandbox = sinon.createSandbox()

    uut = new MsgRead()

    fakeOrch = {
      read: sandbox.stub().resolves([])
    }

    sandbox.stub(uut.walletUtil, 'instanceWallet').resolves({
      initialize: sandbox.stub().resolves(),
      walletInfo: {
        cashAddress: WALLET_ADDR,
        privateKey: FAKE_WIF,
        mnemonic: 'SENTINEL_MNEMONIC_MUST_NOT_BE_PRINTED'
      }
    })
    sandbox.stub(uut.walletUtil, 'instanceMsgOrchestrator').returns(fakeOrch)
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#run', () => {
    it('should read the wallet inbox and print messages with signal statuses', async () => {
      const logStub = sandbox.stub(console, 'log')

      fakeOrch.read.resolves([
        {
          eventId: 'a'.repeat(64),
          text: 'verified hello',
          attachments: [],
          signalTxid: 'txid-verified',
          verified: true,
          sender: WALLET_ADDR,
          created_at: 1767225600
        },
        {
          eventId: 'b'.repeat(64),
          text: 'unverified hello',
          attachments: [{ cid: 'bafyfakecid', name: 'photo.jpg', size: 1234 }],
          signalTxid: 'txid-unverified',
          verified: false
        },
        {
          eventId: 'c'.repeat(64),
          text: 'no signal hello',
          attachments: [{ cid: 'bafyothercid', name: 'note.txt', size: null }],
          verified: false
        }
      ])

      const result = await uut.run({ name: 'test123' })

      assert.equal(result.length, 3)

      // Default address is the wallet's own cash address.
      assert.deepEqual(fakeOrch.read.firstCall.args[0], { addr: WALLET_ADDR })

      const output = logStub.args.map((args) => args.join(' ')).join('\n')
      assert.include(output, WALLET_ADDR)
      assert.include(output, '3 message(s)')
      assert.include(output, 'verified hello')
      assert.include(output, 'verified (txid txid-verified)')
      assert.include(output, 'unverified (txid txid-unverified)')
      assert.include(output, 'no signal hello')
      assert.include(output, 'Signal: none')
      assert.include(output, 'bafyfakecid · photo.jpg · 1234 bytes')
      assert.include(output, 'bafyothercid · note.txt · size unknown')
      assert.include(output, new Date(1767225600 * 1000).toISOString())
      assert.include(output, 'Sender: unknown')

      // No secret material is printed.
      assert.notInclude(output, FAKE_WIF)
      assert.notInclude(output, 'SENTINEL_MNEMONIC')
    })

    it('should report an empty inbox', async () => {
      const logStub = sandbox.stub(console, 'log')

      fakeOrch.read.resolves([])

      const result = await uut.run({ name: 'test123' })

      assert.deepEqual(result, [])

      const output = logStub.args.map((args) => args.join(' ')).join('\n')
      assert.include(output, `No messages found for ${WALLET_ADDR}.`)
    })

    it('should honor the --addr override and --since cursor', async () => {
      sandbox.stub(console, 'log')

      await uut.run({
        name: 'test123',
        addr: OTHER_ADDR,
        since: '1767225600'
      })

      assert.deepEqual(fakeOrch.read.firstCall.args[0], {
        addr: OTHER_ADDR,
        since: 1767225600
      })
    })

    it('should pass the NOSTR_RELAY_WS override to the orchestrator', async () => {
      sandbox.stub(console, 'log')
      const previousRelay = process.env.NOSTR_RELAY_WS
      process.env.NOSTR_RELAY_WS = 'wss://relay.example.com'

      try {
        await uut.run({ name: 'test123' })

        const orchConfig = uut.walletUtil.instanceMsgOrchestrator.firstCall.args[1]
        assert.equal(orchConfig.relayWs, 'wss://relay.example.com')
      } finally {
        if (previousRelay === undefined) {
          delete process.env.NOSTR_RELAY_WS
        } else {
          process.env.NOSTR_RELAY_WS = previousRelay
        }
      }
    })

    it('should cache the sender PQ key from a hybrid payload', async () => {
      sandbox.stub(console, 'log')

      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-read-pq-'))
      const cacheFile = path.join(tmpDir, 'pq-keys.json')
      const previousEnv = process.env.PQ_KEYS_FILE
      process.env.PQ_KEYS_FILE = cacheFile

      const senderEk = Buffer.alloc(1184, 5).toString('base64')
      fakeOrch.read.resolves([
        {
          eventId: 'e'.repeat(64),
          text: 'hybrid hello',
          attachments: [],
          sender: OTHER_ADDR,
          senderPqEk: senderEk
        }
      ])

      try {
        const result = await uut.run({ name: 'test123' })

        assert.equal(result.length, 1)

        const raw = await fs.readFile(cacheFile, 'utf8')
        assert.equal(JSON.parse(raw)[OTHER_ADDR], senderEk)
      } finally {
        if (previousEnv === undefined) delete process.env.PQ_KEYS_FILE
        else process.env.PQ_KEYS_FILE = previousEnv
        await fs.rm(tmpDir, { recursive: true, force: true })
      }
    })

    it('should not fail reading when the sender PQ key is corrupt', async () => {
      sandbox.stub(console, 'log')

      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-read-pq-bad-'))
      const cacheFile = path.join(tmpDir, 'pq-keys.json')
      const previousEnv = process.env.PQ_KEYS_FILE
      process.env.PQ_KEYS_FILE = cacheFile

      fakeOrch.read.resolves([
        {
          eventId: 'f'.repeat(64),
          text: 'hybrid with bad key',
          attachments: [],
          sender: OTHER_ADDR,
          senderPqEk: 'corrupt-key'
        }
      ])

      try {
        const result = await uut.run({ name: 'test123' })

        assert.equal(result.length, 1)
        assert.equal(result[0].text, 'hybrid with bad key')
      } finally {
        if (previousEnv === undefined) delete process.env.PQ_KEYS_FILE
        else process.env.PQ_KEYS_FILE = previousEnv
        await fs.rm(tmpDir, { recursive: true, force: true })
      }
    })

    it('should reject --download with the scoped-out error and not call the orchestrator', async () => {
      const errorStub = sandbox.stub(console, 'error')

      const result = await uut.run({ name: 'test123', download: true })

      assert.equal(result, 0)
      assert.equal(fakeOrch.read.callCount, 0)

      const output = errorStub.args.map((args) => args.map(String).join(' ')).join('\n')
      assert.include(output, 'attachment download not configured')
      assert.include(output, 'REST-service phase')
    })

    it('should reject an invalid --since value', async () => {
      sandbox.stub(console, 'error')

      const result = await uut.run({ name: 'test123', since: 'yesterday' })

      assert.equal(result, 0)
      assert.equal(fakeOrch.read.callCount, 0)
    })

    it('should return 0 if the orchestrator read fails', async () => {
      sandbox.stub(console, 'error')
      fakeOrch.read.rejects(new Error('The injected wallet does not control address'))

      const result = await uut.run({ name: 'test123', addr: OTHER_ADDR })

      assert.equal(result, 0)
    })

    it('should return 0 if the wallet name is missing', async () => {
      sandbox.stub(console, 'error')

      const result = await uut.run({})

      assert.equal(result, 0)
    })
  })

  describe('#validateFlags()', () => {
    it('validateFlags() should return true if all arguments are supplied.', () => {
      assert.equal(
        uut.validateFlags({ name: 'test123', addr: WALLET_ADDR, since: '1767225600' }),
        true
      )
    })

    it('validateFlags() should accept a run with only a wallet name.', () => {
      assert.equal(uut.validateFlags({ name: 'test123' }), true)
    })

    it('validateFlags() should throw an error if wallet name is not supplied.', () => {
      try {
        uut.validateFlags({})

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'You must specify a wallet name with the -n flag')
      }
    })

    it('validateFlags() should throw an error for a non-numeric --since.', () => {
      try {
        uut.validateFlags({ name: 'test123', since: 'abc' })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, '--since flag must be a unix timestamp in seconds')
      }
    })

    it('validateFlags() should throw an error for a negative --since.', () => {
      try {
        uut.validateFlags({ name: 'test123', since: '-5' })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, '--since flag must be a unix timestamp in seconds')
      }
    })

    it('validateFlags() should throw an error for a fractional --since.', () => {
      try {
        uut.validateFlags({ name: 'test123', since: '1.5' })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, '--since flag must be a unix timestamp in seconds')
      }
    })

    it('validateFlags() should throw the scoped-out error if --download is used.', () => {
      try {
        uut.validateFlags({ name: 'test123', download: true })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(err.message, DOWNLOAD_NOT_CONFIGURED)
        assert.include(err.message, 'attachment download not configured')
      }
    })
  })

  describe('#msgRead()', () => {
    it('should throw if the wallet address cannot be determined', async () => {
      uut.bchWallet = { walletInfo: {} }
      uut.msgOrch = fakeOrch

      try {
        await uut.msgRead({})

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'Could not determine the wallet address')
      }
    })
  })

  describe('#formatMsg()', () => {
    it('should format a message with no text and no attachments', () => {
      const out = uut.formatMsg({ eventId: 'd'.repeat(64) }, 0)

      assert.include(out, 'Message 1')
      assert.include(out, 'Time: unknown')
      assert.include(out, 'Sender: unknown')
      assert.include(out, 'Signal: none')
      assert.include(out, 'Text: (no text)')
      assert.include(out, 'Attachments: none')
    })
  })
})
