import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { abrirApp, type Opciones } from './http'

const RAIZ = fileURLToPath(new URL('../..', import.meta.url))

/** Abre la app en este proceso y la cierra bien con Ctrl+C. Las carpetas son relativas al proyecto. */
export async function arrancar({ datos, web, ...opciones }: Pick<Opciones, 'datos' | 'web' | 'puerto' | 'ejecutar' | 'demo'>) {
  const salida = join(RAIZ, web)
  const app = await abrirApp({
    ...opciones,
    raiz: RAIZ,
    datos: join(RAIZ, datos),
    web: salida,
    // Con el puerto ya nuestro: así no se cambia la página de otra copia abierta. Sin data:, que la CSP no admite.
    preparar: () => build({ root: RAIZ, configFile: false, logLevel: 'warn', build: { outDir: salida, emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 2000 } }),
  }).catch((e: Error) => {
    console.error(`\nNo se puede abrir la app. ${e.message}`)
    process.exit(1)
  })
  console.log(`\nLa empresa está abierta en http://127.0.0.1:${app.puerto}${opciones.demo ? '  (demostración: no usa Claude)' : ''}\nPara cerrarla, pulsa Ctrl+C aquí.\n`)

  let cerrando = false
  const cerrar = async () => {
    if (cerrando) {
      console.log('Cerrada sin esperar.')
      process.exit(1)
    }
    cerrando = true
    console.log('Cerrando. Si hay un encargo en marcha, se para antes: puede tardar unos segundos.')
    const resultado = await app.cerrar()
    console.log({
      nada: 'Cerrada.',
      parado: 'Encargo parado y guardado: podrás reintentarlo. Cerrada.',
      tarde: 'El encargo no se ha parado a tiempo. Al volver a abrir saldrá con error y podrás reintentarlo. Cerrada.',
    }[resultado])
    process.exit(0)
  }
  // SIGBREAK es Ctrl+Pausa y SIGHUP, cerrar la ventana.
  for (const senal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) process.on(senal, () => void cerrar())
}
