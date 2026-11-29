/*
  The file-stage command should be run before running this command.

  This command pays for a pin in BCH (PS010 v2.0.0), then generates a Pin Claim
  for the file that was staged using the file-stage command. It will cause the
  file (CID) to be redundently pinned across multiple IPFS nodes (which are
  part of the PSFFPP network).
*/

// Global npm libraries
import axios from 'axios'
import PSFFPP from 'psffpp'

// Local libraries
import WalletUtil from '../lib/wallet-util.js'
import config from '../../config/index.js'

class FilePin {
  constructor () {
    // Encapsulate Dependencies
    this.walletUtil = new WalletUtil()
    this.config = config
    this.axios = axios
    this.PSFFPP = PSFFPP

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.pinFile = this.pinFile.bind(this)
    this.getQuote = this.getQuote.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
  }

  async run (flags) {
    try {
      this.validateFlags(flags)

      // Initialize the wallet.
      this.bchWallet = await this.walletUtil.instanceWallet(flags.name)

      // Instantiate the PSFFPP library.
      this.psffpp = this.walletUtil.instancePsffpp(this.bchWallet)

      // Pay for the pin in BCH, then create the Pin Claim.
      const { paymentTxid, claimTxid } = await this.pinFile({
        cid: flags.cid,
        filename: flags.filename,
        fileSizeInMegabytes: parseInt(flags.size)
      })

      console.log(`paymentTxid: https://bch.loping.net/tx/${paymentTxid}`)
      console.log(`claimTxid: https://bch.loping.net/tx/${claimTxid}`)
      console.log(`Check pinning status: https://pin.fullstack.cash/ipfs/pin-status/${flags.cid}`)
      console.log('Once pinned, your file will be accessible here:')
      console.log(`https://pin.fullstack.cash/ipfs/view/${flags.cid}`)

      return true
    } catch (err) {
      console.error('Error in file-pin: ', err)
      return 0
    }
  }

  // Pay for a pin in BCH sats, then create the Pin Claim that references that
  // payment (PS010 v2.0.0 §6). Returns { paymentTxid, claimTxid }.
  async pinFile (inObj = {}) {
    try {
      const { cid, filename, fileSizeInMegabytes } = inObj

      // 1. Quote the price. The pin-service advertises a payout address and a
      // sats-per-MB rate; the amount to pay is computed from the locked fee
      // schedule (100 KB minimum charge, dust-bounded at 546 sats).
      const { address, satsRequired } = await this.getQuote({ fileSizeInMegabytes })
      console.log(`Paying ${satsRequired} sats to ${address} to pin ${cid}.`)

      // 2. Pay the sats to the pin-service payout address.
      const paymentTxid = await this.bchWallet.send([{ address, amountSat: satsRequired }])
      if (!paymentTxid) {
        throw new Error('Failed to broadcast the BCH payment for the pin claim.')
      }
      console.log(`Payment Transaction ID: ${paymentTxid}`)
      console.log(`https://bch.loping.net/tx/${paymentTxid}`)

      // 3. Generate the Pin Claim, with the payment txid in field 2.
      const result = await this.psffpp.createPinClaimBCH({ cid, filename, paymentTxid })
      console.log(`Claim Transaction ID: ${result.claimTxid}`)

      return result
    } catch (err) {
      console.error('Error in file-pin.js/pinFile(): ', err)
      throw err
    }
  }

  // Get the BCH payout address, and the amount to pay in sats, from the
  // pin-service. Fails closed if the service does not return a usable quote.
  async getQuote (inObj = {}) {
    try {
      const { fileSizeInMegabytes } = inObj

      if (typeof fileSizeInMegabytes !== 'number' || !Number.isFinite(fileSizeInMegabytes) || fileSizeInMegabytes <= 0) {
        throw new Error('fileSizeInMegabytes must be a finite number > 0')
      }

      const url = `${this.config.pinServiceUrl}/ipfs/payment-address`
      const { data } = await this.axios.get(url)
      const { address, satsPerMb } = data

      if (!address || typeof address !== 'string') {
        throw new Error(`The pin-service at ${url} did not return a payout address. Refusing to pay.`)
      }
      if (typeof satsPerMb !== 'number' || !Number.isFinite(satsPerMb) || satsPerMb <= 0) {
        throw new Error(`The pin-service at ${url} did not return a usable satsPerMb rate. Refusing to pay.`)
      }

      // The fee schedule lives in the psffpp library, so that the client, the
      // pin-service and the stager can not drift apart. PS010 §3 is a decimal
      // MB, with a locked 100 KB minimum charge and a 546 sat dust floor.
      const fileSizeBytes = Math.ceil(fileSizeInMegabytes * 1000000)
      const satsRequired = this.PSFFPP.requiredSatsBCH({ fileSizeBytes, satsPerMb })

      return { address, satsPerMb, satsRequired }
    } catch (err) {
      console.error('Error in file-pin.js/getQuote(): ', err)
      throw err
    }
  }

  validateFlags (flags = {}) {
    // Exit if wallet not specified.
    const name = flags.name
    if (!name || name === '') {
      throw new Error('You must specify a wallet name with the -n flag.')
    }

    // Exit if CID is not specified.
    const cid = flags.cid
    if (!cid || cid === '') {
      throw new Error('You must specify a CID with the -c flag.')
    }

    // Exit if file size is not specified.
    let size = flags.size
    if (!size || size === '') {
      throw new Error('You must specify a file size with the -s flag.')
    }
    size = parseInt(size)
    if (isNaN(size)) {
      throw new Error('File size must be a number.')
    }

    // Exit if file name is not specified.
    const filename = flags.filename
    if (!filename || filename === '') {
      throw new Error('You must specify a file name with the -f flag.')
    }

    return true
  }
}

export default FilePin
