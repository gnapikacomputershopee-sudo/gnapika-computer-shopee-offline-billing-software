import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { setTimeout } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const port = '8787'
const url = 'http://127.0.0.1:' + port + '/terminal'
const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start',
  '--hostname', '127.0.0.1', '--port', port], { stdio: 'inherit' })

let stopped = false
server.on('exit', code => { stopped = true; process.exitCode = code || 0 })
server.on('error', error => { console.error(error.message); stopped = true; process.exitCode = 1 })
for (let attempt = 0; attempt < 30 && !stopped; attempt++) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(900) })
    if (response.ok && !stopped) {
      if (process.platform === 'win32') spawnSync('explorer.exe', [url], { stdio: 'ignore' })
      console.log('Billing register: ' + url)
      break
    }
  } catch {
    // Wait for Next.js to listen before opening the register.
  }
  if (attempt === 29) console.error('Could not open the billing register. See the server output.')
  await setTimeout(500)
}
