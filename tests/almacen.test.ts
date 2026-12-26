import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import * as fsp from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Encargo, Evento, Marca, Tarea } from '../src/compartido/tipos'
import { Almacen } from '../src/servidor/almacen'

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, rename: vi.fn(real.rename), readFile: vi.fn(real.readFile) }
})

let raiz: string
let fuera: string
let almacen: Almacen

beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), 'almacen-'))
  fuera = mkdtempSync(join(tmpdir(), 'fuera-'))
  almacen = new Almacen(raiz)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.mocked(fsp.rename).mockClear()
  for (const d of [raiz, fuera]) rmSync(d, { recursive: true, force: true })
})

const marca: Marca = {
  nombre: 'Marca de prueba', tema: 'cocina', publico: 'estudiantes',
  tono: 'cercano', redes: ['TikTok'], limites: 'sin alcohol',
}

const tarea = (id: string, estado: Tarea['estado']): Tarea =>
  ({ id, empleado: 'ideas', peticion: 'p', estado, devoluciones: 0, archivos: [`${id}.md`] })

const evento = (encargo: string, texto: string): Evento =>
  ({ fecha: '2026-12-25T10:00:00Z', encargo, tipo: 'mensaje', texto })

const carpetaDe = (id: string) => join(raiz, 'encargos', id)

test('guarda y relee la marca; sin archivo es null', async () => {
  expect(await almacen.leerMarca()).toBeNull()
  await almacen.guardarMarca(marca)
  expect(await new Almacen(raiz).leerMarca()).toEqual(marca)
})

test('una marca dañada da un error claro y no se toca', async () => {
  for (const malo of ['{ roto', '{"nombre":"x"}', 'null']) {
    writeFileSync(join(raiz, 'marca.json'), malo)
    await expect(almacen.leerMarca()).rejects.toThrow('marca.json está dañado')
    expect(readFileSync(join(raiz, 'marca.json'), 'utf8')).toBe(malo)
  }
})

test('crea, guarda y relee un encargo', async () => {
  const e = await almacen.crear('Un carrusel de café')
  expect(e).toMatchObject({ peticion: 'Un carrusel de café', estado: 'en_curso', tareas: [] })
  expect(e.id).toMatch(/^\d{4}-\d{2}-\d{2}-un-carrusel-de-cafe$/)
  expect(existsSync(join(carpetaDe(e.id), 'entregas'))).toBe(true)

  e.tareas.push(tarea('t1', 'hecha'))
  e.resumen = 'listo'
  await almacen.guardar(e)
  expect(await new Almacen(raiz).leer(e.id)).toEqual(e)
  expect(await almacen.listar()).toEqual([e])
  expect(readdirSync(carpetaDe(e.id)).sort()).toEqual(['encargo.json', 'entregas'])
})

test('la fecha del id es la de Madrid', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-31T23:30:00Z'))
  expect((await almacen.crear('uvas')).id).toBe('2027-01-01-uvas')
})

test('peticiones con símbolos, nombres reservados, vacías o largas crean carpetas válidas', async () => {
  for (const p of ['¿Qué? / año: 1', 'CON', '???', '..\\..\\x', 'palabra '.repeat(80)]) {
    const e = await almacen.crear(p)
    expect(e.id).toMatch(/^\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*$/)
    expect(e.id.length).toBeLessThanOrEqual(60)
    expect((await almacen.leer(e.id)).peticion).toBe(p)
  }
  expect(readdirSync(join(raiz, 'encargos'))).toHaveLength(5)
})

test('peticiones iguales, incluso a la vez, crean carpetas distintas', async () => {
  const hechos = await Promise.all([almacen.crear('CON'), almacen.crear('CON'), new Almacen(raiz).crear('CON')])
  expect(new Set(hechos.map((e) => e.id)).size).toBe(3)
  expect(await almacen.listar()).toHaveLength(3)
})

test('ruta devuelve una ruta absoluta dentro de entregas/', async () => {
  const { id } = await almacen.crear('x')
  const r = almacen.ruta(id, 'carrusel/lamina 1.png')
  expect(isAbsolute(r)).toBe(true)
  expect(relative(join(carpetaDe(id), 'entregas'), r)).toBe(join('carrusel', 'lamina 1.png'))
})

test.each([
  '', '.', '..', '../x', '..\\x', 'a/../../x', 'a//b', 'a/', '/x', '\\x', 'C:\\x', 'C:x',
  '\\\\servidor\\x', '//servidor/x', '\\\\?\\C:\\x', 'a.txt:x', 'CON', 'nul.txt', 'a/COM1.png',
  'lpt9', 'aux .md', 'x.', 'x ', '.. ', 'a?b', 'a*', 'a\0b',
])('ruta rechaza %j', async (mala) => {
  const { id } = await almacen.crear('x')
  expect(() => almacen.ruta(id, mala)).toThrow('Ruta no permitida')
})

