/*
  Configure your CLI app with these settings.
  Modify these values to suite your needs.

  More info at https://CashStack.info
*/

const config = {
  // The REST URL for the server used by minimal-slp-wallet.
  // restURL: 'https://free-bch.fullstack.cash',
  restURL: 'https://dev-consumer.psfoundation.info',

  // consumer-api = web 3 Cash Stack (ipfs-bch-wallet-consumer)
  // rest-api = web 2 Cash Stack (bch-api)
  interface: 'consumer-api',

  // File Staging URL
  // Any server running an instance of the ipfs-file-stager app.
  // https://github.com/Permissionless-Software-Foundation/ipfs-file-stager
  fileStagingURL: 'https://file-stage.fullstack.cash',

  // File Pin Service URL
  // Any server running an instance of the ipfs-file-pin-service app.
  // https://github.com/Permissionless-Software-Foundation/ipfs-file-pin-service
  // The file-pin command uses this service to quote the BCH payment for a pin
  // (PS010 v2.0.0). Override it with the PIN_SERVICE_URL environment variable.
  pinServiceUrl: process.env.PIN_SERVICE_URL || 'http://192.168.1.115:5031'
}

export default config
