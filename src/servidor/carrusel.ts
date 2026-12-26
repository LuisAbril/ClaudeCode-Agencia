import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as esperar } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { reintentar } from './almacen'

export interface Lamina { titulo: string; texto: string }
export interface Estilo { fondo: string; tinta: string; acento: string }
interface Opciones {
  senal?: AbortSignal
  /** Ruta completa de un archivo de la carpeta. Se pide justo antes de cada escritura o borrado, para comprobarla otra vez. */
  ruta?: (nombre: string) => string
}

export const ES_LAMINA = /^lamina-\d\d\.png$/i
/** Los nombres provisionales de guardar(). */
const RESTO = /^lamina-\d\d\.png\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:tmp|old)$/i
const PLANTILLA = new URL('../../plantillas/carrusel.html', import.meta.url)
const MAX_LAMINAS = 20
// Algo más de lo que piden las skills (40 y 180), que son longitudes aproximadas.
const MAX_TITULO = 60
const MAX_TEXTO = 240
const MIN_CONTRASTE = 4.5 // el mínimo de las pautas WCAG para leer texto
const LIMITE_MS = 60_000
const CIERRE_MS = 5000
export const SISTEMA = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
export const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u
/** Apilados se salen de su línea y se verían cortados, sin que se note al medir. */
export const SIGNOS_APILADOS = /\p{M}{5}/u

const demasiadoTexto = (n: number) => new Error(`La lámina ${n} tiene demasiado texto`)

/** Crea un PNG de 1080 x 1350 por lámina en la carpeta `destino`. Sustituye el carrusel que hubiera, entero o nada. */
export async function crearCarrusel(laminas: Lamina[], estilo: Estilo, destino: string, { senal, ruta = (n) => join(destino, n) }: Opciones = {}): Promise<string[]> {
  validar(laminas, estilo)
  const imagenes = await dibujar({ plantilla: PLANTILLA, alto: 1350, datos: [laminas, estilo], desborda: demasiadoTexto }, senal)
  return guardar(imagenes, ruta, senal)
}

