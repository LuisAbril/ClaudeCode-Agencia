import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { beforeAll, beforeEach, expect, test } from 'vitest'
import type { EstadoEmpleado, IdEmpleado } from '../src/compartido/tipos'
import { type Vista, vistaDe } from '../src/web/estados'
import { crearMovimiento } from '../src/web/movimiento'
import { rumboA } from '../src/web/paseo'
import { crearReparto, type Persona } from '../src/web/reparto'
import type { Plano } from '../src/web/rutas'

const IDS: IdEmpleado[] = ['jefe', 'manager', 'video', 'carruseles', 'tendencias', 'ideas', 'estrategia', 'marcas', 'tecnico']
const CAMARA = Math.PI / 4
const PASO = 1 / 30
const leer = async (id: string) => {
  const { buffer, byteOffset, byteLength } = readFileSync(`public/modelos/${id}.glb`)
  return new GLTFLoader().parseAsync(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer, '')
}

let sala: THREE.Object3D
let plano: Plano
let personas: Record<IdEmpleado, Persona>
/** El clip que lleva ahora cada uno. */
const clips = {} as Record<IdEmpleado, string>
let reparto: ReturnType<typeof crearReparto>
let vista: Vista
const nodo = (n: string) => sala.getObjectByName(n)!
const de = (id: IdEmpleado) => personas[id].modelo.position
const en = (id: IdEmpleado, sitio: string) => de(id).distanceTo(nodo(sitio).position) < 0.001

beforeAll(async () => {
  sala = (await leer('oficina')).scene
  plano = sala.userData as Plano
  personas = Object.fromEntries(await Promise.all(IDS.map(async (id) => {
    const { scene: modelo, animations } = await leer(id)
    const { cambiar, avanzar, levantar } = crearMovimiento(modelo, animations)
    return [id, {
      modelo, avanzar, levantar, cambiar: (clip, s) => { clips[id] = clip; cambiar(clip, s) },
      velocidad: modelo.getObjectByName('esqueleto')!.userData.velocidad_andar,
      entrega: THREE.AnimationClip.findByName(animations, 'entregar')!.duration,
    } satisfies Persona]
  })))
}, 60_000)
beforeEach(() => {
  reparto = crearReparto(personas, nodo, plano)
  vista = vistaDe(IDS)
  reparto.pintar(vista, true, CAMARA)
})
const poner = (id: IdEmpleado, estado: EstadoEmpleado, destino?: IdEmpleado, deGolpe = false) => {
  vista = { ...vista, [id]: { estado, tarea: '', destino } }
  reparto.pintar(vista, deGolpe, CAMARA)
}
/** Deja pasar el tiempo; devuelve lo que ha tardado en cumplirse `hasta`. */
const pasar = (segundos: number, hasta?: () => boolean, ver?: () => void) => {
  for (let t = 0; t < segundos; t += PASO) {
    if (hasta?.()) return t
    reparto.avanzar(PASO, CAMARA)
    ver?.()
  }
  if (hasta) throw new Error(`No ha pasado en ${segundos} s: ${JSON.stringify(clips)}`)
  return segundos
}
const hueco = (p: THREE.Vector3) => Math.min(
  p.x - plano.limites.x0, plano.limites.x1 - p.x, p.z - plano.limites.z0, plano.limites.z1 - p.z,
  ...plano.obstaculos.map((m) => Math.hypot(Math.max(m.x0 - p.x, 0, p.x - m.x1), Math.max(m.z0 - p.z, 0, p.z - m.z1))),
)
/** Todos quietos donde dice la vista. */
const enSuSitio = () => IDS.every((id) => {
  const { estado } = vista[id]
  const [sitio, clip] = ({ libre: ['salida', 'reposo'], trabajando: ['puesto', 'trabajar'], entregando: ['puesto', 'trabajar'], esperando: ['salida', 'esperar'], error: ['salida', 'error'] } as const)[estado]
  return en(id, `${sitio}_${id}`) && clips[id] === clip
})

test('al cargar, cada uno aparece ya en su estado', () => {
  poner('jefe', 'esperando', undefined, true)
  poner('marcas', 'trabajando', undefined, true)
  poner('video', 'error', undefined, true)
  poner('ideas', 'libre', 'jefe', true) // entregó antes de cargar: no se repite el paseo
  expect(enSuSitio()).toBe(true)
  pasar(1)
  expect(enSuSitio()).toBe(true)
  expect(personas.jefe.modelo.rotation.y).toBeCloseTo(CAMARA) // mira a Luis
})

