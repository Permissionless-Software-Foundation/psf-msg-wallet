/*
  Manage the local cache of post-quantum (ML-KEM-768) public keys.

  The cache maps a peer's BCH cash address to their base64-encoded 1184-byte
  encapsulation key. It lives at ~/.psf-msg-wallet/pq-keys.json by default and
  can be overridden with the PQ_KEYS_FILE environment variable.
*/

// Local libraries
import createPqKeyProvider from '../lib/pq-key-provider.js'

class MsgPqKey {
  constructor () {
    // Encapsulate dependencies
    this.createPqKeyProvider = createPqKeyProvider

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      const provider = this.createPqKeyProvider({})

      if (flags.list) {
        const keys = await provider.listKeys()
        const addresses = Object.keys(keys)

        if (addresses.length === 0) {
          console.log('No PQ keys cached.')
        } else {
          for (const addr of addresses) {
            console.log(`${addr}: ${keys[addr]}`)
          }
        }

        return keys
      }

      await provider.recordKey(flags.addr, flags.key)
      console.log(`Cached PQ key for ${flags.addr}.`)

      return true
    } catch (err) {
      console.error('Error in msg-pqkey: ', err)
      return 0
    }
  }

  validateFlags (flags = {}) {
    if (flags.list) return true

    if (!flags.addr || flags.addr === '') {
      throw new Error('You must specify a BCH cash address with the --addr flag.')
    }

    if (!flags.key || flags.key === '') {
      throw new Error('You must specify a base64-encoded PQ key with the --key flag.')
    }

    return true
  }
}

export default MsgPqKey
