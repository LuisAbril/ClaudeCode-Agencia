import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reintentar } from './almacen'
import { dibujar, matarArbol, SIGNOS_APILADOS, siCancelado, SISTEMA, VISIBLE } from './carrusel'

export interface Escena { texto: string; segundos: number; medio?: string }
interface Opciones {
  /** 'windows', 'ninguna' o una grabación de material/. */
  voz: string
  senal?: AbortSignal
  material?: string
  /** Ruta completa de un archivo de la carpeta de destino. Se pide justo antes de cada escritura, para comprobarla otra vez. */
  ruta?: (nombre: string) => string
  /** Recibe lo que dura cada escena, ya alargada por la voz. */
  alMontar?: (segundos: number[]) => void
}

const PLANTILLA = new URL('../../plantillas/video.html', import.meta.url)
const VOZ = fileURLToPath(new URL('./voz.ps1', import.meta.url))
const MAX_ESCENAS = 30
const MIN_ESCENA = 0.5
const MAX_ESCENA = 60
const MAX_TOTAL = 180
const MAX_TEXTO = 200 // las skills piden unas 10 palabras
const FPS = 30
const HERCIOS = 48_000
const MINUTO = 60_000

/** El formato se fuerza según la extensión: así una lista de reproducción disfrazada no puede abrir otros archivos. */
export const IMAGENES: Record<string, string> = { jpg: 'jpeg_pipe', jpeg: 'jpeg_pipe', png: 'png_pipe', webp: 'webp_pipe' }
export const CLIPS: Record<string, string> = { mp4: 'mov', mov: 'mov', webm: 'matroska' }
export const GRABACIONES: Record<string, string> = { mp3: 'mp3', wav: 'wav', m4a: 'mov' }

interface Archivo { nombre: string; ruta: string; formato: string }
interface Medio extends Archivo { video: number; audio?: number; transparente: boolean; hdr?: string }

/** Lo que dice la tabla para la extensión de ese nombre. "a.constructor" no puede acertar con algo heredado. */
export function porExtension<T>(tabla: Record<string, T>, nombre: string): T | undefined {
  const extension = extname(nombre).slice(1).toLowerCase()
  return Object.hasOwn(tabla, extension) ? tabla[extension] : undefined
}

const dos = (n: number) => String(n).padStart(2, '0')
const suma = (n: number[]) => n.reduce((a, b) => a + b, 0)

/** Los archivos sueltos de material/; sin carpetas ni enlaces. */
export async function listarMaterial(carpeta: string): Promise<string[]> {
  const entradas = await readdir(carpeta, { withFileTypes: true }).catch((e) => {
    if (e.code === 'ENOENT') return []
    throw new Error(`No se puede leer la carpeta material/ (${e.code})`, { cause: e })
  })
  return entradas.filter((d) => d.isFile()).map((d) => d.name)
}

