const { mkdirSync, copyFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const site = resolve(__dirname, '../../billing-software')
const dest = resolve(__dirname, '../invoice-template')
mkdirSync(dest, { recursive:true })
writeFileSync(resolve(dest,'package.json'),'{ "type": "module" }\n')
for (const name of ['invoicePrinter','formatters','brandAssets','serviceSlipPrinter','serviceHelpers','quotationPrinter']) {
  copyFileSync(resolve(site,'lib',name+'.js'),resolve(dest,name+'.js'))
}