test.each(IDS.filter((id) => id !== 'jefe'))('%s trabaja, lleva su entrega a Tomás y vuelve sin pisar muebles ni a nadie', (id) => {
  poner('jefe', 'trabajando')
  poner(id, 'trabajando')
  expect(reparto.encargando()?.a).toBe(id)
  pasar(6, () => en(id, `puesto_${id}`) && clips[id] === 'trabajar')
  const pasos: string[] = []
  const vigilar = () => {
    const p = de(id)
    const lejos = Math.min(...IDS.filter((o) => o !== id).map((o) => p.distanceTo(de(o))))
    if (p.distanceTo(nodo(`salida_${id}`).position) > 0.02 && p.distanceTo(nodo(`puesto_${id}`).position) > nodo(`salida_${id}`).position.distanceTo(nodo(`puesto_${id}`).position)) {
      if (hueco(p) < 0.345) pasos.push(`mueble a ${hueco(p).toFixed(2)}`)
      if (lejos < 0.595) pasos.push(`alguien a ${lejos.toFixed(2)}`)
    }
  }
  poner(id, 'entregando')
  poner(id, 'entregando', 'jefe')
  poner(id, 'libre', 'jefe')
  const ida = pasar(9, () => en(id, 'entrega_jefe') && clips[id] === 'entregar', vigilar)
  expect(reparto.entregando(id)).toBe(true)
  pasar(1, undefined, vigilar)
  // Tomás deja lo que hacía y le mira.
  expect(clips.jefe).toBe('reposo')
  expect(Math.cos(personas.jefe.modelo.rotation.y - rumboA(de('jefe'), de(id)))).toBeGreaterThan(0.99)
  expect(Math.cos(personas[id].modelo.rotation.y - rumboA(de(id), de('jefe')))).toBeGreaterThan(0.99)
  pasar(ida + 4, enSuSitio, vigilar)
  expect(pasos).toEqual([])
  expect(reparto.enCamino()).toBe(false)
})

test('si el trabajo va más deprisa que los pasos, se da la vuelta y acaba donde es verdad', () => {
  poner('jefe', 'trabajando')
  for (const espera of [0.1, 0.5, 0.9, 1.6, 3, 5]) {
    poner('marcas', 'trabajando', undefined, true)
    poner('marcas', 'libre', 'jefe')
    pasar(espera)
    poner('marcas', 'trabajando')
    expect(reparto.entregando('marcas')).toBe(false)
    pasar(5, enSuSitio)
    // Y al revés: se iba a sentar y ya le toca salir.
    poner('marcas', 'libre')
    pasar(espera / 5)
    poner('marcas', 'trabajando')
    pasar(espera / 5)
    poner('marcas', 'error')
    pasar(3, enSuSitio)
  }
})

test('nadie se desplaza a saltos', () => {
  poner('jefe', 'trabajando')
  const antes = new Map(IDS.map((id) => [id, de(id).clone()]))
  let salto = 0
  const medir = () => { for (const id of IDS) { salto = Math.max(salto, antes.get(id)!.distanceTo(de(id))); antes.get(id)!.copy(de(id)) } }
  for (const [id, estado, destino] of [
    ['marcas', 'trabajando'], ['marcas', 'libre', 'jefe'], ['video', 'trabajando'], ['marcas', 'trabajando'], ['video', 'libre', 'jefe'], ['carruseles', 'trabajando'],
    ['marcas', 'error'], ['carruseles', 'libre', 'jefe'], ['video', 'trabajando'], ['jefe', 'esperando'],
  ] as [IdEmpleado, EstadoEmpleado, IdEmpleado?][]) {
    poner(id, estado, destino)
    pasar(1.7, undefined, medir)
  }
  pasar(15, enSuSitio, medir)
  expect(salto).toBeLessThan(0.07)
})

/** Los que se acercan demasiado mientras entregan en ese orden, con esos segundos entre uno y otro. */
const encuentros = (orden: IdEmpleado[], hueco: number) => {
  const cerca = new Map<string, number>()
  poner('jefe', 'trabajando', undefined, true)
  let llega = false
  const ver = () => {
    llega ||= clips[orden.at(-1)!] === 'entregar'
    for (const a of orden) for (const b of IDS) {
      const lejos = de(a).distanceTo(de(b))
      if (a !== b && lejos < 0.5) cerca.set(`${a}/${b} cada ${hueco}`, Math.min(lejos, cerca.get(`${a}/${b} cada ${hueco}`) ?? 1))
    }
  }
  for (const id of orden) {
    poner(id, 'libre')
    poner(id, 'libre', 'jefe')
    pasar(hueco, undefined, ver)
  }
  pasar(40, enSuSitio, ver)
  return [...cerca].map(([k, v]) => `${k}: ${v.toFixed(2)}`).concat(llega ? [] : `${orden.at(-1)} no llega`)
}
const OTROS = IDS.slice(1)
test.each([1, 4, 7, 10, 14])('dos que entregan con %s s de diferencia no se cruzan, y los dos llegan', (hueco) => {
  expect(OTROS.flatMap((a) => OTROS.filter((b) => b !== a).flatMap((b) => encuentros([a, b], hueco)))).toEqual([])
}, 120_000)

test('aunque entreguen los ocho seguidos nadie se cruza ni se bloquea, y el último llega a Tomás', () => {
  for (const hueco of [0.2, 1.5, 2.5, 5, 9]) for (const orden of [OTROS, [...OTROS].reverse()]) {
    expect(encuentros(orden, hueco)).toEqual([])
  }
}, 120_000)

test('Tomás mira a quien le entrega antes de preguntar a Luis', () => {
  poner('jefe', 'trabajando')
  poner('carruseles', 'libre', 'jefe')
  poner('jefe', 'esperando')
  pasar(15, () => clips.carruseles === 'entregar')
  pasar(1)
  expect(Math.cos(personas.jefe.modelo.rotation.y - rumboA(de('jefe'), de('carruseles')))).toBeGreaterThan(0.99)
  pasar(15, enSuSitio)
  pasar(1)
  expect(personas.jefe.modelo.rotation.y).toBeCloseTo(CAMARA)
})

test('las rutas se calculan deprisa', () => {
  const t = performance.now()
  crearReparto(personas, nodo, plano)
  expect(performance.now() - t).toBeLessThan(1500)
})
