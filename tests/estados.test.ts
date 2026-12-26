import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import type { Detalle, Encargo, EstadoEmpleado, Evento, IdEmpleado } from '../src/compartido/tipos'
import { Almacen } from '../src/servidor/almacen'
import { ejecutorDemo } from '../src/servidor/demo'
import { Directo } from '../src/servidor/directo'
import { cargarFichas } from '../src/servidor/fichas'
import { Orquestador } from '../src/servidor/orquestador'
import { ajustar, reducir, vistaDe } from '../src/web/estados'

const inicio = vistaDe(['jefe', 'video', 'ideas'])
const ev = (tipo: Evento['tipo'], resto: Partial<Evento> = {}): Evento => ({ fecha: '', encargo: 'e', tipo, ...resto })
const estado = (empleado: IdEmpleado, estado: EstadoEmpleado, texto?: string) => ev('estado', { empleado, estado, texto })
const tras = (...eventos: Evento[]) => eventos.reduce(reducir, inicio)
const encargada = [estado('jefe', 'trabajando'), ev('delegacion', { de: 'jefe', empleado: 'video', texto: 'Monta esto' }), estado('video', 'trabajando')]
const entregada = [...encargada, estado('video', 'entregando'), ev('entrega', { empleado: 'video', archivos: ['v.mp4', 's.srt'] }), estado('video', 'libre')]

test('cada evento deja a cada uno en su estado', () => {
  expect(inicio.jefe).toEqual({ estado: 'libre', tarea: '' })
  expect(tras(...encargada).video).toEqual({ estado: 'trabajando', tarea: 'Monta esto' })
  expect(tras(...entregada).video).toEqual({ estado: 'libre', tarea: 'Ha entregado v.mp4, s.srt', destino: 'jefe' })
  expect(tras(...entregada, ev('devolucion', { de: 'jefe', empleado: 'video', texto: 'Más corto' }), estado('video', 'trabajando')).video).toEqual({ estado: 'trabajando', tarea: 'Más corto' })
  expect(tras(...encargada, estado('video', 'error', 'Falta un clip')).video).toEqual({ estado: 'error', tarea: 'Falta un clip' })
  expect(tras(...encargada, estado('video', 'libre')).video).toEqual({ estado: 'libre', tarea: '' })
  expect(tras(ev('mensaje', { empleado: 'jefe', texto: '¿A quién?' }), estado('jefe', 'esperando')).jefe).toEqual({ estado: 'esperando', tarea: '¿A quién?' })
  expect(tras(estado('jefe', 'error'), ev('fin', { texto: 'Se acabó el plan' })).jefe).toEqual({ estado: 'error', tarea: 'Se acabó el plan' })
  expect(tras(ev('mensaje', { texto: 'Parando' }), ev('fin', { texto: 'Encargo aprobado' }))).toEqual(inicio)
})

test('un error se ve hasta que el encargo se cierra o se retoma', () => {
  const conError = [...encargada, estado('video', 'error', 'Falta un clip')]
  for (const e of [estado('ideas', 'trabajando'), estado('jefe', 'esperando'), estado('jefe', 'error')]) expect(tras(...conError, e).video.estado).toBe('error')
  for (const e of [estado('jefe', 'trabajando'), estado('jefe', 'libre')]) {
    expect(tras(...conError, e).video).toEqual({ estado: 'libre', tarea: '' })
    const directo = new Directo(['jefe', 'video'], undefined, async () => ({}) as Detalle, true)
    for (const x of [...conError, e]) directo.emitir(x)
    expect(directo.situacion.estados.video).toBe('libre')
    directo.cerrar()
  }
})

