import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { expect, test } from 'vitest'
import type { EstadoEmpleado, IdEmpleado } from '../src/compartido/tipos'
import { encuadrar } from '../src/web/encuadre'
import { type Vista, vistaDe } from '../src/web/estados'
import { crearMovimiento } from '../src/web/movimiento'
import { crearReparto, type Persona } from '../src/web/reparto'
import { cajaDe, caraDe, colocarRotulos, cruce, cuerpoDe, type Caja } from '../src/web/rotulos'
import type { Plano } from '../src/web/rutas'

const IDS: IdEmpleado[] = ['jefe', 'manager', 'video', 'carruseles', 'tendencias', 'ideas', 'estrategia', 'marcas', 'tecnico']
const leer = async (id: string) => {
  const { buffer, byteOffset, byteLength } = readFileSync(`public/modelos/${id}.glb`)
  return new GLTFLoader().parseAsync(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer, '')
}
/** Lo que pasa en la demostración, con los segundos hasta lo siguiente. */
const DEMO: [IdEmpleado, EstadoEmpleado, number, IdEmpleado?][] = [
  ['jefe', 'trabajando', 2.5], ['tendencias', 'trabajando', 2.5], ['tendencias', 'libre', 0.1, 'jefe'], ['jefe', 'esperando', 18], ['jefe', 'trabajando', 2.4],
  ['ideas', 'trabajando', 2.1], ['ideas', 'libre', 1.5, 'jefe'], ['carruseles', 'trabajando', 3.4], ['carruseles', 'libre', 2, 'jefe'], ['carruseles', 'trabajando', 3.3],
  ['carruseles', 'libre', 1.6, 'jefe'], ['video', 'trabajando', 3], ['video', 'error', 0.1], ['jefe', 'error', 9], ['jefe', 'trabajando', 2.5], ['video', 'libre', 0], ['tecnico', 'trabajando', 3],
  ['tecnico', 'libre', 1.5, 'jefe'], ['video', 'trabajando', 6], ['video', 'libre', 1.5, 'jefe'], ['jefe', 'esperando', 15],
]
const ANCHOS = { libre: 52, trabajando: 84, entregando: 84, esperando: 70, error: 76 }
const area = (c: Caja) => (c.x1 - c.x0) * (c.y1 - c.y0)

// Las medidas del dibujo y de los rótulos, como salen en la página a cada ancho de ventana.
test.each([
  { ventana: 1280, ancho: 815, alto: 543, detalle: [178, 84] },
  { ventana: 820, ancho: 790, alto: 527, detalle: [178, 84] },
  { ventana: 400, ancho: 370, alto: 330, detalle: undefined },
])('en todo un encargo, a $ventana, ningún rótulo tapa a nadie ni se aleja de su dueño', async ({ ancho, alto, detalle }) => {
  const sala = (await leer('oficina')).scene
  const plano = sala.userData as Plano
  const cuellos = {} as Record<IdEmpleado, number>
  const tallas = {} as Record<IdEmpleado, number>
  const personas = Object.fromEntries(await Promise.all(IDS.map(async (id) => {
    const { scene: modelo, animations } = await leer(id)
    tallas[id] = new THREE.Box3().setFromObject(modelo).max.y
    cuellos[id] = modelo.getObjectByName('cabeza')!.getWorldPosition(new THREE.Vector3()).y
    return [id, { modelo, ...crearMovimiento(modelo, animations), velocidad: modelo.getObjectByName('esqueleto')!.userData.velocidad_andar, entrega: THREE.AnimationClip.findByName(animations, 'entregar')!.duration }]
  }))) as Record<IdEmpleado, Persona>
  const reparto = crearReparto(personas, (n) => sala.getObjectByName(n)!, plano)
  const camara = new THREE.PerspectiveCamera(12, ancho / alto)
  const { centro, lejos } = encuadrar(camara, plano)
  const enPantalla = (p: THREE.Vector3) => { const q = p.project(camara); return [((q.x + 1) / 2) * ancho, ((1 - q.y) / 2) * alto] }

  const peor = { cara: 0, rotulo: 0, lejos: 0 }
  let [explicados, cuadros, tapados] = [0, 0, 0]
  for (const giro of [0, -25, 25]) {
    const acimut = THREE.MathUtils.degToRad(plano.vista.acimut + giro)
    camara.position.setFromSphericalCoords(lejos * 1.02, THREE.MathUtils.degToRad(90 - plano.vista.alza), acimut).add(centro)
    camara.lookAt(centro)
    camara.updateMatrixWorld()
    let vista: Vista = vistaDe(IDS)
    reparto.pintar(vista, true, acimut)
    const huecos = IDS.map(() => 0)
    for (const [quien, estado, dura, destino] of DEMO) {
      vista = { ...vista, [quien]: { estado, tarea: '', destino } }
      reparto.pintar(vista, false, acimut)
      for (let t = 0; t < dura; t += 1 / 15) {
        reparto.avanzar(1 / 15, acimut)
        const gente = IDS.map((id, i) => {
          const { x, z } = personas[id].modelo.position
          const [[px, y], [, barbilla], [, arriba]] = [0, cuellos[id], tallas[id]].map((h) => enPantalla(new THREE.Vector3(x, h, z)))
          const explica = detalle && reparto.quieto(id) && (vista[id].estado === 'error' || vista[id].estado === 'esperando' || (id === quien && estado === 'trabajando' && id !== 'jefe'))
          const visto = reparto.entregando(id) ? 'entregando' : vista[id].estado
          return { s: { x: px, y, arriba, barbilla, medio: (y - arriba) * 0.24 }, hueco: huecos[i], medidas: [...(explica ? [detalle] : []), detalle ? [ANCHOS[visto], 42] : [ANCHOS[visto] * 0.75, 32]].map(([a, l]) => ({ ancho: a, largo: l })) }
        })
        const sitios = colocarRotulos(gente, ancho, alto)
        sitios.forEach((sitio, i) => {
          const caja = cajaDe(sitio)
          const { s } = gente[i]
          huecos[i] = sitio.hueco
          if (sitio.medida.ancho === detalle?.[0]) explicados++
          for (const o of gente) {
            peor.cara = Math.max(peor.cara, cruce(caja, caraDe(o.s)) / area(caraDe(o.s)))
          }
          if (gente.some((o) => o.s !== s && cruce(caja, cuerpoDe(o.s)) > 0.5 * area(cuerpoDe(o.s)))) tapados++
          sitios.forEach((o, j) => { if (j > i) peor.rotulo = Math.max(peor.rotulo, cruce(caja, cajaDe(o)) / area(caja)) })
          peor.lejos = Math.max(peor.lejos, Math.hypot(Math.max(caja.x0 - s.x, 0, s.x - caja.x1), Math.max(caja.y0 - s.y, 0, s.arriba - caja.y1)) / (s.y - s.arriba))
        })
        cuadros++
      }
    }
  }
  // En el móvil un rótulo mide más que una persona: cuando se juntan tres, puede rozar una cara.
  expect(peor.cara).toBeLessThan(detalle ? 0.12 : 0.25)
  // Medio cuerpo tapado, solo un instante al cruzarse.
  expect(tapados / cuadros).toBeLessThan(detalle ? 0.01 : 0.06)
  if (detalle) expect(explicados).toBeGreaterThan(cuadros / 4)
  expect(peor.rotulo).toBeLessThan(0.1)
  expect(peor.lejos).toBeLessThan(0.5)
}, 60_000)
