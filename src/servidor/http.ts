import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, relative } from 'node:path'
import { z } from 'zod'
import type { Detalle, Empleado, Encargo, Evento, FichaMarca, Marca, Resumen } from '../compartido/tipos'
import type { Ejecutor } from './agente'
import { Almacen } from './almacen'
import { Aviso, codigo } from './aviso'
import { Directo } from './directo'
import { enviarEntrega, listarEntregas } from './entregas'
import { cargarFichas } from './fichas'
import { crearFila } from './fila'
import { borrarMaterial, limpiarSubidas, recibirMaterial, verMaterial } from './material'
import { Orquestador } from './orquestador'

const EQUIPO = '127.0.0.1'
const MAX_CUERPO = 256 * 1024
const MAX_ACTIVIDAD = 200
const CIERRE_MS = 20_000

const SEGURIDAD = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin', // otra web no puede ni incrustar una imagen de aquí
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cache-Control': 'no-store',
}
const TIPOS: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.glb': 'model/gltf-binary', '.png': 'image/png', '.svg': 'image/svg+xml',
}

const texto = (nombre: string, max: number, falta?: string) => {
  const t = z.string(`Falta ${nombre} o no es un texto`).max(max, `${nombre[0].toUpperCase()}${nombre.slice(1)} es demasiado largo (máximo ${max} letras)`)
  return falta ? t.refine((v) => v.trim(), falta) : t
}
const MARCA = z.strictObject({
  nombre: texto('el nombre', 200, 'Escribe el nombre de la marca'),
  tema: texto('el tema', 2000, 'Escribe de qué trata la marca'),
  publico: texto('el público', 2000),
  tono: texto('el tono', 2000),
  redes: z.array(texto('el nombre de cada red', 100), 'Las redes tienen que ser una lista de textos').max(20, 'Hay demasiadas redes (máximo 20)'),
  limites: texto('el texto de los límites', 5000),
}, 'La ficha de marca no es válida')
const FICHA = z.strictObject({ marca: MARCA, version: texto('la versión de la ficha', 64) }, 'La ficha de marca no es válida')
const versionDe = (marca: Marca | null) => createHash('sha256').update(JSON.stringify(marca)).digest('hex').slice(0, 16)
const ENCARGO = z.strictObject({ peticion: texto('el encargo', 20_000, 'Escribe qué quieres encargar') }, 'El encargo no es válido')
const RESPUESTA = z.strictObject({ texto: texto('la respuesta', 20_000, 'Escribe tu respuesta') }, 'La respuesta no es válida')
const NADA = z.strictObject({}, 'La petición no es válida')

export interface Opciones {
  /** Donde están empleados/ y skills/. */
  raiz: string
  /** Donde se guardan la marca, los encargos y el material. */
  datos: string
  /** La página ya construida. */
  web: string
  puerto: number
  ejecutar: Ejecutor
  demo?: boolean
  /** Se hace con el puerto ya nuestro y antes de atender a nadie. */
  preparar?: () => Promise<unknown>
}
export interface App {
  servidor: Server
  puerto: number
  /** Cuántos navegadores reciben eventos. */
  oyentes(): number
  /** Para el encargo en marcha, si lo hay, y cierra. */
  cerrar(limite?: number): Promise<'parado' | 'nada' | 'tarde'>
}

