import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as esperar } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Evento, IdEmpleado, Marca } from '../src/compartido/tipos'
import type { Ejecutor, Peticion } from '../src/servidor/agente'
import { Almacen } from '../src/servidor/almacen'
import { abrirApp, type App } from '../src/servidor/http'

const marca: Marca = { nombre: 'Prueba', tema: 'cocina', publico: 'todos', tono: 'cercano', redes: ['TikTok'], limites: '' }
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const MB = 1024 * 1024

type Usar = (nombre: string, args?: Record<string, unknown>) => Promise<string>
type Papel = (usar: Usar, p: Peticion) => Promise<unknown>
let papeles: Partial<Record<IdEmpleado, Papel>>
const ejecutar: Ejecutor = async (p) => {
  await papeles[p.ficha.id]!(async (nombre, args = {}) => {
    const r = await p.herramientas.find((h) => h.name === nombre)!.handler(args, {})
    return (r.content[0] as { text: string }).text
  }, p)
  return { texto: 'listo' }
}
const terminar: Papel = (usar) => usar('terminar', { resumen: 'Todo hecho' })
const hastaQueLoParen: Papel = (_, p) => new Promise((_, no) => p.senal.addEventListener('abort', () => no(new Error('cancelado'))))

let datos: string
let web: string
let app: App
let almacen: Almacen
let conexiones: http.ClientRequest[]

const abrir = (mas: object = {}) => abrirApp({ raiz: process.cwd(), datos, web, puerto: 0, ejecutar, ...mas })
const origen = () => `http://127.0.0.1:${app.puerto}`

interface Respuesta { estado: number; cabeceras: http.IncomingHttpHeaders; cuerpo: Buffer; json: any }
function pedir(metodo: string, path: string, { cuerpo, cabeceras = {} }: { cuerpo?: unknown; cabeceras?: Record<string, string | undefined> } = {}) {
  return new Promise<Respuesta>((bien, mal) => {
    const envio = cuerpo === undefined ? (metodo === 'GET' ? '' : '{}') : Buffer.isBuffer(cuerpo) || typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)
    const headers = Object.fromEntries(Object.entries({
      ...(metodo !== 'GET' && { origin: origen(), 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(envio)) }), ...cabeceras,
    }).filter(([, v]) => v !== undefined)) as Record<string, string>
    const req = http.request({ host: '127.0.0.1', port: app.puerto, method: metodo, path, headers, agent: false }, (res) => {
      const trozos: Buffer[] = []
      res.on('data', (d) => trozos.push(d)).on('error', mal).on('end', () => {
        const todo = Buffer.concat(trozos)
        const esJson = String(res.headers['content-type']).startsWith('application/json')
        bien({ estado: res.statusCode!, cabeceras: res.headers, cuerpo: todo, json: esJson ? JSON.parse(String(todo)) : undefined })
      })
    })
    req.on('error', mal)
    req.end(envio)
  })
}
const subir = (nombre: string, cuerpo: Buffer, mas = '', cabeceras = {}) =>
  pedir('POST', `/api/material?nombre=${encodeURIComponent(nombre)}${mas}`, { cuerpo, cabeceras: { 'content-type': 'application/octet-stream', ...cabeceras } })
const encargar = async (peticion = 'Hazme algo') => (await pedir('POST', '/api/encargos', { cuerpo: { peticion } })).json.id as string
const estadoDe = async (id: string) => (await pedir('GET', `/api/encargos/${id}`)).json.encargo.estado as string
const hasta = (id: string, estado: string) => vi.waitFor(async () => expect(await estadoDe(id)).toBe(estado), { timeout: 5000 })

interface Mensaje { tipo: string; dato: any }
/** Un navegador que escucha los eventos. */
function oir() {
  const mensajes: Mensaje[] = []
  let resto = ''
  const oyente = { mensajes, cerrado: false, req: undefined as unknown as http.ClientRequest }
  oyente.req = http.get({ host: '127.0.0.1', port: app.puerto, path: '/api/eventos', agent: false }, (res) => {
    res.setEncoding('utf8').on('data', (d) => {
      const partes = (resto + d).split('\n\n')
      resto = partes.pop()!
      for (const p of partes) {
        const tipo = /^event: (.*)$/m.exec(p)?.[1]
        if (tipo) mensajes.push({ tipo, dato: JSON.parse(/^data: (.*)$/m.exec(p)![1]) })
      }
    })
    res.on('close', () => { oyente.cerrado = true }).on('error', () => {})
  })
  oyente.req.on('error', () => { oyente.cerrado = true })
  conexiones.push(oyente.req)
  return oyente
}
const eventosDe = (m: Mensaje[]) => m.filter((x) => x.tipo === 'evento').map((x) => x.dato.evento as Evento)