test('ruta rechaza un enlace que apunte fuera, también si es entregas/', async () => {
  const { id } = await almacen.crear('x')
  const entregas = join(carpetaDe(id), 'entregas')
  symlinkSync(fuera, join(entregas, 'salida'), 'junction')
  expect(() => almacen.ruta(id, 'salida')).toThrow('Ruta no permitida')
  expect(() => almacen.ruta(id, 'salida/x.txt')).toThrow('Ruta no permitida')
  expect(() => almacen.ruta(id, 'salida/nueva/x.txt')).toThrow('Ruta no permitida')

  symlinkSync(join(fuera, 'no-existe'), join(entregas, 'colgado'), 'junction')
  expect(() => almacen.ruta(id, 'colgado/x.txt')).toThrow('Ruta no permitida')

  const otro = await almacen.crear('y')
  rmSync(join(carpetaDe(otro.id), 'entregas'), { recursive: true })
  symlinkSync(fuera, join(carpetaDe(otro.id), 'entregas'), 'junction')
  expect(() => almacen.ruta(otro.id, 'x.txt')).toThrow('Ruta no permitida')
})

test('ruta admite un enlace que se queda dentro de entregas/', async () => {
  const { id } = await almacen.crear('x')
  const entregas = join(carpetaDe(id), 'entregas')
  mkdirSync(join(entregas, 'a'))
  symlinkSync(join(entregas, 'a'), join(entregas, 'b'), 'junction')
  expect(almacen.ruta(id, 'b/x.txt')).toBe(join(entregas, 'b', 'x.txt'))
})

test('todos los métodos rechazan un id que no sea una carpeta de encargo', async () => {
  const e = await almacen.crear('x')
  for (const id of ['', '..', '../x', '..\\x', 'C:\\x', `${e.id}/..`, `${e.id}:x`, 'CON']) {
    expect(() => almacen.ruta(id, 'a.txt')).toThrow('Id de encargo no válido')
    await expect(almacen.leer(id)).rejects.toThrow('Id de encargo no válido')
    await expect(almacen.guardar({ ...e, id })).rejects.toThrow('Id de encargo no válido')
    await expect(almacen.registrar(id, evento(id, 'a'))).rejects.toThrow('Id de encargo no válido')
  }
})

test('un encargo que no existe da error en español y no se crea', async () => {
  const id = '2026-01-01-nada'
  await expect(almacen.leer(id)).rejects.toThrow(`No se puede leer el encargo ${id}`)
  await expect(almacen.guardar({ id, creado: '', peticion: '', estado: 'en_curso', tareas: [] })).rejects.toThrow('No se puede guardar')
  await expect(almacen.registrar(id, evento(id, 'a'))).rejects.toThrow('No se puede anotar')
  expect(existsSync(carpetaDe(id))).toBe(false)
})

test('guardados y eventos solapados quedan en orden', async () => {
  const e = await almacen.crear('x')
  const textos = Array.from({ length: 30 }, (_, i) => `${i}\nfin`)
  await Promise.all(textos.flatMap((t) => {
    e.resumen = t
    return [almacen.guardar(e), almacen.registrar(e.id, evento(e.id, t))]
  }))
  expect((await almacen.leer(e.id)).resumen).toBe(textos.at(-1))
  const lineas = readFileSync(join(carpetaDe(e.id), 'registro.jsonl'), 'utf8').trimEnd().split('\n')
  expect(lineas.map((l) => JSON.parse(l).texto)).toEqual(textos)
})

test('reintenta si Windows rechaza el renombrado un momento', async () => {
  const e = await almacen.crear('x')
  const ocupado = Object.assign(new Error('ocupado'), { code: 'EPERM' })
  vi.mocked(fsp.rename).mockRejectedValueOnce(ocupado).mockRejectedValueOnce(Object.assign(new Error(), { code: 'EBUSY' }))
  await almacen.guardar({ ...e, resumen: 'ok' })
  expect((await almacen.leer(e.id)).resumen).toBe('ok')
})

test('aguanta un par de segundos si otro programa tiene abierto el encargo', async () => {
  const e = await almacen.crear('x')
  for (let i = 0; i < 10; i++) vi.mocked(fsp.rename).mockRejectedValueOnce(Object.assign(new Error('ocupado'), { code: 'EPERM' }))
  await almacen.guardar({ ...e, resumen: 'ok' })
  expect((await almacen.leer(e.id)).resumen).toBe('ok')
})

