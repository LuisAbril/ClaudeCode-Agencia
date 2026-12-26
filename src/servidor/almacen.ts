import { randomUUID } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { appendFile, mkdir, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as esperar } from 'node:timers/promises'
import type { Encargo, Evento, Marca } from '../compartido/tipos'
import { crearFila } from './fila'

const ID = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/
// Nombres que Windows trata como dispositivos, con o sin extensión.
const RESERVADO = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i
// Vacío (también rutas absolutas y UNC), "..", ":" (unidades y flujos alternativos) y finales que Windows recorta.
const NO_VALE = /^$|[<>:"|?*\x00-\x1f]|[. ]$/

/** Vale como nombre de una sola carpeta o archivo en Windows. */
export const nombreValido = (nombre: string) => !NO_VALE.test(nombre) && !RESERVADO.test(nombre)

const codigo = (e: unknown) => (e as NodeJS.ErrnoException).code
const json = (dato: unknown) => JSON.stringify(dato, null, 2) + '\n'

function validar(id: string) {
  if (!ID.test(id)) throw new Error(`Id de encargo no válido: ${JSON.stringify(id)}`)
}

function dentro(base: string, ruta: string) {
  const r = relative(base, ruta)
  return r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r)
}

/** Windows niega leer o renombrar un momento si el antivirus u otro proceso tiene el archivo abierto. Con 12 intentos se rinde a los 2,6 s; con 6, a los 0,6 s. */
export async function reintentar<T>(operacion: () => Promise<T>, intentos = 12): Promise<T> {
  for (let intento = 1; ; intento++) {
    try {
      return await operacion()
    } catch (e) {
      if (intento === intentos || !['EPERM', 'EBUSY'].includes(codigo(e)!)) throw e
      await esperar(intento * 40)
    }
  }
}

/** Un cierre brusco puede dejar la última línea a medias. */
async function lineaAMedias(archivo: string): Promise<boolean> {
  const f = await open(archivo).catch((e) => {
    if (codigo(e) === 'ENOENT') return null
    throw e
  })
  if (!f) return false
  try {
    const { size } = await f.stat()
    if (!size) return false
    const { buffer } = await f.read(Buffer.alloc(1), 0, 1, size - 1)
    return buffer[0] !== 0x0a
  } finally {
    await f.close()
  }
}

function esMarca(m: any): m is Marca {
  return ['nombre', 'tema', 'publico', 'tono', 'limites'].every((c) => typeof m?.[c] === 'string')
    && Array.isArray(m.redes) && m.redes.every((r: unknown) => typeof r === 'string')
}

export class Almacen {
  private raiz: string
  private filas = new Map<string, ReturnType<typeof crearFila>>()

  constructor(raiz: string) {
    this.raiz = resolve(raiz)
  }

  async leerMarca(): Promise<Marca | null> {
    const archivo = join(this.raiz, 'marca.json')
    let texto: string
    try {
      texto = await this.leerTexto(archivo)
    } catch (e) {
      if (codigo(e) === 'ENOENT') return null
      throw new Error(`No se puede leer marca.json (${codigo(e)}): cierra lo que lo tenga abierto o revisa sus permisos (${archivo})`, { cause: e })
    }
    try {
      const marca = JSON.parse(texto)
      if (!esMarca(marca)) throw new Error('le faltan campos')
      return marca
    } catch (e) {
      throw new Error(`marca.json está dañado: corrígelo o bórralo (${archivo})`, { cause: e })
    }
  }

  async guardarMarca(m: Marca): Promise<void> {
    if (!esMarca(m)) throw new Error('La marca no es válida: nombre, tema, público, tono y límites deben ser texto, y redes una lista de textos')
    const texto = json(m)
    await this.escribirEnFila('marca', 'No se puede guardar marca.json', async () => {
      await mkdir(this.raiz, { recursive: true })
      await this.escribir(join(this.raiz, 'marca.json'), texto)
    })
  }