test('tras reiniciar, quien falló sigue en error, también si la app se cerró mientras trabajaba', async () => {
  const datos = mkdtempSync(join(tmpdir(), 'reinicio-'))
  const almacen = new Almacen(datos)
  const tarea = (id: string, empleado: IdEmpleado, estado: 'hecha' | 'error' | 'en_curso', error?: string) => ({ id, empleado, peticion: 'x', estado, devoluciones: 0, archivos: [], error })
  const { id } = await almacen.crear('Un vídeo')
  const alReiniciar = async (cambio: Partial<Encargo>) => {
    await almacen.guardar({ ...await almacen.leer(id), ...cambio })
    await almacen.recuperar()
    const [ultimo] = await almacen.listar()
    const directo = new Directo(['jefe', 'video', 'ideas'], ultimo, async () => ({}) as Detalle, true)
    directo.cerrar()
    return { estados: directo.situacion.estados, tareas: ultimo.tareas }
  }
  expect((await alReiniciar({ estado: 'error', tareas: [tarea('t1', 'ideas', 'error', 'a'), tarea('t2', 'ideas', 'hecha'), tarea('t3', 'video', 'error', 'Falta un clip')] })).estados)
    .toEqual({ jefe: 'error', video: 'error', ideas: 'libre' })
  const cortado = await alReiniciar({ estado: 'en_curso', tareas: [tarea('t1', 'ideas', 'hecha'), tarea('t2', 'video', 'en_curso')] })
  expect(cortado.estados).toEqual({ jefe: 'error', video: 'error', ideas: 'libre' })
  expect(cortado.tareas[1].error).toBe('Se cerró la app')
  expect((await alReiniciar({ estado: 'aprobado', tareas: [tarea('t1', 'video', 'error', 'x')] })).estados.video).toBe('libre')
  rmSync(datos, { recursive: true, force: true, maxRetries: 5 })
})

test('si el servidor sabe otra cosa, manda él', () => {
  const vista = ajustar(tras(...encargada), { ...{ jefe: 'error', video: 'libre' }, ideas: 'libre' } as Parameters<typeof ajustar>[1])
  expect(vista).toEqual({ ...inicio, jefe: { estado: 'error', tarea: '' } })
})

test('la oficina coincide con el servidor en cada evento, y repetir lo guardado da lo mismo', async () => {
  const datos = mkdtempSync(join(tmpdir(), 'estados-'))
  const almacen = new Almacen(datos)
  await almacen.guardarMarca({ nombre: 'Demo', tema: 'plantas', publico: '', tono: '', redes: [], limites: '' })
  const fichas = await cargarFichas(process.cwd())
  const ids = fichas.map((f) => f.id)
  const directo = new Directo(ids, undefined, async () => ({}) as Detalle, true)
  let vista = vistaDe(ids)
  const vistos = new Set<string>()
  const orq = new Orquestador(almacen, fichas, ejecutorDemo(0), (e) => {
    directo.emitir(e)
    vista = reducir(vista, e)
    for (const v of Object.values(vista)) vistos.add(v.estado)
    expect(ajustar(vista, directo.situacion.estados)).toEqual(vista)
  }, process.cwd(), join(datos, 'material'))
  const errores = vi.spyOn(console, 'error')
  const hasta = (que: string) => vi.waitFor(async () => expect((await almacen.leer(id)).estado).toBe(que), { timeout: 60_000, interval: 50 })
  const comprobar = async () => {
    await vi.waitFor(async () => expect((await almacen.leerRegistro(id)).reduce(reducir, vistaDe(ids))).toEqual(vista))
  }
  const id = await orq.encargar('Un vídeo')
  await hasta('esperando_luis')
  await comprobar()
  await orq.responder(id, 'Para principiantes')
  await hasta('error')
  await comprobar()
  expect(vista.video).toMatchObject({ estado: 'error', tarea: expect.stringContaining('clip-riego') })
  await orq.reintentar(id)
  await hasta('esperando_luis')
  await comprobar()
  await orq.aprobar(id)
  await comprobar()
  expect(Object.values(vista).every((v) => v.estado === 'libre')).toBe(true)
  expect([...vistos].sort()).toEqual(['entregando', 'error', 'esperando', 'libre', 'trabajando'])
  expect(errores).not.toHaveBeenCalled() // un oyente que falla solo se ve en la consola
  directo.cerrar()
  rmSync(datos, { recursive: true, force: true, maxRetries: 5 })
}, 120_000)
