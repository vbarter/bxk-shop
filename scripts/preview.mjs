import { spawn } from 'node:child_process'

const child = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '5190', '--strictPort'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
})
child.on('exit', code => process.exit(code ?? 0))
