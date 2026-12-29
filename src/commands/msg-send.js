/*
  Send an E2EE message to a BCH address through the bch-message-lib message
  orchestrator (BchMessage.msg).

  The orchestrator composes the whole messaging stack: it encrypts the payload
  to the recipient's on-chain public key, publishes it to a Nostr relay, and
  (with --signal) broadcasts a PS001 signal transaction so the recipient's
  address history acts as the inbox bell.

  Attachments are scoped out of this phase. Sending an attachment requires a
  pin client (pin(buffer, name) -> { cid, size }) backed by the PSFFPP
  payment/claim flow, which ships with the REST-service phase (②c). --attach
  fails with a clear error rather than half-wiring a payment flow.
*/

// Local libraries
import WalletUtil from '../lib/wallet-util.js'
import createPqKeyProvider from '../lib/pq-key-provider.js'

// Error returned when --attach is used. Attachments need an injected pinClient
// backed by the PSFFPP payment/claim flow (see the file-pin command).
const ATTACHMENTS_NOT_CONFIGURED =
  'attachment pinning client not configured — ships with the REST-service phase; text + signal work today.'

class MsgSend {
  constructor () {
    // Encapsulate Dependencies
    this.walletUtil = new WalletUtil()

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.msgSend = this.msgSend.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      // Initialize the wallet.
      this.bchWallet = await this.walletUtil.instanceWallet(flags.name)
      await this.bchWallet.initialize()

      // Instantiate the message orchestrator (BchMessage.msg). Relay can be
      // overridden with NOSTR_RELAY_WS, same as msg-nostr-send.
      const orchConfig = {}
      if (process.env.NOSTR_RELAY_WS) orchConfig.relayWs = process.env.NOSTR_RELAY_WS

      // Opt-in hybrid post-quantum encryption (phase ②e). Default OFF: without
      // --pq or PSF_MSG_PQ=1 no pq provider is injected, preserving the exact
      // legacy v1 ECIES send path.
      if (this.pqOptIn(flags)) {
        orchConfig.pq = createPqKeyProvider({ wallet: this.bchWallet })
      }

      this.msgOrch = this.walletUtil.instanceMsgOrchestrator(this.bchWallet, orchConfig)

      // Send the message. (Primary orchestration function)
      const result = await this.msgSend(flags)

      console.log('Message sent successfully!')
      console.log(`Nostr event ID: ${result.eventId}`)
      if (result.signalTxid) {
        console.log(`Message signal TXID: ${result.signalTxid}`)
      } else {
        console.log('Message signal: none (use --signal to broadcast an on-chain notification)')
      }
      if (Array.isArray(result.pinCids) && result.pinCids.length > 0) {
        console.log(`Pinned attachment CIDs: ${result.pinCids.join(', ')}`)
      }

      return result
    } catch (err) {
      console.error('Error in msg-send: ', err)
      return 0
    }
  }

  // Hybrid PQ sends are opt-in via the --pq flag or PSF_MSG_PQ=1.
  pqOptIn (flags = {}) {
    return Boolean(flags.pq) || process.env.PSF_MSG_PQ === '1'
  }

  validateFlags (flags = {}) {
    // Exit if wallet not specified.
    const name = flags.name
    if (!name || name === '') {
      throw new Error('You must specify a wallet name with the -n flag.')
    }

    // Exit if recipient address not specified.
    const addr = flags.addr
    if (!addr || addr === '') {
      throw new Error('You must specify a recipient BCH address with the -a flag.')
    }

    // Exit if message not specified (flag or positional argument).
    const text = flags.msg || flags.text
    if (!text || text === '') {
      throw new Error('You must specify a message with the -m, --msg flag or as a positional argument.')
    }

    // Attachments are scoped out of this phase.
    if (flags.attach && (!Array.isArray(flags.attach) || flags.attach.length > 0)) {
      throw new Error(ATTACHMENTS_NOT_CONFIGURED)
    }

    return true
  }

  // Primary, orchestration function. Calls the bch-message-lib orchestrator.
  async msgSend (flags = {}) {
    const text = flags.msg || flags.text

    const result = await this.msgOrch.send({
      recipientAddr: flags.addr,
      text,
      attachments: [],
      signal: Boolean(flags.signal)
    })

    return result
  }
}

export default MsgSend
export { ATTACHMENTS_NOT_CONFIGURED }