beforeEach(async () => {
  datos = mkdtempSync(join(tmpdir(), 'http-'))
  web = join(datos, 'web')
  mkdirSync(join(web, 'assets'), { recursive: true })
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>x</title>')
  writeFileSync(join(web, 'assets', 'a.js'), 'let a')
  almacen = new Almacen(datos)
  await almacen.guardarMarca(marca)
  papeles = { jefe: terminar, ideas: (usar) => usar('guardar_archivo', { ruta: 'ideas.md', contenido: 'hola' }) }
  conexiones = []
  app = await abrir()
})
afterEach(async () => {
  for (const c of conexiones) c.destroy()
  await app.cerrar()
  vi.restoreAllMocks()
  rmSync(datos, { recursive: true, force: true, maxRetries: 5 })
})

// --- Quién puede llamar ---

test('escucha solo en 127.0.0.1', () => {
  expect((app.servidor.address() as AddressInfo).address).toBe('127.0.0.1')
})

const RUTAS: [string, string][] = [
  ['GET', '/'], ['GET', '/assets/a.js'], ['GET', '/api/marca'], ['PUT', '/api/marca'], ['GET', '/api/empleados'], ['GET', '/api/encargos'],
  ['POST', '/api/encargos'], ['GET', '/api/encargos/x'], ['POST', '/api/encargos/x/responder'], ['POST', '/api/encargos/x/aprobar'],
  ['POST', '/api/encargos/x/reintentar'], ['POST', '/api/parar'], ['GET', '/api/material'], ['POST', '/api/material'],
  ['DELETE', '/api/material/x.png'], ['GET', '/api/encargos/x/archivos/a.md'], ['GET', '/api/eventos'], ['GET', '/no-existe'],
]
test.each(RUTAS)('%s %s rechaza un Host o un Origin ajenos', async (metodo, ruta) => {
  for (const host of ['evil.example', `evil.example:${app.puerto}`, '127.0.0.1', `127.0.0.1.evil.example:${app.puerto}`]) {
    expect((await pedir(metodo, ruta, { cabeceras: { host } })).estado, host).toBe(403)
  }
  for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1:1', `https://127.0.0.1:${app.puerto}`]) {
    const r = await pedir(metodo, ruta, { cabeceras: { origin } })
    expect(r.estado, origin).toBe(403)
    expect(r.cabeceras['access-control-allow-origin']).toBeUndefined()
  }
})

test('vale tanto 127.0.0.1 como localhost', async () => {
  const local = `localhost:${app.puerto}`
  expect((await pedir('GET', '/', { cabeceras: { host: local } })).estado).toBe(200)
  expect((await pedir('PUT', '/api/marca', { cuerpo: { marca, version: await versionDeMarca() }, cabeceras: { host: local, origin: `http://${local}` } })).estado).toBe(200)
})

test('lo que cambia algo exige nuestro Origin y su tipo de contenido', async () => {
  for (const [metodo, ruta] of RUTAS.filter(([m]) => m !== 'GET')) {
    expect((await pedir(metodo, ruta, { cabeceras: { origin: undefined } })).estado, ruta).toBe(403)
    for (const tipo of ['text/plain', 'application/x-www-form-urlencoded', undefined]) {
      expect((await pedir(metodo, ruta, { cabeceras: { 'content-type': tipo } })).estado, `${ruta} ${tipo}`).toBe(415)
    }
  }
  expect(await almacen.listar()).toEqual([])
})