/** Crea un MP4 de 1080 x 1920 en `destino` y devuelve su ruta. Sustituye al que hubiera, entero o nada. */
export async function crearVideo(escenas: Escena[], opciones: Opciones, destino: string): Promise<string> {
  const { voz, senal, material = join(process.cwd(), 'material'), ruta = (n) => join(dirname(destino), n) } = opciones
  validar(escenas, voz)
  const textos = escenas.map(({ texto }) => (VISIBLE.test(texto) ? texto.trim() : ''))
  const lista = await listarMaterial(material)
  const elegidos = escenas.map(({ medio }) => (medio ? buscar(medio, lista, material, { ...IMAGENES, ...CLIPS }) : undefined))
  const grabacion = ['windows', 'ninguna'].includes(voz) ? undefined : buscar(voz, lista, material, GRABACIONES)
  let trabajo: string | undefined
  try {
    const cwd = trabajo = await mkdtemp(join(tmpdir(), 'empresa-video-'))
    const correr = (programa: string, args: string[], limite: number) => ejecutar(programa, args, { cwd, senal, limite })

    const medios: (Medio | undefined)[] = []
    for (const a of elegidos) medios.push(a && await comprobar(a, correr))

    const imagenes = await dibujar({
      plantilla: PLANTILLA, alto: 1920, transparente: true,
      datos: [textos.map((texto, i) => ({ texto, sobre: !!medios[i] }))],
      desborda: demasiadoTexto,
    }, senal)
    for (const [i, imagen] of imagenes.entries()) await writeFile(join(cwd, `texto-${dos(i)}.png`), imagen)

    const segundos = escenas.map((e) => e.segundos)
    const voces = voz === 'windows' ? await leerEnAlto(textos, cwd, correr) : []
    for (const [i, s] of voces.entries()) segundos[i] = Math.max(segundos[i], s)
    if (grabacion) segundos[segundos.length - 1] += Math.max(0, await preparar(grabacion, correr) - suma(segundos))
    const total = suma(segundos)
    if (total > MAX_TOTAL + 0.05) throw new Error(`Con la voz, el vídeo pasaría de ${MAX_TOTAL} s: usa menos texto, menos escenas o una grabación más corta`)

    // Se redondea el final de cada escena, no su duración: así el error no se acumula.
    const finales = segundos.map((_, i) => Math.round(suma(segundos.slice(0, i + 1)) * FPS))
    for (const [i, final] of finales.entries()) {
      const sonido = voces[i] ? `voz-${dos(i)}.wav` : undefined
      await montar(i, final - (finales[i - 1] ?? 0), medios[i], sonido, voz === 'ninguna', correr)
    }
    await unir(escenas.length, finales.at(-1)!, grabacion && 'grabacion.wav', cwd, correr)
    await guardar(join(cwd, 'video.mp4'), basename(destino), ruta, senal)
    opciones.alMontar?.(segundos)
    return destino
  } catch (e) {
    siCancelado(senal)
    const { code } = e as NodeJS.ErrnoException
    throw code ? new Error(`No se puede crear el vídeo (${code})`, { cause: e }) : e // el mensaje original trae rutas
  } finally {
    if (trabajo) await rm(trabajo, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  }
}

const demasiadoTexto = (n: number) => new Error(`La escena ${n} tiene demasiado texto`)

function validar(escenas: Escena[], voz: string) {
  if (!escenas.length || escenas.length > MAX_ESCENAS) throw new Error(`Un vídeo tiene entre 1 y ${MAX_ESCENAS} escenas`)
  if (!voz) throw new Error("Falta la voz: 'windows', 'ninguna' o una grabación de material/")
  for (const [i, { texto, segundos, medio }] of escenas.entries()) {
    if (!(segundos >= MIN_ESCENA && segundos <= MAX_ESCENA)) throw new Error(`La escena ${i + 1} tiene que durar entre 0,5 y ${MAX_ESCENA} segundos`)
    if (!medio && !VISIBLE.test(texto)) throw new Error(`La escena ${i + 1} necesita un texto o un medio`)
    if (texto.length > MAX_TEXTO) throw demasiadoTexto(i + 1)
    if (SIGNOS_APILADOS.test(texto)) throw new Error(`La escena ${i + 1} tiene demasiados acentos o signos seguidos sobre una letra`)
  }
  if (suma(escenas.map((e) => e.segundos)) > MAX_TOTAL + 1e-6) throw new Error(`El vídeo no puede durar más de ${MAX_TOTAL} s`)
}

/** Solo vale un nombre de la lista: con eso no hay rutas, ".." ni enlaces. */
function buscar(pedido: string, lista: string[], material: string, formatos: Record<string, string>): Archivo {
  const igual = (n: string) => n.normalize('NFC').toLowerCase()
  const nombre = lista.find((n) => igual(n) === igual(pedido.replace(/^material[\\/]/i, '')))
  if (!nombre) throw new Error(`No existe "${pedido.split(/[\\/]/).at(-1)}" en material/: usa un nombre de tu lista, sin carpetas`)
  const formato = porExtension(formatos, nombre)
  if (!formato && /\.hei[cf]$/i.test(nombre)) throw new Error(`"${nombre}" no vale: el usuario tiene que exportar la foto como JPG`)
  if (!formato) throw new Error(`"${nombre}" no vale aquí: usa ${Object.keys(formatos).join(', ')}`)
  return { nombre, ruta: join(material, nombre), formato }
}

// --- Programas ---

/** Un programa que ha acabado con error. */
class Fallo extends Error {
  constructor(public salida: number | null, detalle: string) {
    super('Un programa ha fallado', { cause: detalle })
  }
}
const siFalla = (mensaje: string) => (e: unknown): never => {
  throw e instanceof Fallo ? new Error(mensaje, { cause: e }) : e
}
type Correr = (programa: string, args: string[], limite: number) => Promise<string>

/** Ejecuta un programa sin consola y devuelve lo que escribe. Al parar o pasarse del límite muere con sus hijos. */
export function ejecutar(programa: string, args: string[], { limite, senal, cwd }: { limite: number; senal?: AbortSignal; cwd?: string }): Promise<string> {
  siCancelado(senal)
  return new Promise((bien, mal) => {
    // Sin PSModulePath: el de PowerShell 7 impide cargar sus módulos a Windows PowerShell.
    const hijo = spawn(programa, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PSModulePath: undefined } })
    let salida = ''
    let errores = ''
    let lento = false
    hijo.stdout.setEncoding('utf8').on('data', (d) => { salida += d })
    hijo.stderr.setEncoding('utf8').on('data', (d) => { errores = (errores + d).slice(-4000) })
    const matar = () => {
      if (hijo.pid) void matarArbol(hijo.pid).then(() => hijo.kill())
    }
    const reloj = setTimeout(() => {
      lento = true
      matar()
    }, limite)
    senal?.addEventListener('abort', matar)
    const soltar = () => {
      clearTimeout(reloj)
      senal?.removeEventListener('abort', matar)
    }
    hijo.on('error', (e: NodeJS.ErrnoException) => {
      soltar()
      const nombre = basename(programa, '.exe')
      mal(new Error(e.code === 'ENOENT' ? `No se encuentra ${nombre}: hace falta tenerlo instalado` : `No se ha podido abrir ${nombre}`, { cause: e }))
    })
    hijo.on('close', (codigo) => {
      soltar()
      try {
        siCancelado(senal)
        if (lento) throw new Error('Crear el vídeo ha tardado demasiado: prueba con menos escenas o clips más ligeros')
        // Un WebM cortado no cuenta como error para ffmpeg: solo lo escribe.
        if (codigo !== 0 || errores.includes('File ended prematurely')) throw new Fallo(codigo, errores)
        bien(salida)
      } catch (e) {
        mal(e)
      }
    })
  })
}

