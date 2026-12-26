import { spawnSync } from 'node:child_process'

const blender = process.env.BLENDER ?? 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe'
const { status, error } = spawnSync(
  blender,
  ['--background', '--factory-startup', '--python-exit-code', '1', '--python', 'blender/personaje.py', '--', ...process.argv.slice(2)],
  { stdio: 'inherit' },
)
if (error) console.error(`No se pudo abrir Blender (${blender}): ${error.message}`)
process.exit(status ?? 1)