export async function abrirApp({ raiz, datos, web, puerto: pedido, ejecutar, demo = false, preparar }: Opciones): Promise<App> {
  const fichas = await cargarFichas(raiz)
  const empleados: Empleado[] = fichas.map(({ id, nombre, rol, caracter, skills }) => ({ id, nombre, rol, caracter, skills }))
  const almacen = new Almacen(datos)
  const material = join(datos, 'material')
  const orquestador = new Orquestador(almacen, fichas, ejecutar, (ev) => directo.emitir(limpiar(ev)), raiz, material)
  const enFilaMarca = crearFila()
  let directo: Directo
  let estaticos: Map<string, string>
  let cerrando = false

  // --- Peticiones ---

  /** Nuestras dos direcciones. Mirar el Host evita que otra web llegue aquí con un dominio que apunte a 127.0.0.1. */
  let propios: string[]
  function comprobarQuien(req: IncomingMessage) {
    const { host, origin } = req.headers
    const ajeno = !host || !propios.includes(host) || (origin !== undefined && !propios.some((p) => origin === `http://${p}`))
    if (ajeno) throw new Aviso(403, 'Esta petición viene de otra web')
    if (req.method !== 'GET' && !origin) throw new Aviso(403, 'Falta el origen de la petición')
  }

  const exigirTipo = (req: IncomingMessage, tipo: string) => {
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== tipo) throw new Aviso(415, `El contenido tiene que ser ${tipo}`)
  }
  const siCerrando = () => {
    if (cerrando) throw new Aviso(503, 'La app se está cerrando')
  }

  async function cuerpo<T>(req: IncomingMessage, esquema: z.ZodType<T>): Promise<T> {
    exigirTipo(req, 'application/json')
    const trozos: Buffer[] = []
    let total = 0
    for await (const trozo of req.iterator({ destroyOnReturn: false })) {
      total += trozo.length
      if (total > MAX_CUERPO) throw new Aviso(413, 'El texto es demasiado largo')
      trozos.push(trozo)
    }
    let dato: unknown
    try {
      dato = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(trozos)))
    } catch {
      throw new Aviso(400, 'La petición no se entiende')
    }
    const { success, data, error } = esquema.safeParse(dato)
    if (!success) throw new Aviso(400, error.issues[0].code === 'unrecognized_keys' ? 'La petición lleva datos de más' : error.issues[0].message)
    siCerrando() // también si ha empezado mientras llegaba el texto
    return data
  }

  const verMarca = async (): Promise<FichaMarca> => {
    const marca = await almacen.leerMarca()
    return { marca, version: versionDe(marca) }
  }
  const guardarMarca = ({ marca, version }: z.infer<typeof FICHA>) => enFilaMarca(async () => {
    if ((await verMarca()).version !== version) {
      throw new Aviso(409, 'La ficha se cambió desde otra ventana, así que esta no se ha guardado. Copia lo que quieras conservar, pulsa Cancelar y vuelve a abrirla')
    }
    await almacen.guardarMarca(marca)
  })

  // --- Encargos ---

  const leer = (id: string): Promise<Encargo> => almacen.leer(id).catch((e: Error) => {
    if (!e.cause) throw new Aviso(400, 'Ese id de encargo no es válido')
    if (codigo(e.cause) === 'ENOENT') throw new Aviso(404, 'Ese encargo no existe')
    throw e
  })

  /** Dice que sigue en marcha, pero no lo hace nadie: no se pudo guardar cómo acabó. */
  const roto = (e: Pick<Encargo, 'id' | 'estado'>, activoAntes: string | undefined) =>
    e.estado === 'en_curso' && ![activoAntes, orquestador.activo].includes(e.id)

  async function detalle(id: string): Promise<Detalle> {
    const { activo } = orquestador
    await leer(id)
    const actividad = (await almacen.leerRegistro(id)).slice(-MAX_ACTIVIDAD).map(limpiar)
    // Después del registro: el encargo se guarda antes de anotar, así nunca va por detrás de su actividad.
    const encargo = await leer(id)
    const entregas = await listarEntregas(almacen, id)
    if (roto(encargo, activo)) Object.assign(encargo, { estado: 'error', error: 'No se pudo guardar cómo acabó. Revisa el espacio en el disco' })
    for (const cosa of [encargo, ...encargo.tareas]) if (cosa.error) cosa.error = sinRutas(cosa.error)
    for (const t of encargo.tareas) t.peticion = sinRutas(t.peticion)
    for (const m of encargo.mensajes ?? []) if (m.de === 'jefe') m.texto = sinRutas(m.texto)
    if (encargo.pregunta) encargo.pregunta = sinRutas(encargo.pregunta)
    if (encargo.resumen) encargo.resumen = sinRutas(encargo.resumen)
    return { encargo, entregas, actividad }
  }

  /** Los mensajes de los demás módulos pueden llevar rutas completas de este PC. */
  const sinRutas = (mensaje: string) => mensaje.replaceAll(join(datos, '/'), '')
    .replace(/(['"])[A-Za-z]:[\\/][^'"\n]*\1/g, '…')
    // Sin comillas: hasta un espacio, salvo que la palabra siguiente todavía lleve una barra invertida ("Ana Gil\x").
    .replace(/(?<![A-Za-z])[A-Za-z]:[\\/](?:[^\s'"()]|[ ](?=[^\s'"()\\]*\\))*/g, '…')
  /** Un evento como sale hacia la pantalla: igual en la foto y en directo, o parecería otro. */
  const limpiar = (ev: Evento): Evento => (ev.texto ? { ...ev, texto: sinRutas(ev.texto) } : ev)

  // --- Rutas ---

  async function atender(req: IncomingMessage, res: ServerResponse) {
    const json = (dato: unknown, estado = 200) => {
      res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(dato))
    }
    const hecho = async (accion: Promise<unknown>) => {
      await accion
      json({})
    }
    const [camino, consulta] = req.url!.split('?', 2)
    if (!camino.startsWith('/api/')) return estatico(req, res, camino)
    const [recurso, id, accion, ...resto] = camino.slice(5).split('/').map(descifrar)
    if (resto.length && accion !== 'archivos') throw noExiste()
    const params = new URLSearchParams(consulta)

    switch (`${req.method} ${recurso}${id === undefined ? '' : '/:'}${accion === undefined ? '' : `/${accion}`}`) {
      case 'GET marca': return json(await verMarca())
      case 'PUT marca': return hecho(guardarMarca(await cuerpo(req, FICHA)))
      case 'GET empleados': return json(empleados)
      case 'GET eventos':
        siCerrando()
        return directo.conectar(res)
      case 'GET encargos': {
        const { activo } = orquestador
        return json((await almacen.listar()).map((e): Resumen => ({ id: e.id, creado: e.creado, peticion: e.peticion, estado: roto(e, activo) ? 'error' : e.estado })))
      }
      case 'POST encargos': return json({ id: await orquestador.encargar((await cuerpo(req, ENCARGO)).peticion) }, 201)
      case 'GET encargos/:': return json(await detalle(id))
      case 'POST encargos/:/responder': {
        const { texto } = await cuerpo(req, RESPUESTA)
        await leer(id)
        return hecho(orquestador.responder(id, texto))
      }
      case 'POST encargos/:/aprobar':
        await cuerpo(req, NADA)
        await leer(id)
        return hecho(orquestador.aprobar(id))
      case 'POST encargos/:/reintentar':
        await cuerpo(req, NADA)
        await leer(id)
        return hecho(orquestador.reintentar(id))
      case 'GET encargos/:/archivos': {
        await leer(id)
        let archivo: string
        try {
          archivo = almacen.ruta(id, resto.join('/'))
        } catch {
          throw new Aviso(400, 'Esa ruta no está permitida')
        }
        return enviarEntrega(req, res, archivo, resto.at(-1)!, params.has('descargar'))
      }
      case 'POST parar':
        await cuerpo(req, NADA)
        return hecho(orquestador.parar())
      case 'GET material': return json(await verMaterial(material))
      case 'POST material':
        exigirTipo(req, 'application/octet-stream')
        siCerrando()
        return json({ nombre: await recibirMaterial(req, material, params.get('nombre') ?? '', params.get('sustituir') === '1') }, 201)
      case 'DELETE material/:':
        await cuerpo(req, NADA)
        return hecho(borrarMaterial(material, id))
      default: throw noExiste()
    }
  }

  async function estatico(req: IncomingMessage, res: ServerResponse, camino: string) {
    const archivo = req.method === 'GET' ? estaticos.get(camino === '/' ? '/index.html' : camino) : undefined
    if (!archivo) throw noExiste()
    const dato = await readFile(archivo)
    res.writeHead(200, { 'Content-Type': TIPOS[extname(archivo)] ?? 'application/octet-stream' }).end(dato)
  }

  function fallar(req: IncomingMessage, res: ServerResponse, e: unknown) {
    if (res.headersSent || res.destroyed) return void res.destroy()
    let estado = 500
    let error = 'Ha fallado algo dentro de la app. Mira la ventana donde la abriste'
    if (e instanceof Aviso) [estado, error] = [e.estado, e.message]
    // Los errores propios son Error a secas, en español: sin causa, es que ahora no toca; con causa, ha fallado el disco.
    else if (e instanceof Error && e.name === 'Error' && !codigo(e)) [estado, error] = [e.cause ? 500 : 409, sinRutas(e.message)]
    if (estado === 500) console.error(e)
    res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error }))
    req.resume() // lo que falte por llegar se tira: así el navegador sí lee la respuesta
  }

  // --- Arranque ---

  let listo!: () => void
  const preparada = new Promise<void>((r) => { listo = r })
  const servidor = createServer((req, res) => {
    for (const [clave, valor] of Object.entries(SEGURIDAD)) res.setHeader(clave, valor)
    void (async () => {
      comprobarQuien(req)
      await preparada
      await atender(req, res)
    })().catch((e) => fallar(req, res, e))
  })
  await new Promise<void>((bien, mal) => {
    servidor.once('error', (e) => mal(codigo(e) === 'EADDRINUSE'
      ? new Error(`El puerto ${pedido} ya está ocupado. Seguramente la app ya está abierta: entra en http://${EQUIPO}:${pedido} o cierra la otra ventana antes de abrirla otra vez.`)
      : e))
    servidor.listen({ host: EQUIPO, port: pedido, exclusive: true }, bien)
  })
  const { port: puerto } = servidor.address() as AddressInfo
  propios = [`${EQUIPO}:${puerto}`, `localhost:${puerto}`]
  try {
    await preparar?.()
    const archivos = (await readdir(web, { recursive: true, withFileTypes: true })).filter((d) => d.isFile()).map((d) => join(d.parentPath, d.name))
    estaticos = new Map(archivos.map((a) => [`/${relative(web, a).replace(/\\/g, '/')}`, a])) // solo existe lo de esta lista
    await almacen.recuperar().catch((e: Error) => console.error(e.message)) // los demás encargos sí se han recuperado
    await limpiarSubidas(material).catch(() => {})
    directo = new Directo(fichas.map((f) => f.id), (await almacen.listar())[0], detalle, demo)
  } catch (e) {
    servidor.close()
    servidor.closeAllConnections()
    throw e
  }
  listo()

  return {
    servidor,
    puerto,
    oyentes: () => directo.cuantos,
    async cerrar(limite = CIERRE_MS) {
      cerrando = true
      const cerrado = new Promise((r) => servidor.close(r))
      let reloj: NodeJS.Timeout | undefined
      const resultado = await Promise.race([
        orquestador.parar().then(() => 'parado' as const, () => 'nada' as const),
        new Promise<'tarde'>((r) => { reloj = setTimeout(r, limite, 'tarde') }),
      ])
      clearTimeout(reloj)
      directo.cerrar()
      servidor.closeAllConnections()
      await cerrado
      return resultado
    },
  }
}

const noExiste = () => new Aviso(404, 'Eso no existe')

function descifrar(parte: string) {
  try {
    return decodeURIComponent(parte)
  } catch {
    throw new Aviso(400, 'La dirección no se entiende')
  }
}
