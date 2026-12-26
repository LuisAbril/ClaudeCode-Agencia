import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Almacen } from '../src/servidor/almacen'
import { ejecutorDemo } from '../src/servidor/demo'
import { cargarFichas } from '../src/servidor/fichas'
import { Orquestador } from '../src/servidor/orquestador'

let datos: string
beforeEach(() => { datos = mkdtempSync(join(tmpdir(), 'demo-')) })
afterEach(() => rmSync(datos, { recursive: true, force: true, maxRetries: 5 }))

test('la demostración pregunta, devuelve, falla, se reintenta, entrega y admite cambios', async () => {
  const almacen = new Almacen(datos)
  await almacen.guardarMarca({ nombre: 'Demo', tema: 'plantas', publico: '', tono: '', redes: [], limites: '' })
  const orq = new Orquestador(almacen, await cargarFichas(process.cwd()), ejecutorDemo(0), () => {}, process.cwd(), join(datos, 'material'))
  const hasta = (estado: string) => vi.waitFor(async () => {
    const e = await almacen.leer(id)
    expect(e.estado).toBe(estado)
    return e
  }, { timeout: 60_000, interval: 100 })

  const id = await orq.encargar('Un carrusel y un vídeo sobre regar plantas')
  expect((await hasta('esperando_luis')).pregunta).toContain('?')
  await orq.responder(id, 'Para principiantes')
  const roto = await hasta('error')
  expect(roto.error).toContain('clip-riego.mp4')
  expect(roto.tareas.find((t) => t.empleado === 'carruseles')).toMatchObject({ estado: 'hecha', devoluciones: 1 })
  await orq.reintentar(id)
  const hecho = await hasta('esperando_luis')
  expect(hecho.resumen).toContain('demostración')
  for (const ruta of ['informe.md', 'ideas.md', 'carrusel-riego/lamina-01.png', 'diagnostico.md', 'video.mp4']) {
    expect(existsSync(join(datos, 'encargos', id, 'entregas', ruta)), ruta).toBe(true)
  }
  await orq.responder(id, 'Más corto')
  await vi.waitFor(async () => expect((await almacen.leer(id)).tareas.at(-1)).toMatchObject({ empleado: 'manager', estado: 'hecha' }), { timeout: 20_000 })
  await hasta('esperando_luis')
  await orq.aprobar(id)
}, 180_000)

test('npm start no puede acabar en la demostración', () => {
  const leer = (n: string) => readFileSync(join('src', 'servidor', n), 'utf8')
  for (const n of ['iniciar.mjs', 'principal.ts', 'arranque.ts']) expect(leer(n)).not.toMatch(/demo\.ts|\.\/demo|ejecutorDemo|process\.(env|argv)/)
  expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts.start).toBe('node src/servidor/iniciar.mjs')
})
