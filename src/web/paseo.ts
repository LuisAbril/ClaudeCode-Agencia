import * as THREE from 'three'

export const FUNDIDO = 0.3 // segundos
/** Lo que tardan las manos en dejar la mesa antes de que el cuerpo cambie de postura. */
const PAUSA = 0.4
const PASO = 0.9 // m/s al apartarse del mueble
const ALZARSE = 0.35 // segundos en levantarse del asiento

export const giroDe = (n: THREE.Object3D) => new THREE.Euler().setFromQuaternion(n.quaternion, 'YXZ').y
/** El rumbo de quien está en `desde` y mira hacia `hacia`. */
export const rumboA = (desde: THREE.Vector3, hacia: THREE.Vector3) => Math.atan2(hacia.x - desde.x, hacia.z - desde.z)
/** De `a` hacia `b` por el lado corto; `t` de 0 a 1. */
export const girar = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t

/**
 * El tramo entre el puesto, donde se trabaja pegado al mueble, y la salida, en suelo libre.
 * Se mide en segundos: 0 en el puesto y `fin` en la salida. Volver, o arrepentirse a medias, es recorrerlo al revés.
 */
export function crearSalida(puesto: THREE.Object3D, salida: THREE.Object3D) {
  const dura = puesto.position.distanceTo(salida.position) / PASO
  // Quien trabaja sentado se levanta antes de moverse. Luego, como los demás, se aparta con los brazos aún en su tarea.
  const anda = puesto.userData.sentado ? ALZARSE : 0
  const suelta = anda + PAUSA
  const [desde, hasta] = [giroDe(puesto), giroDe(salida)]
  return {
    fin: dura ? Math.max(anda + dura, suelta + FUNDIDO) : 0,
    /** Si en ese instante toca la postura de trabajar. */
    trabaja: (s: number, saliendo: boolean) => (saliendo ? s < suelta - 1e-6 : s <= suelta + FUNDIDO + 1e-6),
    /** Cuánto hay que levantarlo con `levantar`: todo mientras le quede algo de la postura sentada. */
    alza: (s: number) => (anda ? Math.min(1, s / anda) * THREE.MathUtils.clamp((suelta + FUNDIDO - s) / FUNDIDO, 0, 1) : 0),
    colocar(modelo: THREE.Object3D, s: number) {
      const lejos = dura ? THREE.MathUtils.clamp((s - anda) / dura, 0, 1) : 1
      modelo.position.lerpVectors(puesto.position, salida.position, lejos)
      modelo.rotation.set(0, girar(desde, hasta, lejos), 0)
    },
  }
}