/** Opciones para abrir un archivo local con un formato fijo, sin que pueda llevar a ningún otro sitio. */
const abrir = (ruta: string, formato: string) => ['-protocol_whitelist', 'file', '-f', formato, '-i', `file:${ruta}`]
const FFMPEG = ['-nostdin', '-hide_banner', '-v', 'error', '-y', '-abort_on', 'empty_output_stream']
const SIN_DATOS = ['-map_metadata', '-1', '-map_chapters', '-1'] // un clip del móvil puede traer dónde se grabó

interface Pista {
  index: number
  codec_type: string
  width?: number
  pix_fmt?: string
  color_transfer?: string
  color_primaries?: string
  color_space?: string
  disposition?: { attached_pic?: number }
}

/** Mira con ffprobe qué hay de verdad en el archivo. */
async function comprobar(a: Archivo, correr: Correr): Promise<Medio> {
  const mensaje = `"${a.nombre}" está dañado o no es lo que dice su extensión`
  const json = await correr('ffprobe', ['-v', 'error', '-show_entries', 'stream=index,codec_type,width,pix_fmt,color_transfer,color_primaries,color_space:stream_disposition=attached_pic', '-of', 'json',
    ...abrir(a.ruta, a.formato)], MINUTO).catch(siFalla(mensaje))
  const pistas: Pista[] = JSON.parse(json).streams ?? []
  const video = pistas.find((p) => p.codec_type === 'video' && p.width && !p.disposition?.attached_pic)
  if (!video) throw new Error(mensaje)
  return {
    ...a, video: video.index, audio: pistas.find((p) => p.codec_type === 'audio')?.index,
    transparente: /^(rgba|bgra|argb|abgr|ya|yuva|gbrap|pal8)/.test(video.pix_fmt ?? ''),
    hdr: deHdr(video),
  }
}

