import * as THREE from 'three'

export type Clip = 'reposo' | 'trabajar' | 'andar' | 'entregar' | 'esperar' | 'error'

const FUNDIDO = 0.3 // segundos

/**
 * Reproduce los clips de un personaje. El cuerpo pasa de uno a otro fundiéndose; los accesorios no:
 * cambian de golpe a la parte del cuerpo que los lleva en el clip nuevo y la siguen durante el fundido.
 * Hay que llamar a `avanzar` en cada cuadro.
 */
export function crearMovimiento(modelo: THREE.Object3D, clips: THREE.AnimationClip[]) {
  const hueso = (nombre: string) => modelo.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(nombre))!
  const mezclador = new THREE.AnimationMixer(modelo)
  // El archivo solo dice quién lleva cada pieza si no es lo habitual: colgada del pecho y, al trabajar, en la mano derecha.
  const llevan: Record<string, Record<string, string>> = hueso('esqueleto').userData.portadores ?? {}
  const piezas = [...new Set(['colgante', ...Object.values(llevan).flatMap(Object.keys)])]
  const portador = (clip: string, pieza: string) => hueso(llevan[clip]?.[pieza] ?? (clip === 'trabajar' ? 'mano.R' : 'pecho'))

  const partes = new Map(clips.map((clip) => {
    const esPieza = (t: THREE.KeyframeTrack) => piezas.includes(t.name.split('.')[0])
    const cuerpo = new THREE.AnimationClip(clip.name, clip.duration, clip.tracks.filter((t) => !esPieza(t)))
    const suelto = new THREE.AnimationClip(`${clip.name} piezas`, clip.duration, relativas(modelo, clip, piezas.map((p) => [hueso(p), portador(clip.name, p)])))
    return [clip.name, { cuerpo: mezclador.clipAction(cuerpo), piezas: mezclador.clipAction(suelto) }]
  }))
  // Cómo están la cadera y las piernas de pie: el primer cuadro de `reposo`.
  const dePie = clips.find((c) => c.name === 'reposo')!.tracks.flatMap((t) => {
    const [nombre, que] = t.name.split('.')
    return /^(cadera|muslo|pierna|pie)[LR]?$/.test(nombre) && (que === 'position' || que === 'quaternion') ? [{ o: hueso(nombre), que, valor: [...t.values.slice(0, t.getValueSize())], suyo: [] as number[] } as const] : []
  })
  let alzado = false
  let actual: Clip | undefined
  let fundido = 0

  function avanzar(paso: number) {
    if (!actual) return
    const entra = partes.get(actual)!.cuerpo
    const antes = entra.getEffectiveWeight()
    const ahora = fundido ? Math.min(1, antes + paso / fundido) : 1
    for (const { cuerpo } of partes.values()) {
      if (cuerpo === entra || !cuerpo.isRunning()) continue
      // Los que salen se reparten lo que queda: los pesos siempre suman 1, también si un cambio corta a otro.
      if (ahora === 1) cuerpo.stop()
      else cuerpo.setEffectiveWeight(cuerpo.getEffectiveWeight() * (1 - ahora) / (1 - antes))
    }
    entra.setEffectiveWeight(ahora)
    // El mezclador no reescribe lo que no cambia de un cuadro a otro: hay que devolverle los huesos como los dejó.
    if (alzado) for (const { o, que, suyo } of dePie) o[que].fromArray(suyo)
    alzado = false
    mezclador.update(paso)
  }

  return {
    mezclador,
    avanzar,
    /** Pone de pie a quien trabaja sentado sin tocar lo que hacen los brazos; de 0 a 1. Se llama después de `avanzar`. */
    levantar(cuanto: number) {
      if (!cuanto) return
      alzado = true
      for (const { o, que, valor, suyo } of dePie) {
        o[que].toArray(suyo)
        if (que === 'position') o.position.lerp(new THREE.Vector3().fromArray(valor), cuanto)
        else o.quaternion.slerp(new THREE.Quaternion().fromArray(valor), cuanto)
      }
    },
    cambiar(clip: Clip, segundos = FUNDIDO) {
      if (clip === actual) return
      const siguiente = partes.get(clip)!
      // Si aún se estaba yendo, vuelve desde donde está.
      if (!siguiente.cuerpo.isRunning()) siguiente.cuerpo.reset().setEffectiveWeight(0).play()
      if (actual) partes.get(actual)!.piezas.stop()
      for (const p of piezas) portador(clip, p).add(hueso(p))
      siguiente.piezas.reset().play().time = siguiente.cuerpo.time
      fundido = actual ? segundos : 0
      actual = clip
      avanzar(0)
    },
  }
}

/** Las pistas de cada pieza, medidas desde quien la lleva. */
function relativas(modelo: THREE.Object3D, clip: THREE.AnimationClip, pares: [THREE.Object3D, THREE.Object3D][]) {
  const previo = new THREE.AnimationMixer(modelo)
  previo.clipAction(clip).play()
  const tiempos = Array.from({ length: Math.round(clip.duration * 30) + 1 }, (_, i) => i / 30)
  const valores = pares.map(() => ({ position: [] as number[], quaternion: [] as number[], scale: [] as number[] }))
  const m = new THREE.Matrix4()
  const [lugar, giro, talla] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()]
  for (const t of tiempos) {
    previo.setTime(t)
    modelo.updateMatrixWorld(true)
    pares.forEach(([pieza, quien], i) => {
      m.copy(quien.matrixWorld).invert().multiply(pieza.matrixWorld).decompose(lugar, giro, talla)
      valores[i].position.push(...lugar.toArray())
      valores[i].quaternion.push(...giro.toArray())
      valores[i].scale.push(...talla.toArray())
    })
  }
  previo.stopAllAction()
  previo.uncacheRoot(modelo)
  return pares.flatMap(([{ name }], i) => [
    new THREE.VectorKeyframeTrack(`${name}.position`, tiempos, valores[i].position),
    new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, tiempos, valores[i].quaternion),
    new THREE.VectorKeyframeTrack(`${name}.scale`, tiempos, valores[i].scale),
  ])
}
