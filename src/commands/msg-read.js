/*
  Read the E2EE message inbox for a wallet address through the
  bch-message-lib message orchestrator (BchMessage.msg).

  The orchestrator merges two discovery sources: signal transactions in the
  address history (the on-chain inbox bell) and Nostr events tagged with the
  recipient's pubkey. Each message is decrypted with the wallet's private key
  and reported with its signal status.

  Attachment download (--download) is scoped out of this phase: it requires a
  pin client (download(cid) -> Buffer) pointed at a public pin service, which
  ships with the REST-service phase (②c).
*/

// Local libraries
import WalletUtil from '../lib/wallet-util.js'
import createPqKeyProvider from '../lib/pq-key-provider.js'

// Error returned when --download is used. Retrieving attachments needs an
// injected pinClient with a download() method (see the file-stage-cli
// download-file command for the PSFFPP download flow).
const DOWNLOAD_NOT_CONFIGURED =
  'attachment download not configured — no pinClient with download() is wired in this phase; ships with the REST-service phase.'

class MsgRead {
  constructor () {
    // Encapsulate Dependencies
    this.walletUtil = new WalletUtil()

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.msgRead = this.msgRead.bind(this)
    this.formatMsg = this.formatMsg.bind(this)
    this.recordPqKeys = this.recordPqKeys.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      // Initialize the wallet.
      this.bchWallet = await this.walletUtil.instanceWallet(flags.name)
      await this.bchWallet.initialize()

      // Provider used to cache peers' PQ keys found in decrypted messages.
      this.pqProvider = createPqKeyProvider({ wallet: this.bchWallet })

      // Instantiate the message orchestrator (BchMessage.msg). Relay can be
      // overridden with NOSTR_RELAY_WS, same as msg-nostr-send.
      const orchConfig = {}
      if (process.env.NOSTR_RELAY_WS) orchConfig.relayWs = process.env.NOSTR_RELAY_WS
      this.msgOrch = this.walletUtil.instanceMsgOrchestrator(this.bchWallet, orchConfig)

      // Read the inbox. (Primary orchestration function)
      const { addr, messages } = await this.msgRead(flags)

      if (!messages || messages.length === 0) {
        console.log(`No messages found for ${addr}.`)
        return messages
      }

      console.log(`\nInbox for ${addr}: ${messages.length} message(s)`)
      for (let i = 0; i < messages.length; i++) {
        console.log('')
        console.log(this.formatMsg(messages[i], i))
      }

      return messages
    } catch (err) {
      console.error('Error in msg-read: ', err)
      return 0
    }
  }

  validateFlags (flags = {}) {
    // Exit if wallet not specified.
    const name = flags.name
    if (!name || name === '') {
      throw new Error('You must specify a wallet name with the -n flag.')
    }

    // The --since cursor must be a unix timestamp in seconds.
    if (flags.since !== undefined && flags.since !== null && flags.since !== '') {
      const since = Number(flags.since)
      if (!Number.isInteger(since) || since < 0) {
        throw new Error('The --since flag must be a unix timestamp in seconds (a non-negative integer).')
      }
    }

    // Attachment download is scoped out of this phase.
    if (flags.download) {
      throw new Error(DOWNLOAD_NOT_CONFIGURED)
    }

    return true
  }

  // Primary macro/orchestration function. Calls the bch-message-lib orchestrator.
  async msgRead (flags = {}) {
    const addr = flags.addr || this.walletAddress()

    if (!addr) {
      throw new Error('Could not determine the wallet address. Specify one with the -a flag.')
    }

    const readObj = { addr }
    if (flags.since !== undefined && flags.since !== null && flags.since !== '') {
      readObj.since = Number(flags.since)
    }

    const messages = await this.msgOrch.read(readObj)

    // Cache sender PQ keys from any hybrid-encrypted messages. Failures here
    // must never fail reading the inbox.
    await this.recordPqKeys(messages)

    return { addr, messages }
  }

  // Persist any senderPqEk embedded in decrypted hybrid payloads, keyed by the
  // message's sender address. Guarded so cache failures never break reading.
  async recordPqKeys (messages = []) {
    if (!Array.isArray(messages) || messages.length === 0) return

    let provider = this.pqProvider
    if (!provider) {
      if (!this.bchWallet) return
      provider = createPqKeyProvider({ wallet: this.bchWallet })
      this.pqProvider = provider
    }

    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i]
      try {
        if (!msg || typeof msg.sender !== 'string' || msg.sender === '') continue
        if (typeof msg.senderPqEk !== 'string' || msg.senderPqEk === '') continue

        await provider.recordKey(msg.sender, msg.senderPqEk)
      } catch (err) {
        // Ignore cache write failures; the message still reads normally.
      }
    }
  }

  // The wallet's own cash address, used when --addr is not given.
  walletAddress () {
    const info = this.bchWallet && this.bchWallet.walletInfo
    if (!info) return null

    return info.cashAddress || info.address || null
  }

  // Render one message for the terminal: time, sender, text, attachments and
  // signal status.
  formatMsg (msg = {}, index = 0) {
    const lines = []

    lines.push(`Message ${index + 1}`)
    lines.push(`  Event ID: ${msg.eventId || 'unknown'}`)
    lines.push(`  Time: ${this.formatTime(msg.created_at)}`)
    lines.push(`  Sender: ${msg.sender || 'unknown'}`)
    lines.push(`  Signal: ${this.formatSignal(msg)}`)

    const text = typeof msg.text === 'string' && msg.text !== '' ? msg.text : '(no text)'
    lines.push(`  Text: ${text}`)

    const attachments = Array.isArray(msg.attachments) ? msg.attachments : []
    if (attachments.length === 0) {
      lines.push('  Attachments: none')
    } else {
      lines.push('  Attachments:')
      for (let i = 0; i < attachments.length; i++) {
        const a = attachments[i]
        const size = typeof a.size === 'number' ? `${a.size} bytes` : 'size unknown'
        lines.push(`    - ${a.cid} · ${a.name} · ${size}`)
      }
    }

    return lines.join('\n')
  }

  // Convert a unix timestamp (seconds) into an ISO string.
  formatTime (createdAt) {
    if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) return 'unknown'

    return new Date(createdAt * 1000).toISOString()
  }

  // Signal status: verified/unverified txid, or none.
  formatSignal (msg = {}) {
    if (!msg.signalTxid) return 'none'

    return `${msg.verified ? 'verified' : 'unverified'} (txid ${msg.signalTxid})`
  }
}

export default MsgRead
export { DOWNLOAD_NOT_CONFIGURED }