function validar(laminas: Lamina[], estilo: Estilo) {
  if (!laminas.length || laminas.length > MAX_LAMINAS) throw new Error(`Un carrusel tiene entre 1 y ${MAX_LAMINAS} láminas`)
  for (const [i, { titulo, texto }] of laminas.entries()) {
    if (!VISIBLE.test(titulo)) throw new Error(`La lámina ${i + 1} no tiene título`)
    if (titulo.length > MAX_TITULO || texto.length > MAX_TEXTO) throw demasiadoTexto(i + 1)
    if (SIGNOS_APILADOS.test(`${titulo}\n${texto}`)) throw new Error(`La lámina ${i + 1} tiene demasiados acentos o signos seguidos sobre una letra`)
  }
  for (const c of ['fondo', 'tinta', 'acento'] as const) {
    if (!/^#[0-9a-f]{6}$/i.test(estilo[c])) throw new Error(`El color de ${c} no vale: usa el formato #rrggbb`)
  }
  const [claro, oscuro] = [luminancia(estilo.fondo), luminancia(estilo.tinta)].sort((a, b) => b - a)
  if ((claro + 0.05) / (oscuro + 0.05) < MIN_CONTRASTE) throw new Error('Fondo y tinta tienen poco contraste: usa uno claro y otro oscuro')
  if ([estilo.fondo, estilo.tinta].some((c) => c.toLowerCase() === estilo.acento.toLowerCase())) {
    throw new Error('El acento tiene que ser distinto del fondo y de la tinta')
  }
}

/** Luminancia relativa de WCAG. */
function luminancia(color: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(color.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function siCancelado(senal?: AbortSignal) {
  if (senal?.aborted) throw new Error('El trabajo se ha cancelado')
}

/** Mata un proceso nuestro y todos sus hijos. Nunca falla: puede que ya haya acabado. */
export const matarArbol = (pid: number) => new Promise<void>((hecho) => {
  execFile(join(SISTEMA, 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: CIERRE_MS }, () => hecho())
})

/** Mata lo que quede de un Edge nuestro ya cerrado. El perfil de Playwright en su orden evita tocar el Edge del usuario. */
function matarHuerfanos(pid: number) {
  const orden = `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | Where-Object CommandLine -like '*playwright_chromiumdev_profile-*' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`
  execFile(join(SISTEMA, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', orden],
    { windowsHide: true, timeout: 15_000, env: { ...process.env, PSModulePath: undefined } }, () => {}) // si falla, el ayudante se cierra solo a los 15 s
}

interface Dibujo {
  /** Página con una función pintar(...datos) que añade una <section> por imagen y devuelve el número de la que desborda, o 0. */
  plantilla: URL
  alto: number
  datos: unknown[]
  desborda: (n: number) => Error
  transparente?: boolean
}

/** Todas las imágenes en memoria. Usa Edge con un perfil temporal, nunca el del usuario. */
export async function dibujar({ plantilla, alto, datos, desborda, transparente }: Dibujo, senal?: AbortSignal): Promise<Buffer[]> {
  const html = await readFile(plantilla, 'utf8')
  siCancelado(senal)
  const limite = AbortSignal.timeout(LIMITE_MS)
  const corte = AbortSignal.any(senal ? [senal, limite] : [limite])
  // Sin suavizado LCD: deja bordes de colores en el texto de la imagen.
  // Sin handleSIG*: con Ctrl+C, Playwright cerraría la app entera antes de que el encargo se guarde como parado.
  const navegador = await chromium.launch({
    channel: 'msedge', headless: true, timeout: LIMITE_MS, args: ['--disable-lcd-text'], handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  }).catch((e) => {
    throw new Error(/is not found|doesn't exist/.test(e.message)
      ? 'No se encuentra Microsoft Edge: hace falta tenerlo instalado para crear las imágenes'
      : 'No se ha podido abrir Microsoft Edge para crear las imágenes', { cause: e })
  })
  let pid: number | undefined
  let cierre: Promise<unknown> | undefined
  // Edge acaba en menos de medio segundo, pero a veces su identity_helper.exe sigue unos 15 s más y Playwright lo espera.
  // Matarlo todo de entrada no vale: si Edge está abriendo un proceso en ese momento, se queda huérfano.
  const cerrar = () => cierre ??= (async () => {
    const cerrado = navegador.close().then(() => true, () => true)
    const enMenosDe = (ms: number) => Promise.race([cerrado, esperar(ms, false, { ref: false })])
    if (await enMenosDe(1000) || !pid) return
    if (navegador.isConnected()) await matarArbol(pid)
    void matarHuerfanos(pid)
    await enMenosDe(CIERRE_MS) // Playwright borra el perfil temporal en cuanto no queda ninguno
  })()
  corte.addEventListener('abort', cerrar) // lo que esté a medias falla en el acto
  let larga = 0
  try {
    corte.throwIfAborted()
    const { processInfo } = await (await navegador.newBrowserCDPSession()).send('SystemInfo.getProcessInfo')
    pid = processInfo.find((p) => p.type === 'browser')?.id
    const pagina = await navegador.newPage({ viewport: { width: 1080, height: alto }, deviceScaleFactor: 1, offline: true })
    await pagina.route('**/*', (r) => r.abort())
    await pagina.setContent(html) // sin dirección propia: tampoco puede abrir archivos
    larga = await pagina.evaluate((d) => (window as any).pintar(...d) as number, datos)
    if (larga) throw desborda(larga)
    const imagenes: Buffer[] = []
    for (const seccion of await pagina.locator('section').all()) imagenes.push(await seccion.screenshot({ omitBackground: transparente }))
    corte.throwIfAborted()
    return imagenes
  } catch (e) {
    siCancelado(senal)
    if (limite.aborted) throw new Error('Crear las imágenes ha tardado demasiado: vuelve a intentarlo', { cause: e })
    if (larga) throw e
    throw new Error('Microsoft Edge ha fallado al crear las imágenes: vuelve a intentarlo', { cause: e })
  } finally {
    corte.removeEventListener('abort', cerrar)
    await cerrar()
  }
}

/** Escribe aparte, retira el carrusel anterior y pone el nuevo. Si algo falla, deja la carpeta como estaba. */
async function guardar(imagenes: Buffer[], ruta: (nombre: string) => string, senal?: AbortSignal): Promise<string[]> {
  const nombres = imagenes.map((_, i) => `lamina-${String(i + 1).padStart(2, '0')}.png`)
  const vez = randomUUID()
  const nuevo = (n: string) => `${n}.${vez}.tmp`
  const viejo = (n: string) => `${n}.${vez}.old`
  const mover = (de: string, a: string, intentos?: number) => reintentar(async () => rename(ruta(de), ruta(a)), intentos)
  const borrar = async (n: string) => rm(ruta(n), { force: true })
  const archivos = async () => (await readdir(dirname(ruta(nombres[0])), { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name)
  const retirados: string[] = []
  const puestos: string[] = []
  try {
    siCancelado(senal)
    await mkdir(dirname(ruta(nombres[0])), { recursive: true })
    for (const [i, n] of nombres.entries()) {
      siCancelado(senal)
      await writeFile(ruta(nuevo(n)), imagenes[i], { flush: true })
    }
    const anteriores = (await archivos()).filter((n) => ES_LAMINA.test(n))
    siCancelado(senal)
    // shortcut: un cierre brusco durante estos cambios de nombre puede dejar láminas mezcladas y restos .tmp y .old hasta que se
    // vuelva a crear el carrusel (la tarea queda en error). No se borra nada bueno; recuperarlo al arrancar si llega a molestar.
    for (const n of anteriores) {
      await mover(n, viejo(n))
      retirados.push(n)
    }
    for (const n of nombres) {
      await mover(nuevo(n), n)
      puestos.push(n)
    }
  } catch (e) {
    for (const n of puestos) await borrar(n).catch(() => {})
    const perdidas: string[] = []
    for (const n of retirados) await mover(viejo(n), n, 6).catch(() => perdidas.push(viejo(n)))
    for (const n of nombres) await borrar(nuevo(n)).catch(() => {})
    const { code, message } = e as NodeJS.ErrnoException
    if (!code && !perdidas.length) throw e
    const enUso = ['EPERM', 'EACCES', 'EBUSY'].includes(code!) ? ': cierra las que tengas abiertas' : ''
    const motivo = code ? `No se pueden guardar las láminas (${code})${enUso}` : message
    throw new Error(motivo + (perdidas.length ? `. Estas láminas anteriores se han quedado con otro nombre: ${perdidas.join(', ')}` : ''), { cause: e })
  }
  // Solo ahora, con el nuevo en su sitio, sobran el anterior y los restos de otros intentos.
  for (const n of await archivos().catch(() => [])) if (RESTO.test(n)) await borrar(n).catch(() => {})
  return nombres.map(ruta)
}
