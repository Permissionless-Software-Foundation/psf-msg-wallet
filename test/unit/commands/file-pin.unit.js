/*
  Unit tests for the file-pin command.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'
import { promises as fs } from 'fs'

// Local libraries
import WalletCreate from '../../../src/commands/wallet-create.js'
import FilePin from '../../../src/commands/file-pin.js'

const walletCreate = new WalletCreate()

const __dirname = import.meta.dirname
const filename = `${__dirname.toString()}/../../../.wallets/test-file-pin.json`

// The pin-service quote used by the tests below.
const PAYOUT_ADDRESS = 'bitcoincash:qrhmpdplkmr2lwf8ekusaxzqntx7c9hp9utzcvkjcr'

describe('#file-pin', () => {
  let uut
  let sandbox

  before(async () => {
    await walletCreate.createWallet(filename)
  })

  beforeEach(() => {
    sandbox = sinon.createSandbox()

    uut = new FilePin()
  })

  afterEach(() => {
    sandbox.restore()
  })

  after(async () => {
    await fs.rm(filename)
  })

  describe('#run', () => {
    it('should pay for the pin and create the pin claim', async () => {
      // Mock dependencies
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves({})
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({})
      sandbox.stub(uut, 'pinFile').resolves({
        paymentTxid: 'fake-payment-txid',
        claimTxid: 'fake-claim-txid'
      })

      const flags = {
        name: 'test-file-pin',
        cid: 'bafkreidsivvxjiz4c2jmhn2myckfcso6grk7yqk3iysjna4i2ed4w6mzeu',
        size: '1',
        filename: 'README.md'
      }

      const result = await uut.run(flags)

      assert.equal(result, true)

      // The size flag is only used for the quote (in MB).
      const pinObj = uut.pinFile.firstCall.args[0]
      assert.equal(pinObj.fileSizeInMegabytes, 1)
      assert.equal(pinObj.cid, flags.cid)
    })

    it('should handle an error', async () => {
      const result = await uut.run()

      assert.equal(result, 0)
    })
  })

  describe('#pinFile', () => {
    it('should pay the quote in BCH, then pass that payment txid to createPinClaimBCH', async () => {
      // Quote: 0.1 MB at 2000 sats/MB meters 200 sats, so the flat 4,000-sat
      // minimum payment is the amount to pay.
      sandbox.stub(uut.axios, 'get').resolves({
        data: { address: PAYOUT_ADDRESS, satsPerMb: 2000 }
      })

      // The PSF-token burn path must not be touched.
      uut.bchWallet = {
        send: sandbox.stub().resolves('fake-payment-txid'),
        burnTokens: sandbox.stub().resolves('burn-txid')
      }
      uut.psffpp = {
        createPinClaimBCH: sandbox.stub().resolves({
          paymentTxid: 'fake-payment-txid',
          claimTxid: 'fake-claim-txid'
        }),
        createPinClaim: sandbox.stub().resolves({ pobTxid: 'burn-txid', claimTxid: 'claim-txid' })
      }

      const result = await uut.pinFile({
        cid: 'bafkreidsivvxjiz4c2jmhn2myckfcso6grk7yqk3iysjna4i2ed4w6mzeu',
        filename: 'README.md',
        fileSizeInMegabytes: 0.1
      })

      // (a) No PSF token burn, on either the wallet or the psffpp library.
      assert.equal(uut.bchWallet.burnTokens.callCount, 0)
      assert.equal(uut.psffpp.createPinClaim.callCount, 0)

      // (b) The payment txid from the wallet is passed through to the claim.
      assert.equal(uut.bchWallet.send.callCount, 1)
      assert.equal(uut.psffpp.createPinClaimBCH.callCount, 1)
      assert.equal(
        uut.psffpp.createPinClaimBCH.firstCall.args[0].paymentTxid,
        'fake-payment-txid'
      )
      assert.equal(result.paymentTxid, 'fake-payment-txid')
      assert.equal(result.claimTxid, 'fake-claim-txid')

      // (c) The minimum-payment amount is paid to the advertised payout address.
      assert.deepEqual(uut.bchWallet.send.firstCall.args[0], [
        { address: PAYOUT_ADDRESS, amountSat: 4000 }
      ])
    })

    it('should not create a claim if the payment is not broadcast', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: { address: PAYOUT_ADDRESS, satsPerMb: 2000 }
      })
      uut.bchWallet = { send: sandbox.stub().resolves('') }
      uut.psffpp = { createPinClaimBCH: sandbox.stub().resolves() }

      try {
        await uut.pinFile({
          cid: 'bafkreidsivvxjiz4c2jmhn2myckfcso6grk7yqk3iysjna4i2ed4w6mzeu',
          filename: 'README.md',
          fileSizeInMegabytes: 1
        })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'Failed to broadcast the BCH payment')
        assert.equal(uut.psffpp.createPinClaimBCH.callCount, 0)
      }
    })
  })

  describe('#getQuote', () => {
    it('should quote the metered price for a file over the minimum payment floor', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: { address: PAYOUT_ADDRESS, satsPerMb: 2000 }
      })

      // 3 MB at 2000 sats/MB = 6000 sats, above the flat 4,000-sat minimum.
      const result = await uut.getQuote({ fileSizeInMegabytes: 3 })

      assert.equal(result.address, PAYOUT_ADDRESS)
      assert.equal(result.satsRequired, 6000)
      assert.include(uut.axios.get.firstCall.args[0], '/ipfs/payment-address')
    })

    it('should apply the flat 4,000-sat minimum payment', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: { address: PAYOUT_ADDRESS, satsPerMb: 10000 }
      })

      // 0.01 MB at 10000 sats/MB meters 100 sats, so the flat 4,000-sat minimum
      // payment binds.
      const result = await uut.getQuote({ fileSizeInMegabytes: 0.01 })

      assert.equal(result.satsRequired, 4000)
    })

    it('should apply the flat 4,000-sat minimum payment at a tiny rate', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: { address: PAYOUT_ADDRESS, satsPerMb: 100 }
      })

      // 0.01 MB at 100 sats/MB meters 1 sat, so the quote is the flat 4,000-sat
      // minimum payment.
      const result = await uut.getQuote({ fileSizeInMegabytes: 0.01 })

      assert.equal(result.satsRequired, 4000)
    })

    it('should stop applying the minimum payment at the meter crossover', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: { address: PAYOUT_ADDRESS, satsPerMb: 5700 }
      })

      // 700,000 bytes @ 5700 sats/MB meters 3990 sats -> 4,000 floor.
      const below = await uut.getQuote({ fileSizeInMegabytes: 0.7 })
      assert.equal(below.satsRequired, 4000)

      // 1 MB @ 5700 sats/MB = 5700 sats, above the floor.
      const above = await uut.getQuote({ fileSizeInMegabytes: 1 })
      assert.equal(above.satsRequired, 5700)
    })

    it('should throw if the pin-service does not return a payout address', async () => {
      sandbox.stub(uut.axios, 'get').resolves({ data: { satsPerMb: 2000 } })

      try {
        await uut.getQuote({ fileSizeInMegabytes: 1 })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'did not return a payout address')
      }
    })

    it('should throw if the pin-service does not return a usable rate', async () => {
      sandbox.stub(uut.axios, 'get').resolves({ data: { address: PAYOUT_ADDRESS } })

      try {
        await uut.getQuote({ fileSizeInMegabytes: 1 })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'did not return a usable satsPerMb rate')
      }
    })

    it('should throw if the file size is missing', async () => {
      try {
        await uut.getQuote()

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'fileSizeInMegabytes must be a finite number')
      }
    })
  })

  describe('#validateFlags()', () => {
    it('validateFlags() should return true if all arguments are supplied.', () => {
      const flags = {
        name: 'test-file-pin',
        cid: 'bafkreidsivvxjiz4c2jmhn2myckfcso6grk7yqk3iysjna4i2ed4w6mzeu',
        size: '1',
        filename: 'README.md'
      }

      assert.equal(uut.validateFlags(flags), true, 'return true')
    })

    it('validateFlags() should throw error if name is not supplied.', () => {
      try {
        uut.validateFlags({})

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(
          err.message,
          'You must specify a wallet name with the -n flag',
          'Expected error message.'
        )
      }
    })

    it('validateFlags() should throw error if CID is not supplied.', () => {
      try {
        uut.validateFlags({ name: 'test-file-pin' })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(
          err.message,
          'You must specify a CID with the -c flag.',
          'Expected error message.'
        )
      }
    })

    it('validateFlags() should throw error if size is not supplied.', () => {
      try {
        uut.validateFlags({
          name: 'test-file-pin',
          cid: 'bafkreidsivvxjiz4c2jmhn2myckfcso6grk7yqk3iysjna4i2ed4w6mzeu'
        })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(
          err.message,
          'You must specify a file size with the -s flag.',
          'Expected error message.'
        )
      }
    })

    it('validateFlags() should throw error if size is not a number.', () => {
      try {
        uut.validateFlags({
          name: 'test-file-pin',
          cid: 'bafkreidsivvxjiz4c2jmhn2myckfcso6grk7yqk3iysjna4i2ed4w6mzeu',
          size: 'abc'
        })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'File size must be a number.')
      }
    })

    it('validateFlags() should throw error if filename is not supplied.', () => {
      try {
        uut.validateFlags({
          name: 'test-file-pin',
          cid: 'bafkreidsivvxjiz4c2jmhn2myckfcso6grk7yqk3iysjna4i2ed4w6mzeu',
          size: '1'
        })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(
          err.message,
          'You must specify a file name with the -f flag.',
          'Expected error message.'
        )
      }
    })
  })
})
