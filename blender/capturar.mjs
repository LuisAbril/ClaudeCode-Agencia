// Fotografía los personajes en el visor, que es donde existe el estilo final. Necesita `npm run visor` abierto.
//   npm run capturar -- <id> [<nombre>:<clip>:<momento 0-1>:<grados>[:cara | :<clip anterior>] ...]   sin vistas, la hoja completa
//   npm run capturar -- equipo      los nueve juntos: equipo.png, siluetas.png, trabajando.png, andando.png y entregando.png
//   npm run capturar -- oficina     la oficina entera desde el centro y los dos topes de giro, a tamaño de la app, y cada puesto de cerca
// Grados: 0 frente, 90 su izquierda, 180 espalda. SALIDA cambia la carpeta.
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'

const [id = 'tendencias', ...pedidas] = process.argv.slice(2)
const HOJA = [
  'frente:reposo:0:0', 'tres-cuartos:reposo:0:35', 'perfil:reposo:0:90', 'espalda:reposo:0:180', 'cara:reposo:0.32:15:cara',
  'reposo:reposo:0.55:20', 'trabajar:trabajar:0.02:15', 'trabajar2:trabajar:0.4:15', 'trabajar3:trabajar:0.65:15', 'andar:andar:0.5:60',
  'andar2:andar:0.2:0', 'entregar:entregar:0.42:20', 'esperar:esperar:0.2:15', 'esperar2:esperar:0.75:15', 'error:error:0.14:15',
]
// El cuadro de `trabajar` que mejor cuenta el oficio de cada uno.
const OFICIO = { jefe: 0.36, manager: 0.74, video: 0.1, carruseles: 0.4, tendencias: 0.02, ideas: 0.56, estrategia: 0.35, marcas: 0.6, tecnico: 0.445 }
const vistas = pedidas.length ? pedidas : HOJA
const visor = process.env.VISOR ?? 'http://127.0.0.1:5173/src/web/visor.html'
const salida = process.env.SALIDA ?? 'blender/renders'
mkdirSync(salida, { recursive: true })

const navegador = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu'] })
const fallos = []
async function abrir(id, width, height) {
  const pagina = await navegador.newPage({ viewport: { width, height } })
  pagina.on('console', (m) => ['error', 'warning'].includes(m.type()) && fallos.push(m.text()))
  pagina.on('pageerror', (e) => fallos.push(String(e)))
  await pagina.goto(`${visor}?id=${id}`)
  await pagina.waitForFunction('window.posar')
  return pagina
}
const limpia = { style: 'header, nav { display: none !important }' }

async function hoja() {
  const pagina = await abrir(id, 420, 560)
  const fotos = []
  for (const vista of vistas) {
    const [, clip, momento, grados, extra] = vista.split(':')
    await pagina.evaluate(([c, m, g, k, a]) => window.posar(c, m, g, k, a), [clip, Number(momento), Number(grados), extra === 'cara', extra === 'cara' ? undefined : extra])
    fotos.push(`<img src="data:image/png;base64,${(await pagina.screenshot(limpia)).toString('base64')}">`)
  }
  const columnas = Math.min(5, fotos.length)
  await pagina.setViewportSize({ width: 420 * columnas, height: 560 * Math.ceil(fotos.length / columnas) })
  await pagina.setContent(`<style>body { margin: 0; display: grid; grid-template-columns: repeat(${columnas}, 420px) }</style>${fotos.join('')}`)
  await pagina.screenshot({ path: `${salida}/${id}${pedidas.length ? '-prueba' : ''}.png` })
}

async function equipo() {
  const FOTOS = [['equipo', 'reposo', 30, 0], ['siluetas', 'reposo', 0, 0], ['trabajando', 'trabajar', 15], ['andando', 'andar', 60, 0.1], ['entregando', 'entregar', 20, 0.45]]
  for (const [nombre, clip, grados, instante] of FOTOS) {
    const pagina = await abrir('tendencias', 2600, 620)
    const fila = Object.entries(OFICIO).map(([quien, momento]) => [quien, clip, instante ?? momento])
    await pagina.evaluate(([f, g, s]) => window.juntar(f, g, s), [fila, grados, nombre === 'siluetas'])
    await pagina.screenshot({ path: `${salida}/${nombre}.png`, ...limpia })
    await pagina.close()
  }
}

async function oficina() {
  const vistas = [['oficina', 1920, 1080, 0], ['oficina-izq', 1920, 1080, -25], ['oficina-der', 1920, 1080, 25], ['oficina-app', 820, 550, 0], ['oficina-movil', 400, 420, 0]]
  for (const quien of Object.keys(OFICIO)) vistas.push([`puesto-${quien}`, 900, 900, 0, quien])
  vistas.push(['puesto-tecnico-visita', 900, 900, 0, 'tecnico', 'marcas'])
  const pagina = await abrir('oficina', 1920, 1080)
  for (const [nombre, width, height, giro, cerca, visita] of vistas) {
    await pagina.setViewportSize({ width, height })
    await pagina.evaluate(([m, g, c, v]) => window.retratarOficina(m, g, c, v), [OFICIO, giro, cerca, visita])
    await pagina.screenshot({ path: `${salida}/${nombre}.png`, ...limpia })
  }
}

try {
  await (id === 'equipo' ? equipo() : id === 'oficina' ? oficina() : hoja())
  if (fallos.length) {
    console.error('Consola del visor:', fallos)
    process.exitCode = 1
  }
} finally {
  await navegador.close()
}