test('todas las respuestas llevan las cabeceras de seguridad', async () => {
  for (const [metodo, ruta] of RUTAS.filter(([, r]) => r !== '/api/eventos')) {
    const { cabeceras } = await pedir(metodo, ruta)
    const csp = cabeceras['content-security-policy']
    expect(csp, ruta).toContain("default-src 'none'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).not.toMatch(/unsafe|https?:|\*/)
    expect(cabeceras).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' })
  }
})

// --- Datos que llegan ---

const versionDeMarca = async () => (await pedir('GET', '/api/marca')).json.version as string
const guardarMarca = (nueva: unknown, version: string) => pedir('PUT', '/api/marca', { cuerpo: { marca: nueva, version } })

test('la marca se guarda validada y se lee', async () => {
  const nueva = { ...marca, nombre: 'Otra' }
  expect((await guardarMarca(nueva, await versionDeMarca())).estado).toBe(200)
  expect((await pedir('GET', '/api/marca')).json).toEqual({ marca: nueva, version: expect.any(String) })
  const version = await versionDeMarca()
  for (const mala of [[], null, 'x', {}, { ...marca, nombre: ' ' }, { ...marca, redes: 'TikTok' }, { ...marca, extra: 1 }, { ...marca, tono: 'x'.repeat(5000) }]) {
    const r = await guardarMarca(mala, version)
    expect(r.estado, JSON.stringify(mala).slice(0, 60)).toBe(400)
    expect(r.json.error).toMatch(/^[^{[]{5,150}$/)
  }
  expect((await pedir('PUT', '/api/marca', { cuerpo: '{"a' })).estado).toBe(400)
  expect((await pedir('PUT', '/api/marca', { cuerpo: { marca: { ...marca, limites: 'x'.repeat(300_000) }, version } })).estado).toBe(413)
  expect(await almacen.leerMarca()).toEqual(nueva)
})

test('una ficha de marca vieja no deshace los cambios de otra ventana', async () => {
  const vieja = await versionDeMarca()
  const buena = { ...marca, limites: 'Nada de política' }
  expect((await guardarMarca(buena, vieja)).estado).toBe(200)
  const r = await guardarMarca({ ...marca, tono: 'otro' }, vieja)
  expect([r.estado, r.json.error]).toEqual([409, expect.stringContaining('otra ventana')])
  expect(await almacen.leerMarca()).toEqual(buena)
  const version = await versionDeMarca()
  const dos = await Promise.all(['a', 'b'].map((nombre) => guardarMarca({ ...marca, nombre }, version)))
  expect(dos.map((x) => x.estado).sort()).toEqual([200, 409])
  expect((await pedir('PUT', '/api/marca', { cuerpo: { marca } })).estado).toBe(400)
})

test('las rutas de este PC no llegan a la pantalla ni repiten eventos', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  papeles.ideas = async () => { throw new Error(`EPERM: operation not permitted, rename '${datos}\\x.tmp' -> 'C:\\Users\\Ana Gil\\b.json' en D:\\Mis cosas\\c.txt y C:/Users/ana/d`) }
  papeles.jefe = async (usar) => {
    for (let i = 0; i < 6; i++) await usar('delegar', { empleado: 'ideas', peticion: 'Lee C:\\Users\\ana\\notas.txt' })
    throw new Error('Falla C:\\Users\\ana\\e.txt')
  }
  const primero = oir()
  await vi.waitFor(() => expect(primero.mensajes).toHaveLength(1))
  const id = await encargar()
  const oyentes: ReturnType<typeof oir>[] = []
  while (await estadoDe(id) === 'en_curso') oyentes.push(oir())
  oyentes.push(oir())
  await vi.waitFor(() => { for (const o of [primero, ...oyentes]) expect(o.mensajes.at(-1)?.dato.estados.jefe).toBe('error') })
  const { json, cuerpo } = await pedir('GET', `/api/encargos/${id}`)
  for (const todo of [String(cuerpo), JSON.stringify([primero, ...oyentes].map((o) => o.mensajes))]) {
    expect(todo).not.toMatch(/Users|Ana Gil|Gil|cosas|c\.txt|http-/i)
    expect(todo).toContain('EPERM')
  }
  expect(json.encargo.tareas[0].error).toContain('EPERM')
  expect(json.encargo.tareas[0].peticion).toBe('Lee …')
  for (const o of oyentes) expect([...o.mensajes[0].dato.detalle.actividad, ...eventosDe(o.mensajes)]).toEqual(json.actividad)
})

test('lo ya hablado con Tomás tampoco lleva rutas de este PC', async () => {
  papeles.jefe = async (usar) => { await usar('preguntar', { texto: '¿Uso C:\\Users\\ana\\foto.png?' }) }
  const id = await encargar()
  await vi.waitFor(async () => expect(await estadoDe(id)).toBe('esperando_luis'))
  papeles.jefe = hastaQueLoParen
  expect((await pedir('POST', `/api/encargos/${id}/responder`, { cuerpo: { texto: 'Sí' } })).estado).toBe(200)
  const { json, cuerpo } = await pedir('GET', `/api/encargos/${id}`)
  expect(json.encargo.mensajes).toEqual([{ de: 'jefe', texto: '¿Uso …' }, { de: 'luis', texto: 'Sí' }])
  expect(String(cuerpo)).not.toContain('Users')
})

test('los errores no enseñan rutas ni detalles internos', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  writeFileSync(join(datos, 'marca.json'), '{')
  for (const r of [await pedir('GET', '/api/marca'), await pedir('POST', '/api/encargos', { cuerpo: { peticion: 'x' } })]) {
    expect(r.estado).toBe(500)
    expect(r.json.error).toContain('marca.json está dañado')
    expect(Object.keys(r.json)).toEqual(['error'])
    expect(String(r.cuerpo)).not.toMatch(/[A-Z]:\\|http-|SyntaxError|at /)
  }
})

test('las fichas del equipo llegan sin sus instrucciones', async () => {
  const { json } = await pedir('GET', '/api/empleados')
  expect(json).toHaveLength(9)
  expect(json[0]).toEqual({ id: 'jefe', nombre: 'Tomás Rueda', rol: 'Jefe orquestador', caracter: ['Resolutivo', 'Exigente'], skills: ['Dividir encargos', 'Delegar', 'Revisar'] })
})

// --- Encargos ---

test('el jefe puede delegar en Hugo', async () => {
  papeles.tecnico = (usar) => usar('guardar_archivo', { ruta: 'guia-conexion.md', contenido: 'pasos' })
  papeles.jefe = async (usar, p) => {
    await usar('delegar', { empleado: 'tecnico', peticion: 'Cómo se conecta un calendario' })
    await terminar(usar, p)
  }
  const id = await encargar()
  await hasta(id, 'esperando_luis')
  const { encargo } = (await pedir('GET', `/api/encargos/${id}`)).json
  expect(encargo.tareas).toMatchObject([{ empleado: 'tecnico', estado: 'hecha', archivos: ['guia-conexion.md'] }])
})

test('un encargo pregunta, se responde, se aprueba y sale en la lista', async () => {
  papeles.jefe = (usar) => usar('preguntar', { texto: '¿Para quién?' })
  const id = await encargar('Uno')
  await hasta(id, 'esperando_luis')
  expect((await pedir('POST', `/api/encargos/${id}/aprobar`)).estado).toBe(409)
  papeles.jefe = terminar
  expect((await pedir('POST', `/api/encargos/${id}/responder`, { cuerpo: { texto: '' } })).estado).toBe(400)
  expect((await pedir('POST', `/api/encargos/${id}/responder`, { cuerpo: { texto: 'Para todos' } })).estado).toBe(200)
  await vi.waitFor(async () => expect((await almacen.leer(id)).resumen).toBe('Todo hecho'))
  await vi.waitFor(async () => expect((await pedir('POST', `/api/encargos/${id}/aprobar`)).estado).toBe(200))
  expect((await pedir('GET', '/api/encargos')).json).toMatchObject([{ id, peticion: 'Uno', estado: 'aprobado' }])
  expect((await pedir('POST', '/api/parar')).estado).toBe(409)
})

test('un id mal escrito da 400 y uno que no existe 404', async () => {
  for (const [metodo, final] of [['GET', ''], ['POST', '/aprobar'], ['POST', '/reintentar'], ['GET', '/archivos/a.md']]) {
    expect((await pedir(metodo, `/api/encargos/CON${final}`)).estado).toBe(400)
    expect((await pedir(metodo, `/api/encargos/%2e%2e%5cx${final}`)).estado).toBe(400)
    const r = await pedir(metodo, `/api/encargos/2026-01-01-nada${final}`)
    expect([r.estado, r.json.error]).toEqual([404, 'Ese encargo no existe'])
  }
})

test('de dos encargos a la vez solo entra uno', async () => {
  papeles.jefe = hastaQueLoParen
  const r = await Promise.all([1, 2].map((n) => pedir('POST', '/api/encargos', { cuerpo: { peticion: `Encargo ${n}` } })))
  expect(r.map((x) => x.estado).sort()).toEqual([201, 409])
  expect(r.find((x) => x.estado === 409)!.json.error).toBe('Ya hay un encargo en marcha')
  expect(await almacen.listar()).toHaveLength(1)
  expect((await pedir('POST', '/api/parar')).estado).toBe(200)
  expect((await almacen.listar())[0].estado).toBe('parado')
})

test('un encargo cuyo final no se pudo guardar sale con error y se puede reintentar', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const guardar = Almacen.prototype.guardar
  const disco = vi.spyOn(Almacen.prototype, 'guardar').mockImplementation(function (this: Almacen, e) {
    return e.estado === 'en_curso' ? guardar.call(this, e) : Promise.reject(new Error('No se puede guardar'))
  })
  const id = await encargar()
  await vi.waitFor(async () => expect((await pedir('GET', `/api/encargos/${id}`)).json.encargo).toMatchObject({ estado: 'error', error: expect.stringContaining('guardar') }))
  expect((await almacen.leer(id)).estado).toBe('en_curso')
  expect((await pedir('GET', '/api/encargos')).json[0].estado).toBe('error')
  disco.mockRestore()
  papeles.jefe = hastaQueLoParen
  expect((await pedir('POST', `/api/encargos/${id}/reintentar`)).estado).toBe(200)
  expect(await estadoDe(id)).toBe('en_curso')
  expect((await pedir('GET', '/api/encargos')).json[0].estado).toBe('en_curso')
})

