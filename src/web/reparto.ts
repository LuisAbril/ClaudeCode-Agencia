import { Line3, Vector3, type Object3D } from 'three'
import type { IdEmpleado } from '../compartido/tipos'
import type { Vista } from './estados'
import type { Clip, crearMovimiento } from './movimiento'
import { crearSalida, girar, giroDe, rumboA } from './paseo'
import { buscarRuta, type Plano } from './rutas'

const PASEO = 0.85 // m/s
const PRISA = 2 // si ya le toca otra cosa, vuelve corriendo
const GIRO = 7 // rad/s
const CERCA = 1.3 // metros a los que Tomás deja lo que hace y mira a quien llega
const APARTE = 0.55 // metros que hay siempre entre los centros de dos que andan
const ENCARGO = 1.7 // segundos que dedica a encargar algo

export interface Persona extends Pick<ReturnType<typeof crearMovimiento>, 'cambiar' | 'avanzar' | 'levantar'> {
  modelo: Object3D
  /** Metros por segundo a los que el clip `andar` no resbala. */
  velocidad: number
  /** Lo que dura el clip `entregar`. */
  entrega: number
}
interface Meta { donde: 'puesto' | 'salida' | 'visita'; clip: Clip; rumbo?: number }

/**
 * Mueve a los nueve para que se vea lo que dice la vista. Cada uno va siempre por la misma línea:
 * puesto, salida y camino hasta Tomás. Por eso basta con dar la vuelta para cambiar de idea a medias.
 */