test('guardar no falla aunque la página lea sin parar', async () => {
  const e = await almacen.crear('x')
  await almacen.guardarMarca(marca)
  let seguir = true
  const lectores = Array.from({ length: 8 }, async (_, i) => {
    while (seguir) await (i % 4 === 0 ? almacen.listar() : i % 4 === 1 ? almacen.leerMarca() : almacen.leer(e.id))
  })
  try {
    for (let i = 0; i < 40; i++) {
      await almacen.guardar({ ...e, resumen: String(i) })
      await almacen.guardarMarca({ ...marca, tono: String(i) })
    }
  } finally {
    seguir = false
    await Promise.all(lectores)
  }
  expect((await almacen.leer(e.id)).resumen).toBe('39')
  expect((await almacen.leerMarca())?.tono).toBe('39')
}, 30_000)

test('unas lecturas bloqueadas no retrasan ni el registro ni los guardados', async () => {
  const e = await almacen.crear('x')
  const real = vi.mocked(fsp.readFile).getMockImplementation()!
  vi.mocked(fsp.readFile).mockRejectedValue(Object.assign(new Error('ocupado'), { code: 'EBUSY' }))
  const lecturas = Array.from({ length: 6 }, () => almacen.leer(e.id).catch((x: Error) => x.message))
  const t = Date.now()
  await almacen.registrar(e.id, evento(e.id, 'a'))
  await almacen.guardar({ ...e, resumen: 'ok' })
  expect(Date.now() - t).toBeLessThan(500)
  vi.mocked(fsp.readFile).mockImplementation(real)
  await Promise.all(lecturas)
  expect((await almacen.leer(e.id)).resumen).toBe('ok')
}, 30_000)

test('un guardado bloqueado no retrasa el registro ni las lecturas, y el siguiente no se le adelanta', async () => {
  const e = await almacen.crear('x')
  const real = vi.mocked(fsp.rename).getMockImplementation()!
  vi.mocked(fsp.rename).mockRejectedValue(Object.assign(new Error('ocupado'), { code: 'EPERM' }))
  const guardados = ['uno', 'dos'].map((resumen) => almacen.guardar({ ...e, resumen }))
  await vi.waitFor(() => expect(fsp.rename).toHaveBeenCalled())
  const t = Date.now()
  await almacen.registrar(e.id, evento(e.id, 'a'))
  expect(await almacen.leer(e.id)).toEqual(e) // entero, el de antes
  expect(Date.now() - t).toBeLessThan(500)
  vi.mocked(fsp.rename).mockImplementation(real)
  await Promise.all(guardados)
  expect((await almacen.leer(e.id)).resumen).toBe('dos')
})

test('si el renombrado no se puede, avisa claro, conserva lo anterior y sigue funcionando', async () => {
  const e = await almacen.crear('x')
  const real = vi.mocked(fsp.rename).getMockImplementation()!
  vi.mocked(fsp.rename).mockRejectedValue(Object.assign(new Error('ocupado'), { code: 'EPERM' }))
  await expect(almacen.guardar({ ...e, resumen: 'no' })).rejects.toThrow(/^No se puede guardar el encargo \S+ \(EPERM\)/) // sin la ruta ni el mensaje en inglés
  vi.mocked(fsp.rename).mockImplementation(real)
  expect(await almacen.leer(e.id)).toEqual(e)
  expect(readdirSync(carpetaDe(e.id)).sort()).toEqual(['encargo.json', 'entregas'])
  await almacen.guardar({ ...e, resumen: 'sí' })
  expect((await almacen.leer(e.id)).resumen).toBe('sí')
})

test('un encargo.json dañado no rompe listar y se avisa', async () => {
  const bueno = await almacen.crear('bueno')
  const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const malos = ['{ roto', 'null', '{}', JSON.stringify(bueno)]
  for (const [i, malo] of malos.entries()) {
    const { id } = await almacen.crear(`malo ${i}`)
    writeFileSync(join(carpetaDe(id), 'encargo.json'), malo)
  }
  expect(await almacen.listar()).toEqual([bueno])
  expect(aviso).toHaveBeenCalledTimes(malos.length)
  expect(aviso.mock.calls[0][0]).toContain('encargo.json')
})

test('recuperar pasa lo que estaba en curso a error y conserva los archivos', async () => {
  const e = await almacen.crear('a medias')
  e.tareas = [tarea('t1', 'hecha'), tarea('t2', 'en_curso'), tarea('t3', 'pendiente')]
  await almacen.guardar(e)
  writeFileSync(almacen.ruta(e.id, 't2.md'), 'medio hecho')
  const espera: Encargo = { ...(await almacen.crear('pregunta')), estado: 'esperando_luis', pregunta: '¿Cuál?' }
  await almacen.guardar(espera)

  await new Almacen(raiz).recuperar()

  const r = await almacen.leer(e.id)
  expect(r).toMatchObject({ estado: 'error', error: 'Se cerró la app' })
  expect(r.tareas.map((t) => t.estado)).toEqual(['hecha', 'error', 'pendiente'])
  expect(r.tareas[1]).toMatchObject({ error: 'Se cerró la app', archivos: ['t2.md'] })
  expect(readFileSync(almacen.ruta(e.id, 't2.md'), 'utf8')).toBe('medio hecho')
  expect(await almacen.leer(espera.id)).toEqual(espera)
})