  async crear(peticion: string): Promise<Encargo> {
    const fecha = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' })
    const nombre = peticion.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-/, '').slice(0, 40).replace(/-$/, '') || 'encargo'
    const fallo = (causa: unknown) =>
      new Error(`No se puede crear el encargo (${codigo(causa)}): revisa el espacio y los permisos de la carpeta encargos/`, { cause: causa })
    await mkdir(join(this.raiz, 'encargos'), { recursive: true }).catch((e) => { throw fallo(e) })
    let id = `${fecha}-${nombre}`
    for (let n = 2; ; n++) {
      try {
        await mkdir(this.carpeta(id)) // sin recursive: falla si ya existe, así no la comparten dos encargos
        break
      } catch (e) {
        if (codigo(e) !== 'EEXIST') throw fallo(e)
        id = `${fecha}-${nombre}-${n}`
      }
    }
    await mkdir(join(this.carpeta(id), 'entregas')).catch((e) => { throw fallo(e) })
    const encargo: Encargo = { id, creado: new Date().toISOString(), peticion, estado: 'en_curso', tareas: [] }
    await this.guardar(encargo)
    return encargo
  }

  async guardar(e: Encargo): Promise<void> {
    validar(e.id)
    const texto = json(e) // la foto de ahora, aunque el objeto cambie mientras espera su turno
    await this.escribirEnFila(e.id, `No se puede guardar el encargo ${e.id}`, () =>
      this.escribir(join(this.carpeta(e.id), 'encargo.json'), texto))
  }

  async leer(id: string): Promise<Encargo> {
    validar(id)
    const archivo = join(this.carpeta(id), 'encargo.json')
    try {
      const e = JSON.parse(await this.leerTexto(archivo))
      if (e?.id !== id || typeof e.creado !== 'string' || typeof e.estado !== 'string' || !Array.isArray(e.tareas) || !e.tareas.every((t: unknown) => t && typeof t === 'object')) {
        throw new Error('no tiene la forma de un encargo')
      }
      return e
    } catch (causa) {
      throw new Error(`No se puede leer el encargo ${id} (${codigo(causa) ?? 'encargo.json está dañado'})`, { cause: causa })
    }
  }

  async listar(): Promise<Encargo[]> {
    const entradas = await readdir(join(this.raiz, 'encargos'), { withFileTypes: true }).catch((e) => {
      if (codigo(e) === 'ENOENT') return []
      throw e
    })
    const encargos = await Promise.all(entradas.filter((d) => d.isDirectory()).map((d) =>
      this.leer(d.name).catch((e: Error) => {
        console.warn(`Se omite ${join(this.carpeta(d.name), 'encargo.json')}: ${e.message}`)
        return null
      })))
    return encargos.filter((e) => e !== null).sort((a, b) =>
      b.creado.localeCompare(a.creado) || b.id.localeCompare(a.id, undefined, { numeric: true }))
  }

  async registrar(id: string, ev: Evento): Promise<void> {
    validar(id)
    const linea = JSON.stringify(ev) + '\n'
    // Se añade al final: renombrar obligaría a reescribir todo el registro en cada evento.
    await this.escribirEnFila(`${id}/registro`, `No se puede anotar en el registro del encargo ${id}`, async () => {
      const archivo = join(this.carpeta(id), 'registro.jsonl')
      await appendFile(archivo, (await lineaAMedias(archivo) ? '\n' : '') + linea)
    })
  }

  /** Los eventos anotados. Se salta una línea que un cierre brusco dejara a medias. */
  async leerRegistro(id: string): Promise<Evento[]> {
    validar(id)
    const texto = await this.leerTexto(join(this.carpeta(id), 'registro.jsonl')).catch((e) => {
      if (codigo(e) === 'ENOENT') return ''
      throw new Error(`No se puede leer el registro del encargo ${id} (${codigo(e)})`, { cause: e })
    })
    return texto.split('\n').flatMap((linea) => {
      try { return [JSON.parse(linea) as Evento] } catch { return [] }
    })
  }

  ruta(id: string, relativa: string): string {
    validar(id)
    const no = (causa?: unknown) => new Error(`Ruta no permitida: ${JSON.stringify(relativa)}`, { cause: causa })
    const partes = relativa.split(/[\\/]/)
    if (!partes.every(nombreValido)) throw no()

    const final = join(this.carpeta(id), 'entregas', ...partes)
    try {
      // Recorre lo que ya existe: un enlace o junction no puede sacar la ruta de entregas/.
      const raiz = realpathSync.native(this.raiz)
      const entregas = join(raiz, 'encargos', id, 'entregas')
      let actual = raiz
      for (const [i, parte] of ['encargos', id, 'entregas', ...partes].entries()) {
        actual = join(actual, parte)
        if (!lstatSync(actual, { throwIfNoEntry: false })) break
        const real = realpathSync.native(actual) // un enlace roto lanza aquí
        // Hasta entregas/ no se admite ningún desvío; por debajo, solo los que no salen.
        if (i < 3 ? relative(actual, real) !== '' : !dentro(entregas, real)) throw no()
      }
    } catch (e) {
      throw no(e)
    }
    return final
  }

  /** Al arrancar: lo que quedó en curso ya no lo está haciendo nadie. */
  async recuperar(): Promise<void> {
    const fallidos: string[] = []
    const causas: unknown[] = []
    for (const e of await this.listar()) {
      const cortadas = e.tareas.filter((t) => t.estado === 'en_curso')
      if (!cortadas.length && e.estado !== 'en_curso') continue
      for (const t of cortadas) Object.assign(t, { estado: 'error', error: 'Se cerró la app' })
      if (e.estado === 'en_curso') Object.assign(e, { estado: 'error', error: 'Se cerró la app' })
      await this.guardar(e).catch((causa) => {
        fallidos.push(e.id)
        causas.push(causa)
      })
    }
    if (fallidos.length) throw new AggregateError(causas, `No se han podido recuperar estos encargos: ${fallidos.join(', ')}`)
  }

  private carpeta(id: string) {
    return join(this.raiz, 'encargos', id)
  }

  /**
   * Windows no deja sustituir un archivo abierto, y si la página lee sin parar no hay reintento que encuentre un hueco:
   * leer un archivo y renombrar encima van de uno en uno. Hace fila cada intento, no la espera entre intentos.
   */
  private accederA<T>(archivo: string, accion: () => Promise<T>): Promise<T> {
    return reintentar(() => this.enFila(archivo, accion))
  }

  private leerTexto(archivo: string) {
    return this.accederA(archivo, () => readFile(archivo, 'utf8'))
  }

  /** Escribe en un temporal y renombra: el archivo queda entero, el de antes o el nuevo. */
  private async escribir(archivo: string, texto: string) {
    const temporal = `${archivo}.${randomUUID()}.tmp`
    try {
      await writeFile(temporal, texto, { flush: true })
      await this.accederA(archivo, () => rename(temporal, archivo))
    } catch (e) {
      await rm(temporal, { force: true }).catch(() => {})
      throw e
    }
  }

  private enFila<T>(clave: string, accion: () => Promise<T>): Promise<T> {
    let fila = this.filas.get(clave)
    if (!fila) this.filas.set(clave, fila = crearFila())
    return fila(accion)
  }

  /**
   * Un guardado espera al anterior con todos sus reintentos: si se adelantara, el viejo pisaría al nuevo.
   * El registro lleva su propia fila: quien necesita guardar antes de anotar ya espera al guardado.
   */
  private escribirEnFila(clave: string, error: string, escritura: () => Promise<void>): Promise<void> {
    return this.enFila(clave, escritura).catch((causa) => {
      throw new Error(`${error} (${codigo(causa) ?? 'fallo del disco'}): revisa el espacio y si está abierto en otro programa`, { cause: causa })
    })
  }
}