/** Filtros que pasan HLG o PQ, lo normal en los móviles, a los colores de un vídeo corriente. Nada si no es HDR. */
function deHdr({ color_transfer: curva, color_primaries: primarios, color_space: matriz }: Pista): string | undefined {
  if (curva !== 'arib-std-b67' && curva !== 'smpte2084') return
  // Hay clips que solo declaran la curva: entonces se supone BT.2020. Y se fijan las tres: el archivo y el vídeo pueden no decir lo mismo.
  const o = (valor: string | undefined, siFalta: string) => (!valor || valor === 'unknown' ? siFalta : valor)
  // 203 nits es el blanco de referencia del HDR; param=0.8 lo deja casi blanco y guarda sitio para los brillos.
  return `setparams=color_trc=${curva}:color_primaries=${o(primarios, 'bt2020')}:colorspace=${o(matriz, 'bt2020nc')},zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,`
    + 'tonemap=mobius:param=0.8:desat=0,zscale=t=bt709:m=bt709:r=tv'
}

/** Lee cada texto con la voz de Windows y devuelve los segundos de cada uno; 0 si no hay nada que oír. */
async function leerEnAlto(textos: string[], cwd: string, correr: Correr): Promise<number[]> {
  for (const [i, texto] of textos.entries()) if (texto) await writeFile(join(cwd, `voz-${dos(i)}.txt`), texto)
  await correr(join(SISTEMA, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', VOZ, '-Carpeta', cwd], 3 * MINUTO).catch((e) => {
    if (e instanceof Fallo && e.salida === 3) {
      throw new Error("Windows no tiene ninguna voz en español: instala una en Configuración > Hora e idioma > Voz, o usa la voz 'ninguna'", { cause: e })
    }
    return siFalla('La voz de Windows ha fallado: vuelve a intentarlo')(e)
  })
  const segundos: number[] = []
  for (const [i, texto] of textos.entries()) segundos.push(texto ? hablado(await readFile(join(cwd, `voz-${dos(i)}.wav`))) : 0)
  return segundos
}

/** Segundos de un WAV de 16 bits hasta que se calla, más un respiro. La voz de Windows deja casi un segundo de silencio al final. */
function hablado(wav: Buffer): number {
  const inicio = wav.indexOf('data') + 8
  let fin = wav.length - (wav.length - inicio) % 2
  while (fin > inicio && Math.abs(wav.readInt16LE(fin - 2)) <= 10) fin -= 2
  return fin > inicio ? (fin - inicio) / wav.readUInt32LE(28) + 0.2 : 0
}

async function duracion(wav: string, correr: Correr): Promise<number> {
  const texto = await correr('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', ...abrir(wav, 'wav')], MINUTO)
    .catch(siFalla('No se puede leer la grabación'))
  return Number(texto) || 0
}

/** Pasa la grabación a WAV, que da su duración exacta, y la devuelve. */
async function preparar(a: Archivo, correr: Correr): Promise<number> {
  const mensaje = `"${a.nombre}" está dañado o no es una grabación`
  await correr('ffmpeg', [...FFMPEG, '-t', String(MAX_TOTAL + 1), ...abrir(a.ruta, a.formato),
    '-map', '0:a:0', ...SIN_DATOS, '-ar', String(HERCIOS), '-ac', '2', '-f', 'wav', 'grabacion.wav'], 2 * MINUTO).catch(siFalla(mensaje))
  const segundos = await duracion('grabacion.wav', correr)
  if (!segundos) throw new Error(mensaje)
  return segundos
}

const COLOR = 'out_color_matrix=bt709:out_range=tv'
const TRAS_LOGO = '0x6b7785' // un tono medio: contrasta igual con negro que con blanco