test('si no se puede crear la carpeta del encargo, lo dice en español y sin la ruta', async () => {
  writeFileSync(join(raiz, 'encargos'), 'un archivo donde debería ir la carpeta')
  const error = await almacen.crear('x').catch((e: Error) => e.message)
  expect(error).toMatch(/^No se puede crear el encargo \(E\w+\)/)
  expect(error).not.toContain(raiz)
})

test('sin encargos, listar y recuperar no fallan', async () => {
  await almacen.recuperar()
  expect(await almacen.listar()).toEqual([])
})

const fallo = (code: string) => Object.assign(new Error(code), { code })

test('un evento nuevo empieza línea propia tras una línea partida', async () => {
  const { id } = await almacen.crear('x')
  const registro = join(carpetaDe(id), 'registro.jsonl')
  writeFileSync(registro, '{"tipo":')
  await almacen.registrar(id, evento(id, 'nuevo'))
  await almacen.registrar(id, evento(id, 'otro'))
  const leidos = readFileSync(registro, 'utf8').split('\n').flatMap((l) => {
    try { return [JSON.parse(l).texto] } catch { return [] }
  })
  expect(leidos).toEqual(['nuevo', 'otro'])
  expect(readFileSync(registro, 'utf8')).not.toContain('\n\n')
})

test.each(['EBUSY', 'EPERM', 'EACCES'])('si marca.json no se puede leer (%s) no dice que esté dañado', async (code) => {
  await almacen.guardarMarca(marca)
  const real = vi.mocked(fsp.readFile).getMockImplementation()!
  vi.mocked(fsp.readFile).mockRejectedValue(fallo(code))
  const error = await almacen.leerMarca().catch((e: Error) => e.message)
  vi.mocked(fsp.readFile).mockImplementation(real)
  expect(error).toContain('No se puede leer marca.json')
  expect(error).not.toMatch(/dañado|bórralo/)
})

test('guardarMarca rechaza una marca mal formada sin tocar la anterior', async () => {
  await almacen.guardarMarca(marca)
  for (const mala of [null, {}, { ...marca, redes: 'TikTok' }, { ...marca, tono: undefined }]) {
    await expect(almacen.guardarMarca(mala as unknown as Marca)).rejects.toThrow('La marca no es válida')
  }
  expect(await almacen.leerMarca()).toEqual(marca)
})

test('recuperar sigue con los demás si uno falla y los nombra', async () => {
  const ids = []
  for (const p of ['uno', 'dos', 'tres']) ids.push((await almacen.crear(p)).id)
  const real = vi.mocked(fsp.rename).getMockImplementation()!
  vi.mocked(fsp.rename).mockImplementation(async (de, a) => {
    if (String(a).includes('-dos')) throw fallo('EACCES')
    return real(de, a)
  })
  const error = await almacen.recuperar().catch((e: Error) => e.message)
  vi.mocked(fsp.rename).mockImplementation(real)
  expect(error).toContain(ids[1])
  expect(error).not.toContain(ids[0])
  expect(error).not.toContain(ids[2])
  expect((await Promise.all(ids.map((id) => almacen.leer(id)))).map((e) => e.estado)).toEqual(['error', 'en_curso', 'error'])
})

test('reintenta la lectura si Windows bloquea el archivo un momento', async () => {
  const e = await almacen.crear('x')
  await almacen.guardarMarca(marca)
  vi.mocked(fsp.readFile).mockRejectedValueOnce(fallo('EBUSY')).mockRejectedValueOnce(fallo('EPERM'))
  expect(await almacen.listar()).toEqual([e])
  vi.mocked(fsp.readFile).mockRejectedValueOnce(fallo('EPERM'))
  expect(await almacen.leerMarca()).toEqual(marca)
})

test('listar va de más nuevo a más antiguo, con el id como desempate numérico', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-25T08:00:00Z'))
  const antiguo = await almacen.crear('zeta')
  expect(antiguo.creado).toBe('2026-12-25T08:00:00.000Z')
  vi.setSystemTime(new Date('2026-12-25T09:00:00Z'))
  const iguales = []
  for (let i = 0; i < 10; i++) iguales.push((await almacen.crear('alfa')).id)
  expect((await almacen.listar()).map((e) => e.id)).toEqual([...iguales.reverse(), antiguo.id])
})
