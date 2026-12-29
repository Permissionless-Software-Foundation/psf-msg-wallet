/*
  Unit tests for the msg-send command.

  The bch-message-lib orchestrator (BchMessage.msg) is mocked: these tests
  cover CLI wiring, flag validation and the scoped-out attachment path. No
  network calls are made.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import MsgSend, { ATTACHMENTS_NOT_CONFIGURED } from '../../../src/commands/msg-send.js'

const RECIPIENT = 'bitcoincash:qr2zqrnqdulfmeqs2qe9c5p605lrwe90v5v735s2jl'

// A fake minimal-slp-wallet. The WIF is a sentinel used to verify it never
// leaks to the terminal.
const FAKE_WIF = 'SENTINEL_WIF_MUST_NOT_BE_PRINTED'

describe('#msg-send', () => {
  let uut
  let sandbox
  let fakeOrch

  beforeEach(() => {
    sandbox = sinon.createSandbox()

    uut = new MsgSend()

    fakeOrch = {
      send: sandbox.stub().resolves({
        eventId: 'a'.repeat(64),
        pinCids: []
      })
    }

    sandbox.stub(uut.walletUtil, 'instanceWallet').resolves({
      initialize: sandbox.stub().resolves(),
      walletInfo: {
        cashAddress: RECIPIENT,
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
    it('should send a text message (no signal)', async () => {
      const logStub = sandbox.stub(console, 'log')

      const flags = {
        name: 'test123',
        addr: RECIPIENT,
        msg: 'hello world'
      }

      const result = await uut.run(flags)

      assert.equal(result.eventId, 'a'.repeat(64))

      // The orchestrator is called with the documented contract.
      assert.equal(fakeOrch.send.callCount, 1)
      assert.deepEqual(fakeOrch.send.firstCall.args[0], {
        recipientAddr: RECIPIENT,
        text: 'hello world',
        attachments: [],
        signal: false
      })

      // Output includes the event ID, and no signal txid.
      const output = logStub.args.map((args) => args.join(' ')).join('\n')
      assert.include(output, 'a'.repeat(64))
      assert.include(output, 'Message signal: none')

      // No secret material is printed.
      assert.notInclude(output, FAKE_WIF)
      assert.notInclude(output, 'SENTINEL_MNEMONIC')
    })

    it('should send a text message with --signal and print the signal txid', async () => {
      const logStub = sandbox.stub(console, 'log')
      fakeOrch.send.resolves({
        eventId: 'b'.repeat(64),
        signalTxid: 'fake-signal-txid',
        pinCids: []
      })

      const result = await uut.run({
        name: 'test123',
        addr: RECIPIENT,
        msg: 'hello with signal',
        signal: true
      })

      assert.equal(result.eventId, 'b'.repeat(64))
      assert.equal(result.signalTxid, 'fake-signal-txid')

      assert.equal(fakeOrch.send.firstCall.args[0].signal, true)

      const output = logStub.args.map((args) => args.join(' ')).join('\n')
      assert.include(output, 'b'.repeat(64))
      assert.include(output, 'fake-signal-txid')
    })

    it('should accept message text as a positional argument', async () => {
      const logStub = sandbox.stub(console, 'log')

      await uut.run({
        name: 'test123',
        addr: RECIPIENT,
        text: 'positional text'
      })

      assert.equal(fakeOrch.send.firstCall.args[0].text, 'positional text')
      assert.isAbove(logStub.callCount, 0)
    })

    it('should print pinned CIDs when the orchestrator returns them', async () => {
      const logStub = sandbox.stub(console, 'log')
      fakeOrch.send.resolves({
        eventId: 'c'.repeat(64),
        pinCids: ['bafyfakecid']
      })

      await uut.run({
        name: 'test123',
        addr: RECIPIENT,
        msg: 'with pin cids'
      })

      const output = logStub.args.map((args) => args.join(' ')).join('\n')
      assert.include(output, 'bafyfakecid')
    })

    it('should pass the NOSTR_RELAY_WS override to the orchestrator', async () => {
      sandbox.stub(console, 'log')
      const previousRelay = process.env.NOSTR_RELAY_WS
      process.env.NOSTR_RELAY_WS = 'wss://relay.example.com'

      try {
        await uut.run({
          name: 'test123',
          addr: RECIPIENT,
          msg: 'relay override'
        })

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

    it('should not inject a pq provider by default (regression guard)', async () => {
      sandbox.stub(console, 'log')
      const previousPq = process.env.PSF_MSG_PQ
      delete process.env.PSF_MSG_PQ

      try {
        await uut.run({
          name: 'test123',
          addr: RECIPIENT,
          msg: 'legacy default'
        })

        const orchConfig = uut.walletUtil.instanceMsgOrchestrator.firstCall.args[1]
        assert.notProperty(orchConfig, 'pq')
      } finally {
        if (previousPq === undefined) delete process.env.PSF_MSG_PQ
        else process.env.PSF_MSG_PQ = previousPq
      }
    })

    it('should inject a pq provider when PSF_MSG_PQ=1', async () => {
      sandbox.stub(console, 'log')
      const previousPq = process.env.PSF_MSG_PQ
      process.env.PSF_MSG_PQ = '1'

      try {
        await uut.run({
          name: 'test123',
          addr: RECIPIENT,
          msg: 'pq env enabled'
        })

        const orchConfig = uut.walletUtil.instanceMsgOrchestrator.firstCall.args[1]
        assert.isObject(orchConfig.pq)
        assert.isFunction(orchConfig.pq.getPqPubkeyFor)
      } finally {
        if (previousPq === undefined) delete process.env.PSF_MSG_PQ
        else process.env.PSF_MSG_PQ = previousPq
      }
    })

    it('should inject a pq provider when --pq is passed', async () => {
      sandbox.stub(console, 'log')
      const previousPq = process.env.PSF_MSG_PQ
      delete process.env.PSF_MSG_PQ

      try {
        await uut.run({
          name: 'test123',
          addr: RECIPIENT,
          msg: 'pq flag enabled',
          pq: true
        })

        const orchConfig = uut.walletUtil.instanceMsgOrchestrator.firstCall.args[1]
        assert.isObject(orchConfig.pq)
        assert.isFunction(orchConfig.pq.getPqPubkeyFor)
      } finally {
        if (previousPq === undefined) delete process.env.PSF_MSG_PQ
        else process.env.PSF_MSG_PQ = previousPq
      }
    })

    it('should reject --attach with the scoped-out error and not call the orchestrator', async () => {
      const errorStub = sandbox.stub(console, 'error')

      const result = await uut.run({
        name: 'test123',
        addr: RECIPIENT,
        msg: 'with attachment',
        attach: ['./files/README.md']
      })

      assert.equal(result, 0)
      assert.equal(fakeOrch.send.callCount, 0)

      const output = errorStub.args.map((args) => args.map(String).join(' ')).join('\n')
      assert.include(output, 'attachment pinning client not configured')
      assert.include(output, 'REST-service phase')
    })

    it('should return 0 if the orchestrator send fails', async () => {
      sandbox.stub(console, 'error')
      fakeOrch.send.rejects(new Error('Could not retrieve the public key'))

      const result = await uut.run({
        name: 'test123',
        addr: RECIPIENT,
        msg: 'will fail'
      })

      assert.equal(result, 0)
    })

    it('should return 0 if the recipient address is missing', async () => {
      sandbox.stub(console, 'error')

      const result = await uut.run({
        name: 'test123',
        msg: 'no recipient'
      })

      assert.equal(result, 0)
    })
  })

  describe('#validateFlags()', () => {
    it('validateFlags() should return true if all arguments are supplied.', () => {
      const flags = {
        name: 'test123',
        addr: RECIPIENT,
        msg: 'hello world'
      }

      assert.equal(uut.validateFlags(flags), true, 'return true')
    })

    it('validateFlags() should accept positional text.', () => {
      const flags = {
        name: 'test123',
        addr: RECIPIENT,
        text: 'positional hello'
      }

      assert.equal(uut.validateFlags(flags), true, 'return true')
    })

    it('validateFlags() should throw an error if wallet name is not supplied.', () => {
      try {
        uut.validateFlags({ addr: RECIPIENT, msg: 'hello' })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'You must specify a wallet name with the -n flag')
      }
    })

    it('validateFlags() should throw an error if the recipient address is not supplied.', () => {
      try {
        uut.validateFlags({ name: 'test123', msg: 'hello' })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'You must specify a recipient BCH address with the -a flag')
      }
    })

    it('validateFlags() should throw an error if the message text is not supplied.', () => {
      try {
        uut.validateFlags({ name: 'test123', addr: RECIPIENT })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'You must specify a message')
      }
    })

    it('validateFlags() should throw the scoped-out error if --attach is used.', () => {
      try {
        uut.validateFlags({
          name: 'test123',
          addr: RECIPIENT,
          msg: 'hello',
          attach: ['./files/README.md']
        })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(err.message, ATTACHMENTS_NOT_CONFIGURED)
        assert.include(err.message, 'attachment pinning client not configured')
        assert.include(err.message, 'ships with the REST-service phase')
      }
    })
  })

  describe('#msgSend()', () => {
    it('should call the orchestrator with the expected payload', async () => {
      uut.msgOrch = fakeOrch

      const result = await uut.msgSend({
        addr: RECIPIENT,
        msg: 'direct call',
        signal: true
      })

      assert.equal(result.eventId, 'a'.repeat(64))
      assert.deepEqual(fakeOrch.send.firstCall.args[0], {
        recipientAddr: RECIPIENT,
        text: 'direct call',
        attachments: [],
        signal: true
      })
    })
  })
})
