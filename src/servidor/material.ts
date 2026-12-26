import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, rm, stat } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { Material } from '../compartido/tipos'
import { nombreValido, reintentar } from './almacen'
import { Aviso, codigo } from './aviso'
import { crearFila } from './fila'
import { CLIPS, GRABACIONES, IMAGENES, listarMaterial, porExtension } from './video'

const MAX_BYTES = 200 * 1024 * 1024
const MAX_NOMBRE = 150
/** Lo que admite crear_video. */
const FORMATOS = { ...IMAGENES, ...CLIPS, ...GRABACIONES }
/** Una carpeta dentro de material/: listarMaterial no la mira, así que ningún agente ve un archivo a medias. */
const subidas = (carpeta: string) => join(carpeta, '.subidas')

const enFila = crearFila()
const HEIC = 'Las fotos HEIC no valen: expórtala como JPG y vuelve a subirla'
const demasiado = () => new Aviso(413, 'El archivo pasa de 200 MB')
const igual = (n: string) => n.normalize('NFC').toLowerCase()

/** ¿Empieza el archivo como los de su formato? */
const EMPIEZA: Record<string, (b: Buffer) => boolean> = {
  jpeg_pipe: (b) => b.readUIntBE(0, 3) === 0xffd8ff,
  png_pipe: (b) => b.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n',
  webp_pipe: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
  mov: (b) => ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(b.toString('latin1', 4, 8)), // los MOV antiguos no llevan ftyp
  matroska: (b) => b.readUInt32BE(0) === 0x1a45dfa3,
  mp3: (b) => b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0),
  wav: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE',
}
const esHeic = (b: Buffer) => b.toString('latin1', 4, 8) === 'ftyp' && /^(hei|hev|mif1|msf1|avif)/.test(b.toString('latin1', 8, 12))

export const limpiarSubidas = (carpeta: string) => rm(subidas(carpeta), { recursive: true, force: true })

export async function verMaterial(carpeta: string): Promise<Material[]> {
  const lista = await Promise.all((await listarMaterial(carpeta)).map(async (nombre) => {
    const s = await stat(join(carpeta, nombre)).catch(() => null)
    return s && { nombre, bytes: s.size }
  }))
  return lista.filter((m) => m !== null)
}

const buscar = async (carpeta: string, nombre: string) => (await listarMaterial(carpeta)).find((n) => igual(n) === igual(nombre))

/** Guarda en material/ el cuerpo de la petición: primero aparte y, si está entero y es lo que dice, con su nombre. */
export async function recibirMaterial(req: IncomingMessage, carpeta: string, pedido: string, sustituir: boolean): Promise<string> {
  const nombre = pedido.normalize('NFC')
  if (!nombreValido(nombre) || /[\\/\p{C}]/u.test(nombre) || nombre.length > MAX_NOMBRE) throw new Aviso(400, 'Ese nombre de archivo no vale: cámbialo por otro más sencillo')
  if (/\.hei[cf]$/i.test(nombre)) throw new Aviso(400, HEIC)
  const formato = porExtension(FORMATOS, nombre)
  if (!formato) throw new Aviso(400, `Solo vale una imagen, vídeo o audio: ${Object.keys(FORMATOS).join(', ')}`)
  if (Number(req.headers['content-length']) > MAX_BYTES) throw demasiado()
  const libre = async () => {
    const actual = await buscar(carpeta, nombre)
    if (actual && !sustituir) throw new Aviso(409, `Ya hay un archivo llamado "${actual}"`)
    return actual ?? nombre
  }
  await libre()

  const provisional = join(subidas(carpeta), randomUUID())
  try {
    await mkdir(subidas(carpeta), { recursive: true })
    const f = await open(provisional, 'wx+')
    try {
      let total = 0
      // Sin destruir la petición: si se corta aquí, todavía hay que contestar.
      for await (const trozo of req.iterator({ destroyOnReturn: false })) {
        total += trozo.length
        if (total > MAX_BYTES) throw demasiado()
        await f.appendFile(trozo)
      }
      const { buffer } = await f.read(Buffer.alloc(12), 0, 12, 0)
      if (esHeic(buffer)) throw new Aviso(400, HEIC)
      if (!EMPIEZA[formato](buffer)) throw new Aviso(400, `"${nombre}" está dañado o no es lo que dice su extensión`)
    } finally {
      await f.close()
    }
    return await enFila(async () => {
      const final = await libre() // otra subida puede haber llegado antes con el mismo nombre
      await reintentar(() => rename(provisional, join(carpeta, final)))
      return final
    })
  } catch (e) {
    await rm(provisional, { force: true }).catch(() => {})
    if (e instanceof Aviso || req.destroyed) throw e
    throw new Aviso(500, `No se puede guardar "${nombre}" (${codigo(e)}): revisa el espacio y si está abierto en otro programa`)
  }
}

export async function borrarMaterial(carpeta: string, pedido: string) {
  const nombre = await buscar(carpeta, pedido) // solo vale un nombre de la lista: nunca una ruta
  if (!nombre) throw new Aviso(404, 'Ese archivo ya no está')
  await reintentar(() => rm(join(carpeta, nombre), { force: true })).catch((e) => {
    throw new Aviso(500, `No se puede borrar "${nombre}" (${codigo(e)}): ciérralo si está abierto en otro programa`)
  })
}
