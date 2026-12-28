const WEBSITE_URL = 'https://gnapika-computer-shopee-jet.vercel.app'

function websiteOrigin(input) {
  const target = new URL(input)
  const local = target.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(target.hostname)
  if ((!local && target.protocol!=='https:') || target.username || target.password) {
    throw new Error('Enter an HTTPS website or a local loopback address.')
  }
  return target.origin
}

module.exports = { WEBSITE_URL,websiteOrigin }
