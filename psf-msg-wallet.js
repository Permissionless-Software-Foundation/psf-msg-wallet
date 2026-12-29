/*
  This is the primary entry point for the psf-bch-wallet CLI app.
  This app uses commander.js.
*/

// Global npm libraries
import { Command } from 'commander'

// Local libraries
import WalletCreate from './src/commands/wallet-create.js'
import WalletList from './src/commands/wallet-list.js'
import WalletAddrs from './src/commands/wallet-addrs.js'
import WalletBalance from './src/commands/wallet-balance.js'
import SendBch from './src/commands/send-bch.js'
import SendTokens from './src/commands/send-tokens.js'
import WalletSweep from './src/commands/wallet-sweep.js'
import MsgSign from './src/commands/msg-sign.js'
import MsgVerify from './src/commands/msg-verify.js'
import MsgNostrSend from './src/commands/msg-nostr-send.js'
import MsgNostrCheck from './src/commands/msg-nostr-check.js'
import MsgNostrRead from './src/commands/msg-nostr-read.js'
import MsgSend from './src/commands/msg-send.js'
import MsgRead from './src/commands/msg-read.js'
import MsgPqKey from './src/commands/msg-pqkey.js'
import FileStage from './src/commands/file-stage.js'
import FilePin from './src/commands/file-pin.js'
import Txt2Json from './src/commands/txt2json.js'

// Instantiate the subcommands
const walletCreate = new WalletCreate()
const walletList = new WalletList()
const walletAddrs = new WalletAddrs()
const walletBalance = new WalletBalance()
const sendBch = new SendBch()
const sendTokens = new SendTokens()
const walletSweep = new WalletSweep()
const msgSign = new MsgSign()
const msgVerify = new MsgVerify()
const msgNostrSend = new MsgNostrSend()
const msgNostrCheck = new MsgNostrCheck()
const msgNostrRead = new MsgNostrRead()
const msgSend = new MsgSend()
const msgRead = new MsgRead()
const msgPqKey = new MsgPqKey()
const fileStage = new FileStage()
const filePin = new FilePin()
const txt2Json = new Txt2Json()

const program = new Command()

program
  // Define the psf-bch-wallet app options
  .name('psf-bch-wallet')
  .description('A command-line BCH and SLP token wallet.')

// Define the wallet-create command
program.command('wallet-create')
  .description('Create a new wallet with name (-n <name>) and description (-d)')
  .option('-n, --name <string>', 'wallet name')
  .option('-d --description <string>', 'what the wallet is being used for')
  .action(walletCreate.run)

// Define the wallet-list command
program.command('wallet-list')
  .description('List existing wallets')
  .action(walletList.run)

program.command('wallet-addrs')
  .description('List the different addresses for a wallet.')
  .option('-n, --name <string>', 'wallet name')
  .action(walletAddrs.run)

program.command('wallet-balance')
  .description('Get balances in BCH and SLP tokens held by the wallet.')
  .option('-n, --name <string>', 'wallet name')
  .action(walletBalance.run)

program.command('wallet-sweep')
  .description('Sweep funds from a WIF private key')
  .option('-n, --name <string>', 'wallet name receiving BCH')
  .option('-w, --wif <string>', 'WIF private key to sweep')
  .action(walletSweep.run)

program.command('send-bch')
  .description('Send BCH to an address')
  .option('-n, --name <string>', 'wallet name sending BCH')
  .option('-a, --addr <string>', 'address to send BCH to')
  .option('-q, --qty <string>', 'The quantity of BCH to send')
  .action(sendBch.run)

program.command('send-tokens')
  .description('Send SLP tokens to an address')
  .option('-n, --name <string>', 'wallet name sending BCH')
  .option('-a, --addr <string>', 'address to send BCH to')
  .option('-q, --qty <string>', 'The quantity of BCH to send')
  .option('-t, --tokenId <string>', 'The token ID of the token to send')
  .action(sendTokens.run)

program.command('msg-sign')
  .description('Sign a message using the wallets private key')
  .option('-n, --name <string>', 'wallet to sign the message')
  .option('-m, --msg <string>', 'Message to sign')
  .action(msgSign.run)