test('aprobar un encargo anterior no cambia el estado de quien espera en el actual', async () => {
  const primero = await encargar('Uno')
  await hasta(primero, 'esperando_luis')
  papeles.jefe = (usar) => usar('preguntar', { texto: '¿?' })
  const segundo = await encargar('Dos')
  await hasta(segundo, 'esperando_luis')
  const a = oir()
  await vi.waitFor(() => expect(a.mensajes[0]?.dato).toMatchObject({ actual: segundo, estados: { jefe: 'esperando' } }))
  expect((await pedir('POST', `/api/encargos/${primero}/aprobar`)).estado).toBe(200)
  await vi.waitFor(() => expect(eventosDe(a.mensajes).at(-1)?.tipo).toBe('fin'))
  expect(a.mensajes.at(-1)!.dato).toMatchObject({ actual: segundo, estados: { jefe: 'esperando' } })
})

// --- Entregas ---

const conEntregas = async (archivos: Record<string, string | Buffer>) => {
  const e = await almacen.crear('Con entregas')
  await almacen.guardar({ ...e, estado: 'esperando_luis', resumen: 'x' })
  for (const [ruta, dato] of Object.entries(archivos)) {
    mkdirSync(join(datos, 'encargos', e.id, 'entregas', ruta, '..'), { recursive: true })
    writeFileSync(join(datos, 'encargos', e.id, 'entregas', ruta), dato)
  }
  return { id: e.id, url: (r: string) => `/api/encargos/${e.id}/archivos/${r}`, disco: (r: string) => join(datos, 'encargos', e.id, 'entregas', r) }
}

