import { open, readdir, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, relative } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Entrega } from '../compartido/tipos'
import type { Almacen } from './almacen'
import { Aviso, codigo } from './aviso'
import { porExtension } from './video'

/** Lo único que el navegador puede abrir. HTML, SVG y lo desconocido no están: podrían llevar código. */
const VISIBLES: Record<string, [Entrega['clase'], string]> = {
  png: ['imagen', 'image/png'], jpg: ['imagen', 'image/jpeg'], jpeg: ['imagen', 'image/jpeg'], webp: ['imagen', 'image/webp'], gif: ['imagen', 'image/gif'],
  mp4: ['video', 'video/mp4'], webm: ['video', 'video/webm'],
  mp3: ['audio', 'audio/mpeg'], wav: ['audio', 'audio/wav'], m4a: ['audio', 'audio/mp4'],
  ...Object.fromEntries(['md', 'txt', 'csv', 'json', 'srt', 'vtt'].map((e) => [e, ['texto', 'text/plain; charset=utf-8']])),
}
const tipoDe = (ruta: string) => porExtension(VISIBLES, ruta)
const TROZO = 1024 * 1024

/** Lo que hay de verdad en entregas/, sin los provisionales de un carrusel o un vídeo a medias. */
export async function listarEntregas(a: Almacen, id: string): Promise<Entrega[]> {
  const carpeta = dirname(a.ruta(id, 'x'))
  const entradas = await readdir(carpeta, { recursive: true, withFileTypes: true }).catch((e) => {
    if (codigo(e) === 'ENOENT') return []
    throw e
  })
  const entregas = await Promise.all(entradas.filter((d) => d.isFile() && !/\.(tmp|old)$/i.test(d.name)).map(async (d) => {
    const ruta = relative(carpeta, `${d.parentPath}/${d.name}`).replace(/\\/g, '/')
    const s = await stat(a.ruta(id, ruta)).catch(() => null) // se acaba de sustituir o borrar
    return s && { ruta, bytes: s.size, version: s.mtimeMs, clase: tipoDe(ruta)?.[0] ?? 'otro' as const }
  }))
  return entregas.filter((e) => e !== null).sort((x, y) => x.ruta.localeCompare(y.ruta, 'es', { numeric: true }))
}

/** `bytes=a-b` como [a, b]; undefined si no pide un tramo que se entienda, y null si queda fuera del archivo. */
function tramo(rango: string | undefined, total: number): [number, number] | null | undefined {
  const [, a, b] = /^bytes=(\d*)-(\d*)$/.exec(rango ?? '') ?? []
  if (!a && !b) return
  if (!a) return Number(b) && total ? [Math.max(0, total - Number(b)), total - 1] : null
  if (b && Number(b) < Number(a)) return
  return Number(a) < total ? [Number(a), Math.min(b ? Number(b) : Infinity, total - 1)] : null
}

/** Abre y cierra en cada trozo: con un vídeo en pausa, Windows no dejaría sustituirlo por el corregido. */
async function* leer(archivo: string, desde: number, hasta: number, version: number) {
  for (let i = desde; i <= hasta;) {
    const f = await open(archivo)
    let trozo: Buffer
    try {
      if ((await f.stat()).mtimeMs !== version) throw new Error('El archivo ha cambiado mientras se enviaba')
      const { bytesRead, buffer } = await f.read(Buffer.alloc(Math.min(TROZO, hasta - i + 1)), 0, null, i)
      trozo = buffer.subarray(0, bytesRead)
    } finally {
      await f.close()
    }
    if (!trozo.length) throw new Error('El archivo se ha acortado mientras se enviaba')
    i += trozo.length
    yield trozo // ya cerrado: aquí se puede quedar esperando mucho
  }
}

export async function enviarEntrega(req: IncomingMessage, res: ServerResponse, archivo: string, nombre: string, descargar: boolean) {
  const s = await stat(archivo).catch((e) => {
    if (['ENOENT', 'ENOTDIR'].includes(codigo(e)!)) return null
    throw e
  })
  if (!s?.isFile()) throw new Aviso(404, 'Ese archivo no existe')
  const visible = tipoDe(nombre)
  res.setHeader('Content-Type', visible?.[1] ?? 'application/octet-stream')
  if (!visible || descargar) {
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(nombre).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`)
  }
  res.setHeader('Accept-Ranges', 'bytes')
  const parte = tramo(req.headers.range, s.size)
  if (parte === null) {
    res.writeHead(416, { 'Content-Range': `bytes */${s.size}` }).end()
    return
  }
  const [a, b] = parte ?? [0, s.size - 1]
  res.writeHead(parte ? 206 : 200, { 'Content-Length': b - a + 1, ...(parte && { 'Content-Range': `bytes ${a}-${b}/${s.size}` }) })
  await pipeline(Readable.from(leer(archivo, a, b, s.mtimeMs)), res)
}
