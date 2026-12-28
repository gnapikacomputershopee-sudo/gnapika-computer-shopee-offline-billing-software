const { readFileSync, writeFileSync, renameSync } = require('node:fs')
const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto')
const { promisify } = require('node:util')
const { join } = require('node:path')

const derive = promisify(scrypt)
const options = { N:32768,r:8,p:1,maxmem:64*1024*1024 }
const MINIMUM = 8
const MAXIMUM = 128

function usable(value) {
  return typeof value === 'string' && value.length <= MAXIMUM
}

function passwordGate(directory, now=Date.now) {
  const file=join(directory,'app-password.json')
  let data
  let broken = false
  let busy = false
  try {
    const saved=JSON.parse(readFileSync(file,'utf8'))
    if (saved.version!==1 || !/^[\da-f]{32}$/.test(saved.salt) || !/^[\da-f]{128}$/.test(saved.hash) ||
        !Number.isSafeInteger(saved.failures) || saved.failures<0 || !Number.isSafeInteger(saved.retryAt) || saved.retryAt<0) {
      throw new Error('Invalid password file.')
    }
    data=saved
  } catch(error) {
    if (error.code!=='ENOENT') broken=true
  }

  function persist(record) {
    const temp=file+'.new'
    writeFileSync(temp,JSON.stringify(record),{ mode:0o600 })
    renameSync(temp,file)
    data=record
  }

  async function set(password,confirmation) {
    if (!usable(password) || password.length<MINIMUM) throw new Error('Use a password between 8 and 128 characters.')
    if (password!==confirmation) throw new Error('The passwords do not match.')
    const salt=randomBytes(16)
    const hash=await derive(password,salt,64,options)
    persist({version:1,salt:salt.toString('hex'),hash:hash.toString('hex'),failures:0,retryAt:0})
  }

  async function verify(password) {
    if (!data || !usable(password)) throw new Error('Enter the app password.')
    if (data.retryAt>now()) throw new Error(`Try again in ${Math.ceil((data.retryAt-now())/1000)} seconds.`)
    const candidate=await derive(password,Buffer.from(data.salt,'hex'),64,options)
    if (!timingSafeEqual(candidate,Buffer.from(data.hash,'hex'))) {
      const failures=data.failures+1
      const retryAt=failures%5===0 ? now()+30_000 : 0
      persist({...data,failures,retryAt})
      throw new Error(retryAt ? 'Incorrect password. Try again in 30 seconds.' : 'Incorrect password.')
    }
    if (data.failures || data.retryAt) persist({...data,failures:0,retryAt:0})
  }

  async function run(operation) {
    if (broken) throw new Error('The local password settings cannot be read. The desk is locked.')
    if (busy) throw new Error('Password verification is in progress.')
    busy=true
    try { return await operation() }
    finally { busy=false }
  }

  return {
    status:()=>({ setup:!data&&!broken,broken }),
    authenticate(input) {
      return run(async()=>{ if(data) await verify(input?.password); else await set(input?.password,input?.confirmation) })
    },
    change(input) {
      return run(async()=>{
        await verify(input?.current)
        await set(input?.password,input?.confirmation)
      })
    },
  }
}

module.exports = { passwordGate }