test('una ruta fuera del encargo recibe 400', async () => {
  const { url } = await conEntregas({ 'a.md': 'hola' })
  for (const mala of ['..%2F..%2Fencargo.json', '../../encargo.json', '..%5C..%5Cencargo.json', '%2e%2e/encargo.json', 'C:%5CWindows%5Cwin.ini', '%5C%5Cservidor%5Cx', 'a.md:flujo', 'CON', 'a.md%00.png', '', '%ZZ', '%E0%A4%A']) {
    const r = await pedir('GET', url(mala))
    expect([mala, r.estado]).toEqual([mala, 400])
    expect(String(r.cuerpo)).not.toContain(tmpdir())
  }
  expect((await pedir('GET', url('no-existe.md'))).estado).toBe(404)
  for (const r of ['/..%2f..%2fpackage.json', '/../package.json', '/assets/..%5c..%5cmarca.json', '/assets']) expect((await pedir('GET', r)).estado, r).toBe(404)
})

test('lista lo que hay de verdad en entregas, sin restos', async () => {
  const { id } = await conEntregas({ 'guion.md': 'hola', 'carrusel/lamina-01.png': PNG, 'carrusel/lamina-01.png.0f8fad5b-d9cb-469f-a165-70867728950e.old': 'x', 'video.mp4.0f8fad5b-d9cb-469f-a165-70867728950e.tmp': 'x' })
  const { entregas } = (await pedir('GET', `/api/encargos/${id}`)).json
  expect(entregas).toMatchObject([{ ruta: 'carrusel/lamina-01.png', bytes: 16, clase: 'imagen' }, { ruta: 'guion.md', bytes: 4, clase: 'texto' }])
})

test('HTML, SVG y lo desconocido se descargan; lo demás se puede ver', async () => {
  const { url } = await conEntregas({ 'a.html': '<script>1</script>', 'a.SVG': '<svg/>', 'a.xhtml': 'x', 'a.exe': 'x', 'a.constructor': 'x', 'a.__proto__': 'x', 'sin': 'x', 'a.png': PNG, 'año 1.md': '# <b>é</b>', 'a.mp4': 'x' })
  for (const r of ['a.html', 'a.SVG', 'a.xhtml', 'a.exe', 'a.constructor', 'a.__proto__', 'sin']) {
    const { cabeceras } = await pedir('GET', url(r))
    expect(cabeceras['content-type'], r).toBe('application/octet-stream')
    expect(cabeceras['content-disposition']).toBe(`attachment; filename*=UTF-8''${r}`)
  }
  const texto = await pedir('GET', url(encodeURIComponent('año 1.md')))
  expect(texto.cabeceras['content-type']).toBe('text/plain; charset=utf-8')
  expect(texto.cabeceras['content-disposition']).toBeUndefined()
  expect(String(texto.cuerpo)).toBe('# <b>é</b>')
  expect((await pedir('GET', url('a.png'))).cabeceras['content-type']).toBe('image/png')
  expect((await pedir('GET', url('a.mp4'))).cabeceras['content-type']).toBe('video/mp4')
  expect((await pedir('GET', url('a.png?descargar=1'))).cabeceras['content-disposition']).toContain('attachment')
})

test('Range permite saltar dentro de un vídeo', async () => {
  const { url } = await conEntregas({ 'v.mp4': '0123456789', 'vacio.mp4': '' })
  const rango = async (range: string, r = 'v.mp4') => {
    const { estado, cabeceras, cuerpo } = await pedir('GET', url(r), { cabeceras: { range } })
    return [estado, cabeceras['content-range'], String(cuerpo)]
  }
  expect(await rango('bytes=2-4')).toEqual([206, 'bytes 2-4/10', '234'])
  expect(await rango('bytes=7-')).toEqual([206, 'bytes 7-9/10', '789'])
  expect(await rango('bytes=7-999')).toEqual([206, 'bytes 7-9/10', '789'])
  expect(await rango('bytes=-3')).toEqual([206, 'bytes 7-9/10', '789'])
  expect((await rango('bytes=10-')).slice(0, 2)).toEqual([416, 'bytes */10'])
  expect((await rango('bytes=-0')).slice(0, 2)).toEqual([416, 'bytes */10'])
  expect((await rango('bytes=0-', 'vacio.mp4')).slice(0, 2)).toEqual([416, 'bytes */0'])
  for (const raro of ['bytes=4-2', 'bytes=-', 'bytes=0-1,4-5', 'x']) expect(await rango(raro), raro).toEqual([200, undefined, '0123456789'])
  expect((await pedir('GET', url('v.mp4'))).cabeceras).toMatchObject({ 'accept-ranges': 'bytes', 'content-length': '10' })
})

