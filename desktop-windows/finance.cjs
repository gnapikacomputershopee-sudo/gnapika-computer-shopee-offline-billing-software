const { existsSync } = require('node:fs')
const { join } = require('node:path')

const bundled = join(__dirname,'business-core','finance.cjs')
module.exports = existsSync(bundled)
  ? require(bundled)
  : require('../billing-software/packages/business-core/finance.cjs')