export function crearReparto(personas: Record<IdEmpleado, Persona>, nodo: (nombre: string) => Object3D, plano: Plano) {
  const ids = Object.keys(personas) as IdEmpleado[]
  const actores = Object.fromEntries(ids.map((id) => {
    const salida = nodo(`salida_${id}`)
    const tramo = crearSalida(nodo(`puesto_${id}`), salida)
    const otros = ids.filter((o) => o !== id).flatMap((o) => [nodo(`puesto_${o}`).position, nodo(`salida_${o}`).position])
    const ruta = id === 'jefe' ? [] : buscarRuta(plano, salida.position, nodo('entrega_jefe').position, otros)
    const largo = ruta.reduce((t, p, i) => t + (i ? p.distanceTo(ruta[i - 1]) : 0), 0)
    return [id, {
      id, ...personas[id], tramo, frente: giroDe(salida), ruta, largo,
      /** Segundos desde el puesto hacia la salida y metros desde la salida hacia Tomás. */
      s: tramo.fin, d: 0, rumbo: giroDe(salida),
      /** Va a entregar o está entregando; al llegar, los segundos que le quedan. */
      visita: undefined as number | undefined,
    }]
  }))
  type Actor = (typeof actores)[string]
  const jefe = actores.jefe
  /** Hasta qué metro de su camino puede estar cada uno sin estorbar en ningún punto del camino de `a`. */
  const libre = Object.fromEntries(ids.map((a) => [a, Object.fromEntries(ids.map((o) => [o, despejado(actores[a].ruta, actores[o].ruta)]))]))
  /** Si para seguir hacia Tomás tiene que esperar a que alguien termine de volver. Quien vuelve nunca espera: así nadie se bloquea. */
  const cede = (a: Actor) => Object.values(actores).some((o) => o !== a && o.d > libre[a.id][o.id])
  let vista: Vista | undefined
  let encargo: { a: IdEmpleado; queda: number } | undefined

  const base = (id: IdEmpleado, camara: number): Meta => {
    const { estado } = vista![id]
    if (estado === 'trabajando' || estado === 'entregando') return { donde: 'puesto', clip: 'trabajar' }
    if (estado === 'esperando') return { donde: 'salida', clip: 'esperar', rumbo: camara }
    return { donde: 'salida', clip: estado === 'error' ? 'error' : 'reposo' }
  }
  function metaDe(a: Actor, camara: number): Meta {
    if (a.visita !== undefined) return { donde: 'visita', clip: 'entregar' }
    if (a === jefe && vista!.jefe.estado !== 'error') {
      const mirar = (p: Vector3) => rumboA(a.modelo.position, p)
      if (encargo && vista!.jefe.estado !== 'esperando') return { donde: 'salida', clip: 'entregar', rumbo: mirar(actores[encargo.a].modelo.position) }
      const llega = Object.values(actores).find((o) => o.visita !== undefined && o.largo - o.d < CERCA)
      if (llega) return { donde: 'salida', clip: 'reposo', rumbo: mirar(llega.modelo.position) }
    }
    return base(a.id, camara)
  }

  /** Deja a alguien donde le toca, sin recorrido. */
  function plantar(a: Actor, camara: number) {
    const meta = base(a.id, camara)
    a.visita = undefined
    a.d = 0
    a.s = meta.donde === 'puesto' ? 0 : a.tramo.fin
    a.tramo.colocar(a.modelo, a.s)
    a.rumbo = a.modelo.rotation.y = meta.rumbo ?? a.modelo.rotation.y
    a.cambiar(meta.clip, 0)
  }

  function caminar(a: Actor, hasta: number, paso: number) {
    const sentido = Math.sign(hasta - a.d)
    let i = 1
    let resto = a.d
    // El tramo en el que está; justo en una esquina, el que va a recorrer.
    for (; i < a.ruta.length - 1; i++) {
      const largo = a.ruta[i].distanceTo(a.ruta[i - 1])
      if (sentido > 0 ? resto < largo - 1e-6 : resto <= largo) break
      resto -= largo
    }
    const [p, q] = [a.ruta[i - 1], a.ruta[i]]
    const hacia = sentido > 0 ? rumboA(p, q) : rumboA(q, p)
    a.rumbo = encarar(a.rumbo, hacia, paso)
    // Primero se gira y luego se anda: nadie camina de lado.
    const prisa = a.visita === undefined && (vista![a.id].estado !== 'libre' || Object.values(actores).some((o) => o.visita !== undefined && cede(o)))
    const v = PASEO * (prisa ? PRISA : 1) * Math.max(0, Math.cos(hacia - a.rumbo)) ** 2
    a.d = sentido > 0 ? Math.min(hasta, a.d + v * paso) : Math.max(hasta, a.d - v * paso)
    situar(a)
    a.modelo.rotation.y = a.rumbo
    a.cambiar('andar')
    a.avanzar((paso * Math.max(v, 0.4)) / a.velocidad)
  }
  function situar(a: Actor) {
    let resto = a.d
    for (let i = 1; i < a.ruta.length; i++) {
      const largo = a.ruta[i].distanceTo(a.ruta[i - 1])
      if (resto <= largo || i === a.ruta.length - 1) return void a.modelo.position.lerpVectors(a.ruta[i - 1], a.ruta[i], Math.min(1, resto / largo))
      resto -= largo
    }
  }

  function mover(a: Actor, paso: number, camara: number) {
    const meta = metaDe(a, camara)
    const d = meta.donde === 'visita' ? a.largo : 0
    const s = meta.donde === 'puesto' ? 0 : a.tramo.fin
    if (a.d !== d && a.s === a.tramo.fin) {
      if (d < a.d || !cede(a)) return caminar(a, d, paso)
      a.cambiar('reposo')
      return a.avanzar(paso)
    }
    const objetivo = a.d !== d ? a.tramo.fin : s
    if (a.s !== objetivo) {
      const sale = objetivo > a.s
      if (a.s === a.tramo.fin && desvio(a.rumbo, a.frente) > 0.02) { // antes de volver a entrar se pone de cara
        a.modelo.rotation.y = a.rumbo = encarar(a.rumbo, a.frente, paso)
        a.cambiar('andar')
      } else {
        a.s = sale ? Math.min(objetivo, a.s + paso) : Math.max(objetivo, a.s - paso)
        a.cambiar(a.tramo.trabaja(a.s, sale) ? 'trabajar' : 'andar')
        a.tramo.colocar(a.modelo, a.s)
        a.rumbo = a.modelo.rotation.y
      }
      a.avanzar(paso)
      return a.levantar(a.tramo.alza(a.s))
    }
    if (a.s === a.tramo.fin) {
      const rumbo = meta.donde === 'visita' ? rumboA(a.modelo.position, jefe.modelo.position) : meta.rumbo ?? a.frente
      a.modelo.rotation.y = a.rumbo = encarar(a.rumbo, rumbo, paso)
    }
    a.cambiar(meta.clip)
    if (a.visita !== undefined && (a.visita -= paso) <= 0) a.visita = undefined
    a.avanzar(paso)
  }

  const quieto = (a: Actor) => a.visita === undefined && !a.d && (!a.s || a.s === a.tramo.fin)
  return {
    /** `deGolpe` coloca a todos ya, sin paseos: al cargar, al volver a conectar o si Luis prefiere menos movimiento. */
    pintar(nueva: Vista, deGolpe: boolean, camara: number) {
      const antes = vista
      vista = nueva
      if (deGolpe || !antes) {
        encargo = undefined
        for (const a of Object.values(actores)) plantar(a, camara)
        return
      }
      for (const a of Object.values(actores)) {
        const [era, es] = [antes[a.id], nueva[a.id]]
        if (es.destino && !era.destino && a.ruta.length) {
          // Junto a Tomás solo cabe uno: el que estuviera se va ya.
          for (const o of Object.values(actores)) o.visita = undefined
          a.visita = a.entrega
        } else if (!es.destino) a.visita = undefined
        if (a !== jefe && es.estado === 'trabajando' && era.estado !== 'trabajando') encargo = { a: a.id, queda: ENCARGO }
      }
    },
    avanzar(paso: number, camara: number) {
      if (!vista) return
      if (encargo && (encargo.queda -= paso) <= 0) encargo = undefined
      for (const a of Object.values(actores)) mover(a, paso, camara)
    },
    /** Si no está yendo a ningún sitio ni entregando. */
    quieto: (id: IdEmpleado) => quieto(actores[id]),
    /** Si va hacia Tomás con su trabajo o se lo está dando. */
    entregando: (id: IdEmpleado) => actores[id].visita !== undefined,
    /** A quién está encargando algo Tomás y desde hace cuántos segundos. */
    encargando: () => encargo && { a: encargo.a, lleva: ENCARGO - encargo.queda },
    /** Si alguien va de un sitio a otro. */
    enCamino: () => Object.values(actores).some((a) => !quieto(a)),
  }
}

/** Los metros de `suya`, desde su principio, que quedan lejos de todo el camino `mia`. */
function despejado(mia: Vector3[], suya: Vector3[]) {
  let andado = 0
  const [cerca, punto] = [new Vector3(), new Vector3()]
  const lineas = mia.slice(1).map((p, i) => new Line3(mia[i], p))
  for (let i = 1; i < suya.length; i++) {
    const largo = suya[i].distanceTo(suya[i - 1])
    for (let t = 0; t < largo; t += 0.05) {
      punto.lerpVectors(suya[i - 1], suya[i], t / largo)
      if (lineas.some((l) => l.closestPointToPoint(punto, true, cerca).distanceTo(punto) < APARTE)) return Math.max(0, andado + t - 0.05)
    }
    andado += largo
  }
  return andado
}
const desvio = (a: number, b: number) => Math.abs(girar(0, b - a, 1))
const encarar = (a: number, b: number, paso: number) => girar(a, b, Math.min(1, (GIRO * paso) / (desvio(a, b) || 1)))
