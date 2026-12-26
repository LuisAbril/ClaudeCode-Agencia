import { MathUtils, type PerspectiveCamera, Vector3 } from 'three'
import type { Plano } from './rutas'

const rad = MathUtils.degToRad
/** Cuántas veces se puede acercar la vista entera. */
export const ACERCAR = 4

/** La vista casi isométrica del taller: a qué distancia cabe entero en todo el giro permitido y cuánto sobresale hacia la cámara. */
export function encuadrar(camara: PerspectiveCamera, { limites: l, vista }: Pick<Plano, 'limites' | 'vista'>) {
  camara.fov = 12
  const centro = new Vector3((l.x0 + l.x1) / 2, 0.75, (l.z0 + l.z1) / 2)
  const alto = Math.tan(rad(camara.fov / 2))
  let lejos = 0
  let saliente = 0
  for (const giro of [-1, 0, 1]) {
    camara.position.setFromSphericalCoords(1, rad(90 - vista.alza), rad(vista.acimut + giro * vista.giro))
    camara.lookAt(0, 0, 0)
    const aCamara = camara.quaternion.clone().invert()
    for (const x of [l.x0, l.x1]) for (const z of [l.z0, l.z1]) for (const y of [-0.35, 2.7]) {
      const p = new Vector3(x, y, z).sub(centro).applyQuaternion(aCamara)
      saliente = Math.max(saliente, p.z)
      // La esquina abierta no tiene pared: ahí el encuadre no reserva altura.
      if (y > 0 && x === l.x1 && z === l.z1) continue
      lejos = Math.max(lejos, Math.abs(p.y) / alto + p.z, Math.abs(p.x) / (alto * camara.aspect) + p.z)
    }
  }
  // El plano cercano queda delante de la sala entera incluso con el zoom al máximo: si no, cortaría muebles.
  Object.assign(camara, { near: lejos / ACERCAR - saliente, far: lejos * 2 }).updateProjectionMatrix()
  return { centro, lejos, saliente }
}
