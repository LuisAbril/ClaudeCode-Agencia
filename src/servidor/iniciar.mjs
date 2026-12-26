import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'

// Vite ya está instalado y sabe cargar TypeScript.
const { module } = await runnerImport(fileURLToPath(new URL('./principal.ts', import.meta.url)), { configFile: false })
await module.empezar()