test('un vídeo a medio ver no impide sustituirlo por el corregido', async () => {
  const { url, disco } = await conEntregas({ 'v.mp4': Buffer.alloc(30 * MB, 1) })
  const res = await new Promise<http.IncomingMessage>((r) => conexiones.push(http.get({ host: '127.0.0.1', port: app.puerto, path: url('v.mp4'), agent: false }, r)))
  res.on('error', () => {})
  await esperar(200) // sin leer: el navegador tiene el vídeo en pausa
  writeFileSync(disco('nuevo'), 'corregido')
  renameSync(disco('nuevo'), disco('v.mp4'))
  const cortada = new Promise((r) => res.on('close', () => r(res.complete)))
  res.resume()
  expect(await cortada).toBe(false) // nunca mezcla los dos
})

// --- Material ---

const enMaterial = () => (existsSync(join(datos, 'material')) ? readdirSync(join(datos, 'material'), { recursive: true }).filter((n) => n !== '.subidas') : [])
const ftyp = (marca: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${marca}`), Buffer.alloc(12)])

test('admite los formatos que entiende crear_video, los lista y los borra', async () => {
  const buenos: Record<string, Buffer> = {
    'a.png': PNG, 'a.JPG': Buffer.from('ffd8ffe0', 'hex'), 'a.jpeg': Buffer.from('ffd8ffe1', 'hex'), 'a.webp': Buffer.from('RIFF\0\0\0\0WEBPVP8 '),
    'a.mp4': ftyp('isom'), 'a.mov': ftyp('qt  '), 'viejo.mov': Buffer.from('\0\0\0\x08wide\0\0\0\0mdat'), 'a.webm': Buffer.from('1a45dfa3', 'hex'),
    'a.mp3': Buffer.from('ID3\x04'), 'b.mp3': Buffer.from('fffb9000', 'hex'), 'a.wav': Buffer.from('RIFF\0\0\0\0WAVEfmt '), 'mi voz ñ.m4a': ftyp('M4A '),
  }
  for (const [n, b] of Object.entries(buenos)) expect([n, (await subir(n, b)).estado]).toEqual([n, 201])
  const { json } = await pedir('GET', '/api/material')
  expect(json.map((m: any) => m.nombre).sort()).toEqual(Object.keys(buenos).sort())
  expect(json.find((m: any) => m.nombre === 'a.png').bytes).toBe(16)
  expect((await pedir('DELETE', `/api/material/${encodeURIComponent('mi voz ñ.m4a')}`)).estado).toBe(200)
  expect(enMaterial()).not.toContain('mi voz ñ.m4a')
  for (const [n, estado] of [['no.png', 404], ['..%2Fmarca.json', 404], ['.subidas', 404]] as const) expect((await pedir('DELETE', `/api/material/${n}`)).estado).toBe(estado)
  expect(existsSync(join(datos, 'marca.json'))).toBe(true)
})

test('rechaza otros tipos, disfraces, HEIC y nombres peligrosos sin dejar restos', async () => {
  const casos: [string, Buffer, RegExp][] = [
    ['a.html', Buffer.from('<html>'), /imagen, vídeo o audio/], ['a.svg', Buffer.from('<svg/>'), /imagen, vídeo o audio/], ['sin', PNG, /imagen, vídeo o audio/], ['a.constructor', PNG, /imagen, vídeo o audio/], ['a.__proto__', PNG, /imagen, vídeo o audio/],
    ['a.png', Buffer.from('<html><script>'), /no es lo que dice su extensión/], ['a.jpg', PNG, /no es lo que dice/], ['a.mp4', Buffer.from('MZ'), /no es lo que dice/],
    ['a.mp4', Buffer.from('#EXTM3U\nfile:///c'), /no es lo que dice/], ['a.wav', Buffer.from('RIFF\0\0\0\0WEBPVP8 '), /no es lo que dice/], ['a.png', Buffer.alloc(0), /no es lo que dice/],
    ['foto.HEIC', ftyp('heic'), /JPG/], ['foto.jpg', ftyp('heic'), /JPG/], ['foto.mp4', ftyp('mif1'), /JPG/],
    ['CON.png', PNG, /nombre/], ['../a.png', PNG, /nombre/], ['..\\a.png', PNG, /nombre/], ['a:b.png', PNG, /nombre/], ['a\u202egnp.png', PNG, /nombre/], [`${'x'.repeat(200)}.png`, PNG, /nombre/], ['', PNG, /nombre/],
  ]
  for (const [nombre, cuerpo, mensaje] of casos) {
    const r = await subir(nombre, cuerpo)
    expect([nombre, r.estado]).toEqual([nombre, 400])
    expect(r.json.error).toMatch(mensaje)
  }
  expect(enMaterial()).toEqual([])
  expect(existsSync(join(datos, 'a.png'))).toBe(false)
})

test('no pisa un archivo sin decirlo, tampoco si cambia solo en mayúsculas', async () => {
  await subir('foto.png', PNG)
  const otra = Buffer.concat([PNG, PNG])
  const r = await subir('FOTO.png', otra)
  expect([r.estado, r.json.error]).toEqual([409, 'Ya hay un archivo llamado "foto.png"'])
  expect(readFileSync(join(datos, 'material', 'foto.png'))).toEqual(PNG)
  expect((await subir('FOTO.png', otra, '&sustituir=1')).estado).toBe(201)
  expect(enMaterial()).toHaveLength(1)
  expect(readFileSync(join(datos, 'material', 'foto.png'))).toEqual(otra)
})

test('dos subidas a la vez con el mismo nombre no se pisan', async () => {
  for (let i = 0; i < 10; i++) {
    const nombres = [`foto${i}.png`, `FOTO${i}.png`]
    const r = await Promise.all(nombres.map((n, j) => subir(n, Buffer.concat([PNG, Buffer.from([j])]))))
    expect(r.map((x) => x.estado).sort()).toEqual([201, 409])
    const gana = r.findIndex((x) => x.estado === 201)
    expect(readFileSync(join(datos, 'material', nombres[gana]))[16]).toBe(gana)
  }
})

test('un material de más de 200 MB se corta mientras llega, diga o no su tamaño', async () => {
  const r = await new Promise<number>((bien, mal) => {
    const req = http.request({ host: '127.0.0.1', port: app.puerto, method: 'POST', path: '/api/material?nombre=a.png', agent: false,
      headers: { origin: origen(), 'content-type': 'application/octet-stream', 'content-length': 200 * MB + 1 } }, (res) => { bien(res.statusCode!); req.destroy() })
    req.on('error', mal).flushHeaders()
  })
  expect(r).toBe(413)
  const estado = await new Promise<number>((bien, mal) => {
    const req = http.request({ host: '127.0.0.1', port: app.puerto, method: 'POST', path: '/api/material?nombre=a.png', agent: false,
      headers: { origin: origen(), 'content-type': 'application/octet-stream', connection: 'keep-alive' } }, (res) => { bien(res.statusCode!); req.destroy() })
    req.on('error', mal)
    req.write(PNG)
    let n = 0
    const seguir = () => { while (n++ < 260 && !req.destroyed) if (!req.write(Buffer.alloc(MB))) return void req.once('drain', seguir) }
    seguir() // nunca acaba: la respuesta tiene que llegar antes
  })
  expect(estado).toBe(413)
  await vi.waitFor(() => expect(enMaterial()).toEqual([]))
}, 30_000)

test('una subida cortada no deja nada', async () => {
  const req = http.request({ host: '127.0.0.1', port: app.puerto, method: 'POST', path: '/api/material?nombre=a.png', agent: false,
    headers: { origin: origen(), 'content-type': 'application/octet-stream', 'content-length': 5 * MB } })
  req.on('error', () => {})
  req.write(Buffer.concat([PNG, Buffer.alloc(MB)]))
  await vi.waitFor(() => expect(enMaterial()).toHaveLength(1)) // a medias, aparte
  expect((await pedir('GET', '/api/material')).json).toEqual([])
  req.destroy()
  await vi.waitFor(() => expect(enMaterial()).toEqual([]))
})

// --- Eventos ---

test('dos navegadores reciben lo mismo y quien vuelve recibe el estado actual', async () => {
  const [a, b] = [oir(), oir()]
  await vi.waitFor(() => expect([a, b].map((x) => x.mensajes[0]?.tipo)).toEqual(['foto', 'foto']))
  expect(a.mensajes[0].dato).toMatchObject({ detalle: null, demo: false, estados: { jefe: 'libre', ideas: 'libre' } })
  papeles.jefe = async (usar) => {
    await usar('delegar', { empleado: 'ideas', peticion: 'Ideas' })
    await usar('terminar', { resumen: 'Listo' })
  }
  const id = await encargar()
  await vi.waitFor(() => expect(a.mensajes.at(-1)?.dato.estados.jefe).toBe('esperando'))
  await vi.waitFor(() => expect(b.mensajes).toHaveLength(a.mensajes.length))
  expect(a.mensajes).toEqual(b.mensajes)
  expect(eventosDe(a.mensajes)).toEqual(await almacen.leerRegistro(id))
  const c = oir()
  await vi.waitFor(() => expect(c.mensajes).toHaveLength(1))
  expect(c.mensajes[0].dato).toMatchObject({ actual: id, estados: { jefe: 'esperando', ideas: 'libre' }, detalle: { encargo: { id, resumen: 'Listo' }, entregas: [{ ruta: 'ideas.md' }] } })
  expect(c.mensajes[0].dato.detalle.actividad).toEqual(await almacen.leerRegistro(id))
})

test('entre la foto y los eventos en directo no falta ni se repite nada', async () => {
  papeles.jefe = async (usar) => {
    for (let i = 0; i < 12; i++) await usar('delegar', { empleado: 'ideas', peticion: `Tarea ${i}` })
    await usar('terminar', { resumen: 'Listo' })
  }
  const id = await encargar()
  const oyentes: ReturnType<typeof oir>[] = []
  while (await estadoDe(id) === 'en_curso') oyentes.push(oir(), oir())
  await vi.waitFor(() => { for (const o of oyentes) expect(o.mensajes.at(-1)?.dato.estados.jefe).toBe('esperando') }, 10_000)
  const registro = await almacen.leerRegistro(id)
  expect(registro.length).toBeGreaterThan(60)
  expect(oyentes.length).toBeGreaterThan(4)
  for (const o of oyentes) {
    expect(o.mensajes[0].tipo).toBe('foto')
    expect([...o.mensajes[0].dato.detalle.actividad, ...eventosDe(o.mensajes)]).toEqual(registro)
  }
}, 30_000)

test('un navegador que no lee no frena el encargo y se le desconecta', async () => {
  let cerrado = false
  const lento = http.get({ host: '127.0.0.1', port: app.puerto, path: '/api/eventos', agent: false }, (res) => { res.on('error', () => {}).on('close', () => { cerrado = true }) })
  conexiones.push(lento.on('error', () => { cerrado = true }))
  await vi.waitFor(() => expect(app.oyentes()).toBe(1))
  papeles.jefe = async (usar) => {
    for (let i = 0; i < 10; i++) await usar('delegar', { empleado: 'ideas', peticion: 'x'.repeat(MB) })
    await usar('terminar', { resumen: 'Listo' })
  }
  const id = await encargar()
  await vi.waitFor(async () => expect((await almacen.leer(id)).estado).toBe('esperando_luis'), { timeout: 15_000, interval: 200 })
  expect(app.oyentes()).toBe(0)
  lento.destroy()
  await vi.waitFor(() => expect(cerrado).toBe(true))
}, 20_000)

test('al irse un navegador se deja de escribirle', async () => {
  const a = oir()
  await vi.waitFor(() => expect(app.oyentes()).toBe(1))
  a.req.destroy()
  await vi.waitFor(() => expect(app.oyentes()).toBe(0))
})

// --- Arranque y cierre ---

test('cerrar a mitad de un encargo lo para antes y no admite otro', async () => {
  papeles.jefe = hastaQueLoParen
  const id = await encargar()
  const a = oir()
  await vi.waitFor(() => expect(a.mensajes).not.toHaveLength(0))
  const cierre = app.cerrar()
  await expect(cierre).resolves.toBe('parado')
  expect((await almacen.leer(id)).estado).toBe('parado')
  await vi.waitFor(() => expect(a.cerrado).toBe(true))
  await expect(pedir('GET', '/')).rejects.toThrow('ECONNREFUSED')
})

test('si el encargo no se deja parar, el cierre no espera para siempre', async () => {
  let soltar!: () => void
  papeles.jefe = () => new Promise<void>((r) => { soltar = r })
  await encargar()
  await vi.waitFor(() => expect(soltar).toBeDefined())
  await expect(app.cerrar(100)).resolves.toBe('tarde')
  soltar()
})

test('una segunda copia no arranca ni toca los encargos', async () => {
  papeles.jefe = hastaQueLoParen
  const id = await encargar()
  const preparar = vi.fn()
  await expect(abrir({ puerto: app.puerto, preparar })).rejects.toThrow(`El puerto ${app.puerto} ya está ocupado`)
  expect(preparar).not.toHaveBeenCalled()
  expect(await estadoDe(id)).toBe('en_curso')
})

test('al abrir recupera lo que quedó a medias y limpia las subidas cortadas', async () => {
  await app.cerrar()
  const e = await almacen.crear('A medias')
  mkdirSync(join(datos, 'material', '.subidas'), { recursive: true })
  writeFileSync(join(datos, 'material', '.subidas', 'x'), 'x')
  app = await abrir()
  expect((await pedir('GET', `/api/encargos/${e.id}`)).json.encargo).toMatchObject({ estado: 'error', error: 'Se cerró la app' })
  expect(enMaterial()).toEqual([])
  const a = oir()
  await vi.waitFor(() => expect(a.mensajes[0]?.dato).toMatchObject({ actual: e.id, estados: { jefe: 'error' } }))
})
