import { Vector3 } from 'three'

export interface Rectangulo { x0: number; z0: number; x1: number; z1: number }
/** Lo que el archivo de la oficina dice de su suelo. */
export interface Plano { limites: Rectangulo; obstaculos: (Rectangulo & { id: string; alto: number })[]; vista: { acimut: number; alza: number; giro: number } }

const CELDA = 0.05
const CUERPO = 0.25 // radio de alguien quieto
const HOLGURA = 0.5 // lo que se deja a cada lado al andar
const MINIMO = 0.35 // si no hay otro paso
const APURO = 6 // cuánto cuesta un metro sin la holgura

/** El camino más corto de un punto a otro que rodea muebles y personas. Vacío si no lo hay. */
export function buscarRuta({ limites: l, obstaculos }: Pick<Plano, 'limites' | 'obstaculos'>, desde: Vector3, hasta: Vector3, personas: Vector3[]): Vector3[] {
  /** Lo que cuesta un metro en ese punto. */
  const coste = (x: number, z: number) => {
    let hueco = Math.min(x - l.x0, l.x1 - x, z - l.z0, l.z1 - z)
    for (const m of obstaculos) hueco = Math.min(hueco, Math.hypot(Math.max(m.x0 - x, 0, x - m.x1), Math.max(m.z0 - z, 0, z - m.z1)))
    for (const p of personas) hueco = Math.min(hueco, Math.hypot(p.x - x, p.z - z) - CUERPO)
    return hueco >= HOLGURA ? 1 : hueco >= MINIMO - 0.001 ? APURO : Infinity
  }
  const recta = (a: Vector3, b: Vector3) => {
    const largo = a.distanceTo(b)
    const n = Math.max(1, Math.ceil(largo / 0.02))
    let total = 0
    for (let i = 0; i <= n; i++) total += coste(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n)
    return (total * largo) / (n + 1)
  }
  // Cuadrícula que pasa justo por la salida; el final se une a la celda más próxima.
  const [i0, j0] = [Math.floor((desde.x - l.x0) / CELDA), Math.floor((desde.z - l.z0) / CELDA)]
  const ancho = i0 + Math.floor((l.x1 - desde.x) / CELDA) + 1
  const fondo = j0 + Math.floor((l.z1 - desde.z) / CELDA) + 1
  const punto = (c: number) => new Vector3(desde.x + ((c % ancho) - i0) * CELDA, 0, desde.z + (Math.floor(c / ancho) - j0) * CELDA)
  const meta = Math.round((hasta.z - desde.z) / CELDA + j0) * ancho + Math.round((hasta.x - desde.x) / CELDA + i0)
  const costes = Float64Array.from({ length: ancho * fondo }, (_, c) => { const p = punto(c); return coste(p.x, p.z) })
  const lejos = new Float64Array(ancho * fondo).fill(Infinity)
  const previa = new Int32Array(ancho * fondo).fill(-1)
  // Dijkstra con las celdas repartidas por distancia: con costes tan parecidos no hace falta un montículo.
  const cubos: number[][] = [[j0 * ancho + i0]]
  lejos[j0 * ancho + i0] = 0
  for (let k = 0; k < cubos.length && previa[meta] < 0; k++) for (const c of cubos[k] ?? []) {
    if (Math.floor(lejos[c] / CELDA) !== k) continue // ya se llegó antes por otro lado
    const [i, j] = [c % ancho, Math.floor(c / ancho)]
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) {
      if ((!a && !b) || i + a < 0 || j + b < 0 || i + a >= ancho || j + b >= fondo) continue
      const v = c + b * ancho + a
      const total = lejos[c] + (Math.hypot(a, b) * CELDA * (costes[c] + costes[v])) / 2
      if (!(total < lejos[v])) continue
      lejos[v] = total
      previa[v] = c
      ;(cubos[Math.floor(total / CELDA)] ??= []).push(v)
    }
  }
  if (previa[meta] < 0) return []
  const celdas = [hasta.clone()]
  for (let c = previa[meta]; previa[c] >= 0; c = previa[c]) celdas.push(punto(c))
  celdas.push(desde.clone())
  celdas.reverse()
  // Quita los escalones de la cuadrícula: une cada punto con el más lejano al que ir recto no cueste más.
  const ruta = [celdas[0]]
  for (let i = 0; i < celdas.length - 1;) {
    let siguiente = i + 1
    let andado = recta(celdas[i], celdas[i + 1])
    for (let j = i + 2; j < celdas.length; j++) {
      andado += recta(celdas[j - 1], celdas[j])
      if (recta(celdas[i], celdas[j]) <= andado * 1.001) siguiente = j
    }
    ruta.push(celdas[siguiente])
    i = siguiente
  }
  return ruta
}
