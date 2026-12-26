// Lo que usa "Empresa Virtual.cmd": como npm start y, cuando ya responde, abre la página.
import { spawn } from 'node:child_process'
import './iniciar.mjs'

spawn('explorer', ['http://127.0.0.1:4810'], { stdio: 'ignore' }).on('error', () => {})