/** Una escena: `fotogramas` de vídeo y justo el mismo tiempo de sonido. */
async function montar(i: number, fotogramas: number, medio: Medio | undefined, voz: string | undefined, conSonido: boolean, correr: Correr) {
  const n = dos(i)
  const entradas = [
    ...(medio ? ['-t', String(fotogramas / FPS + 1), ...abrir(medio.ruta, medio.formato)] : []),
    ...abrir(`texto-${n}.png`, 'png_pipe'),
    ...(voz ? abrir(voz, 'wav') : []),
  ]
  let fondo = `[0:v]fps=${FPS},scale=${COLOR},format=yuv420p`
  if (medio) {
    // Primero se reduce y se recorta: convertir el HDR con el cuadro en 4K sería lento.
    const cuadro = `[0:${medio.video}]fps=${FPS}:start_time=0,scale=1080:1920:force_original_aspect_ratio=increase:reset_sar=1`
      + `${medio.hdr ? '' : `:${COLOR}`},crop=1080:1920,setsar=1${medio.hdr ? `,${medio.hdr}` : ''}`
    fondo = (medio.transparente
      ? `color=${TRAS_LOGO}:s=1080x1920:r=${FPS}[c];${cuadro},format=yuva420p[m];[c][m]overlay[f];`
      : `${cuadro},format=yuv420p[f];`)
      + `[1:v]scale=${COLOR},format=yuva420p[t];[f][t]overlay`
  }
  const sonido = voz ? `[${medio ? 2 : 1}:a]` : conSonido && medio?.audio !== undefined ? `[0:${medio.audio}]` : ''
  // tpad repite el último fotograma y apad añade silencio, sin fin; trim y atrim cortan a la medida.
  const filtro = `${fondo},tpad=stop_mode=clone:stop=-1,trim=end_frame=${fotogramas},format=yuv420p[v];`
    + (sonido ? `${sonido}aresample=${HERCIOS}:async=1:first_pts=0,aformat=sample_fmts=s16:channel_layouts=stereo,apad` : `anullsrc=r=${HERCIOS}:cl=stereo`)
    + `,atrim=end_sample=${fotogramas * HERCIOS / FPS}[a]`
  await correr('ffmpeg', [...FFMPEG, '-xerror', ...entradas, '-filter_complex', filtro,
    // Sin fotogramas B, las escenas se pueden unir después sin volver a comprimir.
    '-map', '[v]', ...SIN_DATOS, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-bf', '0', '-r', String(FPS),
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-f', 'mp4', `escena-${n}.mp4`,
    '-map', '[a]', ...SIN_DATOS, '-c:a', 'pcm_s16le', '-f', 'wav', `escena-${n}.wav`,
  ], 5 * MINUTO).catch(siFalla(`No se ha podido montar la escena ${i + 1}${medio ? `: "${medio.nombre}" puede estar dañado o incompleto` : ''}`))
}

async function unir(escenas: number, fotogramas: number, grabacion: string | undefined, cwd: string, correr: Correr) {
  for (const tipo of ['mp4', 'wav']) {
    await writeFile(join(cwd, `${tipo}.txt`), Array.from({ length: escenas }, (_, i) => `file 'escena-${dos(i)}.${tipo}'\n`).join(''))
  }
  await correr('ffmpeg', [...FFMPEG, ...abrir('mp4.txt', 'concat'), ...(grabacion ? abrir(grabacion, 'wav') : abrir('wav.txt', 'concat')),
    '-map', '0:v', '-map', '1:a', ...SIN_DATOS, '-c:v', 'copy', '-af', `apad,atrim=end_sample=${fotogramas * HERCIOS / FPS}`,
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-f', 'mp4', 'video.mp4'], 2 * MINUTO).catch(siFalla('No se han podido unir las escenas: vuelve a intentarlo'))
}

/** Copia al lado con otro nombre y renombra: queda el vídeo de antes o el nuevo, entero. */
async function guardar(origen: string, nombre: string, ruta: (nombre: string) => string, senal?: AbortSignal) {
  const provisional = `${nombre}.${randomUUID()}.tmp`
  try {
    siCancelado(senal)
    await mkdir(dirname(ruta(nombre)), { recursive: true })
    await copyFile(origen, ruta(provisional))
    siCancelado(senal)
    await reintentar(async () => rename(ruta(provisional), ruta(nombre)))
  } catch (e) {
    await (async () => rm(ruta(provisional), { force: true }))().catch(() => {})
    const { code } = e as NodeJS.ErrnoException
    if (!code) throw e
    const enUso = ['EPERM', 'EACCES', 'EBUSY'].includes(code) ? ': ciérralo si lo tienes abierto' : ''
    throw new Error(`No se puede guardar el vídeo (${code})${enUso}`, { cause: e })
  }
}