program.command('msg-verify')
  .description('Verify a signature')
  .option('-s, --sig <string>', 'Signature')
  .option('-m, --msg <string>', 'Cleartext message that was signed')
  .option('-a, --addr <string>', 'BCH address generated from private key that signed the message')
  .action(msgVerify.run)

program.command('msg-nostr-send')
  .description('Send an E2EE message to a BCH address over Nostr. Insert the message directly with the -m flag, or use a JSON file with -j flag.')
  .option('-a, --addr <string>', 'BCH address to send message to')
  .option('-n, --name <string>', 'wallet name to pay for message signal')
  .option('-s, --subject <string>', '(optiona) summary message, like in an email, sent as cleartext')
  .option('-m, --msg <string>', '(optional) Full message, which will be encrypted')
  .option('-j, --json <filename>', '(optional) File name in the files directory containing the message in JSON format')
  .option('-d, --data <filename>', '(optional) File name in the files directory containing data to be included with the message')
  .action(msgNostrSend.run)

program.command('msg-nostr-check')
  .description('Check for new E2EE messages')
  .option('-n, --name <string>', 'wallet name to check for message signal')
  .action(msgNostrCheck.run)

program.command('msg-nostr-read')
  .description('Read an E2EE message sent to your wallet, and stored on Nostr')
  .option('-n, --name <string>', 'wallet name to pay for message signal')
  .option('-t, --txid <string>', 'TXID of the message signal. Displayed by msg-check-nostr')
  .option('-d, --data', 'Display data attached to the message')
  .action(msgNostrRead.run)

// Collect a repeatable option into an array.
const collectList = (value, previous) => previous.concat([value])

program.command('msg-send')
  .description('Send an E2EE message to a BCH address through the message orchestrator (Nostr transport + optional on-chain signal). Attachments are not configured in this phase — --attach is not supported yet.')
  .argument('[text]', 'message text to send (or use -m, --msg)')
  .option('-n, --name <string>', 'wallet name used to sign and send the message')
  .option('-a, --addr <cashaddr>', 'recipient BCH address (cashaddr)')
  .option('-m, --msg <string>', 'message text to send')
  .option('-t, --attach <path>', 'attach a file (repeatable). Not configured yet — ships with the REST-service phase', collectList, [])
  .option('-s, --signal', 'broadcast an on-chain signal transaction to notify the recipient')
  .option('--pq', 'enable opt-in hybrid post-quantum encryption (or set PSF_MSG_PQ=1)')
  .action((text, options) => msgSend.run({ ...options, text }))

program.command('msg-read')
  .description('Read the E2EE message inbox for a wallet address through the message orchestrator. Attachment download (--download) is not configured in this phase.')
  .option('-n, --name <string>', 'wallet name used to decrypt the messages')
  .option('-a, --addr <cashaddr>', 'address to read the inbox for (defaults to the wallet address)')
  .option('-s, --since <unix-seconds>', 'only show messages at or after this unix timestamp (seconds)')
  .option('-d, --download', 'download and decrypt attachments. Not configured yet — ships with the REST-service phase')
  .action(msgRead.run)

program.command('msg-pqkey')
  .description('Manage the local cache of peers\' ML-KEM-768 post-quantum public keys')
  .option('-a, --addr <cashAddr>', 'BCH cash address to associate with the key')
  .option('-k, --key <base64ek>', 'base64-encoded 1184-byte ML-KEM-768 encapsulation key')
  .option('-l, --list', 'list cached PQ keys')
  .action(msgPqKey.run)

program.command('file-stage')
  .description('Upload and stage a file for pinning to the PSFFPP network')
  .option('-f, --fileName <string>', 'name of file in the files/ directory.')
  .action(fileStage.run)

program.command('file-pin')
  .description('Redundently pin a staged file across the PSFFPP network')
  .option('-n, --name <string>', 'wallet name to pay for message signal')
  .option('-c, --cid <string>', 'CID of the file to be pinned')
  .option('-s, --size <string>', 'File size in MB. Use 1 for files less than 1MB.')
  .option('-f, --filename <string>', 'Name and extension of the file to be pinned')
  .action(filePin.run)

program.command('txt2json')
  .description('Convert a txt file to a JSON object')
  .option('-f, --file <string>', 'full path to txt file to be converted')
  .action(txt2Json.run)

program.parseAsync(process.argv)
