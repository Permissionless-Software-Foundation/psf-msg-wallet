/*
  Post-quantum (hybrid ML-KEM-768) key provider for the message orchestrator.

  bch-message-lib's MsgOrchestrator takes an optional `pq` provider with the
  contract:

    { getPqPubkeyFor: async (recipientCashAddr) => ekUint8Array | null }

  When the provider returns a 1184-byte ML-KEM-768 encapsulation key (ek) for
  the recipient, the orchestrator sends a hybrid v2 payload. When it returns
  null, the legacy v1 ECIES path is used byte-identically.

  Lookup order:
    (a) the wallet's own cash address -> the wallet's own ek (derived
        deterministically from its mnemonic via bch-message-lib's getPqEk),
        so send-to-self is hybrid immediately;
    (b) the local cache (~/.psf-msg-wallet/pq-keys.json, overridable with the
        PQ_KEYS_FILE env var), keyed by recipient cash address;
    (c) otherwise null (graceful v1 fallback).

  The cache is a JSON object of the shape { "<cashAddr>": "<base64 ek>" }.
  Entries are validated to decode to exactly 1184 bytes before use; corrupt
  entries are ignored (and overwritten when the key is recorded again).
*/

// Global npm libraries
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import MsgLib from 'bch-message-lib'

const MLKEM_EK_BYTES =
  (MsgLib.PqCrypto && MsgLib.PqCrypto.MLKEM_EK_BYTES) || 1184

// Decode and validate a base64-encoded ML-KEM-768 encapsulation key. Returns
// a Uint8Array or null if the value is missing, malformed or the wrong size.
function decodeEkBase64 (ekBase64) {
  if (typeof ekBase64 !== 'string' || ekBase64.length === 0) return null
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(ekBase64)) return null

  let buf
  try {
    buf = Buffer.from(ekBase64, 'base64')
  } catch (err) {
    return null
  }

  if (buf.length !== MLKEM_EK_BYTES) return null

  return new Uint8Array(buf)
}

// Default cache file location. Evaluated when a provider is created so tests
// can point PQ_KEYS_FILE at a temporary file.
function defaultCacheFile () {
  if (process.env.PQ_KEYS_FILE) return process.env.PQ_KEYS_FILE

  return path.join(os.homedir(), '.psf-msg-wallet', 'pq-keys.json')
}

function createPqKeyProvider (inObj = {}) {
  const { wallet, cacheFile } = inObj
  const filePath = cacheFile || defaultCacheFile()

  // Read the cache file. Missing or corrupt files are treated as empty.
  async function readCache () {
    try {
      const str = await fs.readFile(filePath, 'utf8')
      const parsed = JSON.parse(str)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {}
      }
      return parsed
    } catch (err) {
      return {}
    }
  }

  // Persist the cache file, creating the parent directory if needed.
  async function writeCache (cache) {
    const dir = path.dirname(filePath)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(filePath, JSON.stringify(cache, null, 2) + '\n', 'utf8')
  }

  // Return the recipient's ML-KEM-768 ek as a Uint8Array, or null.
  async function getPqPubkeyFor (recipientCashAddr) {
    if (typeof recipientCashAddr !== 'string' || recipientCashAddr === '') {
      return null
    }

    // (a) Self-address: derive the wallet's own ek (enables send-to-self).
    const info = wallet && wallet.walletInfo
    const ownAddr = info && (info.cashAddress || info.address)
    if (ownAddr && recipientCashAddr === ownAddr) {
      try {
        const ek = await MsgLib.getPqEk(wallet)
        if (ek && ek.length === MLKEM_EK_BYTES) return new Uint8Array(ek)
      } catch (err) {
        // Fall through to the cache / legacy v1 path rather than failing send.
      }
    }

    // (b) Local cache lookup, with validation.
    const cache = await readCache()
    const cached = decodeEkBase64(cache[recipientCashAddr])
    if (cached) return cached

    // (c) Unknown recipient -> graceful v1 ECIES fallback.
    return null
  }

  // Record a peer's ek (base64) in the cache, keyed by cash address.
  async function recordKey (cashAddr, ekBase64) {
    if (typeof cashAddr !== 'string' || cashAddr === '') {
      throw new Error('recordKey() requires a non-empty BCH cash address.')
    }

    const ek = decodeEkBase64(ekBase64)
    if (!ek) {
      throw new Error(`recordKey() requires a base64-encoded ${MLKEM_EK_BYTES}-byte ML-KEM-768 encapsulation key.`)
    }

    const cache = await readCache()
    cache[cashAddr] = Buffer.from(ek).toString('base64')
    await writeCache(cache)

    return true
  }

  // Return the valid cached entries as { "<cashAddr>": "<base64 ek>" }.
  async function listKeys () {
    const cache = await readCache()
    const valid = {}

    for (const addr of Object.keys(cache)) {
      const ek = decodeEkBase64(cache[addr])
      if (ek) valid[addr] = Buffer.from(ek).toString('base64')
    }

    return valid
  }

  return { getPqPubkeyFor, recordKey, listKeys }
}

export default createPqKeyProvider
export { createPqKeyProvider, decodeEkBase64, defaultCacheFile, MLKEM_EK_BYTES }
