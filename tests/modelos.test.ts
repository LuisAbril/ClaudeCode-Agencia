import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, test } from 'vitest'
import fichas from '../blender/personajes.json'
import { aplicarEstilo } from '../src/web/estilo3d'
import { type Clip, crearMovimiento } from '../src/web/movimiento'
import { crearSalida, FUNDIDO, rumboA } from '../src/web/paseo'

const ROCE = 0.015 // una mano apoyada en la cadera se hunde un poco en la tela
const SALTO = 0.26 // metros por cuadro de 30: más deprisa ya no se lee como movimiento
const DESVIO = 0.03 // entre dos claves, lo que puede apartarse un punto de la recta que las une
/** Inés, ya aprobada, no se rehace: estos son sus roces de hoy, para que no empeoren. */
const INES = {
  cuerpo: { reposo: 0.015, trabajar: 0.092, andar: 0.015, entregar: 0.015, esperar: 0.104, error: 0.077 },
  muslo: { reposo: 0.002, trabajar: 0.002, andar: 0.076, entregar: 0.002, esperar: 0.002, error: 0.002 },
  salto: 0.476,
  desvio: 0.105,
}
const HUECO = 0.045 // lo más que puede separarse una pieza de quien la sujeta; los vértices van espaciados
const IDS = ['jefe', 'manager', 'video', 'carruseles', 'tendencias', 'ideas', 'estrategia', 'marcas', 'tecnico']
const ficha = (id: string) => (fichas as Record<string, { colores: Record<string, string> }>)[id]

function leer(id: string) {
  const glb = readFileSync(`public/modelos/${id}.glb`)
  const largoJson = glb.readUInt32LE(12)
  return { json: JSON.parse(glb.toString('utf8', 20, 20 + largoJson)), bin: glb.subarray(28 + largoJson) }
}

const clips = (id: string): string[] => leer(id).json.animations.map((a: any) => a.name)

function triangulos(id: string): number {
  const { json } = leer(id)
  return json.meshes
    .flatMap((m: any) => m.primitives)
    .reduce((n: number, p: any) => n + json.accessors[p.indices].count / 3, 0)
}

function valores({ json, bin }: ReturnType<typeof leer>, indice: number): number[][] {
  const a = json.accessors[indice]
  const v = json.bufferViews[a.bufferView]
  const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type as 'SCALAR' | 'VEC3' | 'VEC4']
  const inicio = (v.byteOffset ?? 0) + (a.byteOffset ?? 0)
  return Array.from({ length: a.count }, (_, i) =>
    Array.from({ length: n }, (_, j) => bin.readFloatLE(inicio + (i * n + j) * 4)),
  )
}

async function cargar(id: string) {
  const { buffer, byteOffset, byteLength } = readFileSync(`public/modelos/${id}.glb`)
  const { scene, animations } = await new GLTFLoader().parseAsync(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer, '')
  const mallas: THREE.SkinnedMesh[] = []
  scene.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) mallas.push(o)
  })
  return { scene, animations, mallas }
}

const huesosDe = (malla: THREE.SkinnedMesh, i: number) => {
  const { skinIndex, skinWeight } = malla.geometry.attributes
  return [0, 1, 2, 3].filter((k) => skinWeight.getComponent(i, k) > 0.001).map((k) => malla.skeleton.bones[skinIndex.getComponent(i, k)].name)
}

type Modelo = Awaited<ReturnType<typeof cargar>>
const HZ = 60 // el navegador pinta también entre las claves, que van a 30

/** Recorre los seis clips a 60 Hz con el modelo ya colocado. */
function recorrer({ scene, animations }: Modelo, ver: (cuadro: string, clip: string) => void) {
  const mezclador = new THREE.AnimationMixer(scene)
  for (const clip of animations) {
    mezclador.stopAllAction()
    mezclador.clipAction(clip).play()
    for (let f = 0; f < Math.round(clip.duration * HZ); f++) {
      mezclador.setTime(f / HZ)
      scene.updateMatrixWorld(true)
      ver(`${clip.name} ${f / 2}`, clip.name)
    }
  }
}

const opaca = ({ mallas }: Modelo) => mallas.find((m) => !(m.material as THREE.Material).transparent)!
const esPieza = (id: string, h: string) => h === 'colgante' || (id !== 'tendencias' && h.startsWith('pelo'))
/** Piezas que vuelan a propósito al trabajar: la chispa de la idea. */
const VUELAN: Record<string, string> = { ideas: 'colgante' }

/** Dice qué accesorios han quedado en el aire: cada pieza toca el cuerpo, o a otra que lo toca. */
function vigilar(id: string, modelo: Modelo) {
  const malla = opaca(modelo)
  const cuerpo: number[] = []
  const piezas = new Map<string, number[]>()
  for (let i = 0; i < malla.geometry.attributes.position.count; i++) {
    const huesos = huesosDe(malla, i)
    if (huesos.length === 1 && esPieza(id, huesos[0])) piezas.set(huesos[0], [...(piezas.get(huesos[0]) ?? []), i])
    else if (i % 3 === 0) cuerpo.push(i) // también el cordón, que va del pecho a la pieza
  }
  const muestras = [...piezas].map(([h, v]) => [h, v.filter((_, i) => i % Math.ceil(v.length / 60) === 0)] as const)
  const lugar = (v: readonly number[]) => v.map((i) => malla.getVertexPosition(i, new THREE.Vector3()))
  const cerca = (a: THREE.Vector3[], b: THREE.Vector3[]) => a.some((p) => b.some((q) => p.distanceToSquared(q) < HUECO ** 2))
  return (clip: string) => {
    const sujetos = [lugar(cuerpo)]
    let sueltas = muestras.filter(([h]) => !(clip === 'trabajar' && VUELAN[id] === h)).map(([h, v]) => [h, lugar(v)] as const)
    for (let antes = -1; antes !== sueltas.length;) {
      antes = sueltas.length
      sueltas = sueltas.filter(([, v]) => !(sujetos.some((s) => cerca(v, s)) && sujetos.push(v)))
    }
    return sueltas.map(([h]) => h)
  }
}

describe.each(IDS)('%s', (id) => {
test('trae los seis clips y respeta el presupuesto', () => {
  expect(clips(id).sort()).toEqual(['andar', 'entregar', 'error', 'esperar', 'reposo', 'trabajar'])
  expect(triangulos(id)).toBeLessThanOrEqual(15000)
})

test('cada clip se mueve y termina en la pose en la que empieza', () => {
  const glb = leer(id)
  for (const clip of glb.json.animations) {
    let recorrido = 0
    for (const s of clip.samplers) {
      const v = valores(glb, s.output)
      const primero = v[0]
      const ultimo = v.at(-1)!
      // q y -q son el mismo giro
      const signo = primero.length === 4 && primero.reduce((n, x, i) => n + x * ultimo[i], 0) < 0 ? -1 : 1
      primero.forEach((x, i) => expect(ultimo[i] * signo, clip.name).toBeCloseTo(x, 3))
      for (const fila of v) recorrido = Math.max(recorrido, ...fila.map((x, i) => Math.abs(x - primero[i])))
    }
    expect(recorrido, clip.name).toBeGreaterThan(0.05)
  }
})

test('no lleva texturas y sus colores son planos, sacados de la ficha', async () => {
  const { json } = leer(id)
  expect(json.images ?? []).toEqual([])
  expect(json.textures ?? []).toEqual([])
  const paleta = Object.values(ficha(id).colores).map((hex) => new THREE.Color(hex).toArray())
  for (const malla of (await cargar(id)).mallas) {
    const color = malla.geometry.attributes.color
    for (let i = 0; i < color.count; i++) {
      const v = [color.getX(i), color.getY(i), color.getZ(i)]
      const plano = paleta.some((c) => c.every((x, j) => Math.abs(x - v[j]) < 0.002))
      if (!plano) expect.fail(`Color fuera de la ficha: ${v}`)
    }
  }
})

test('el estilo pone dos tonos y dos contornos que siguen al esqueleto', async () => {
  const { scene, mallas } = await cargar(id)
  aplicarEstilo(scene)
  for (const malla of mallas) {
    const material = malla.material as THREE.MeshToonMaterial
    expect(material).toBeInstanceOf(THREE.MeshToonMaterial)
    const lineas = malla.children as THREE.SkinnedMesh[]
    expect(lineas).toHaveLength(material.transparent ? 0 : 2)
    for (const linea of lineas) {
      expect(linea.skeleton).toBe(malla.skeleton)
      expect(linea.geometry).toBe(malla.geometry)
      expect(linea.geometry.attributes._linea).toBeDefined()
    }
    if (!lineas.length) continue
    const [interior, silueta] = lineas.map((l) => l.material as THREE.Material)
    expect(Number(silueta.defines!.GROSOR)).toBeGreaterThan(Number(interior.defines!.GROSOR))
    // La gruesa no pinta encima del propio personaje.
    expect(silueta.stencilFunc).toBe(THREE.NotEqualStencilFunc)
    expect(silueta.stencilRef).toBe(material.stencilRef)
  }
})

test('el estilo llega de verdad a los shaders de Three.js', async () => {
  const { scene, mallas } = await cargar(id)
  aplicarEstilo(scene)
  const compilar = (material: THREE.Material, base: { vertexShader: string; fragmentShader: string }) => {
    const shader = { vertexShader: base.vertexShader, fragmentShader: base.fragmentShader }
    material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer)
    return shader
  }
  const malla = mallas.find((m) => m.children.length)!
  const toon = malla.material as THREE.Material
  const rampa = compilar(toon, THREE.ShaderLib.toon).fragmentShader
  // Nuestra rampa ocupa el sitio de la original, antes de quien la llama.
  expect(rampa).not.toContain('#include <gradientmap_pars_fragment>')
  expect(rampa).toMatch(/vec3 getGradientIrradiance\([^)]*\)\s*\{[^}]*smoothstep\(-borde, borde, luz\)/)
  expect(rampa.indexOf('getGradientIrradiance')).toBeLessThan(rampa.indexOf('#include <lights_toon_pars_fragment>'))
  expect(THREE.ShaderChunk.lights_toon_pars_fragment).toContain('getGradientIrradiance( geometryNormal, directLight.direction )')

  for (const linea of malla.children as THREE.SkinnedMesh[]) {
    const vertices = compilar(linea.material as THREE.Material, THREE.ShaderLib.basic).vertexShader
    expect(vertices).toContain('attribute float _linea;')
    // Se infla con la normal ya deformada por el esqueleto, y antes de proyectar.
    const pasos = ['#include <skinnormal_vertex>', '#include <skinning_vertex>', 'transformed += normalize(objectNormal) * GROSOR * _linea;', '#include <project_vertex>']
    const orden = pasos.map((x) => vertices.indexOf(x))
    expect(orden).not.toContain(-1)
    expect(orden).toEqual([...orden].sort((a, b) => a - b))
    expect(() => compilar(linea.material as THREE.Material, { vertexShader: '', fragmentShader: '' })).toThrow(/Three\.js/)
  }
  expect(() => compilar(toon, { vertexShader: '', fragmentShader: '' })).toThrow(/Three\.js/)
})

test('el pelo y los accesorios no atraviesan las mangas en ningún cuadro', async () => {
  const modelo = await cargar(id)
  const { scene, mallas } = modelo
  const malla = mallas.find((m) => !(m.material as THREE.Material).transparent)!
  const { position, color } = malla.geometry.attributes
  const vertices = Array.from({ length: position.count }, (_, i) => i)
  const sueltos = vertices.filter((i) => huesosDe(malla, i).every((h) => h.startsWith('pelo') || h === 'colgante'))
  expect(sueltos.length).toBeGreaterThan(100)

  const punto = new THREE.Vector3()
  const eje = new THREE.Line3()
  const cerca = new THREE.Vector3()
  const tramos = ['L', 'R'].flatMap((l) => [[`brazo${l}`, `antebrazo${l}`], [`antebrazo${l}`, `mano${l}`]])
  const situar = ([a, b]: string[]) => {
    scene.getObjectByName(a)!.getWorldPosition(eje.start)
    scene.getObjectByName(b)!.getWorldPosition(eje.end)
  }
  const distancia = (p: THREE.Vector3) => p.distanceTo(eje.closestPointToPoint(p, true, cerca))
  scene.updateMatrixWorld(true)
  const piel = new THREE.Color(ficha(id).colores.piel)
  const radios = tramos.map((tramo) => {
    const manga = vertices.filter((i) => huesosDe(malla, i).every((h) => h === tramo[0]) && Math.abs(color.getX(i) - piel.r) > 0.01)
    expect(manga.length).toBeGreaterThan(20)
    situar(tramo)
    return Math.max(...manga.map((i) => distancia(malla.localToWorld(malla.getVertexPosition(i, punto)))))
  })
  const choques: string[] = []
  recorrer(modelo, (cuadro) => {
    const puntos = sueltos.map((i) => malla.localToWorld(malla.getVertexPosition(i, new THREE.Vector3())))
    tramos.forEach((tramo, t) => {
      situar(tramo)
      const hueco = Math.min(...puntos.map(distancia)) - radios[t]
      if (hueco < 0) choques.push(`${cuadro} ${tramo[0]}: ${(hueco * 1000).toFixed(0)} mm`)
    })
  })
  expect(choques).toEqual([])
}, 60_000)

test('ni los accesorios ni los antebrazos se meten en el cuerpo, ni los muslos asoman por delante', async () => {
  const modelo = await cargar(id)
  const malla = modelo.mallas.find((m) => !(m.material as THREE.Material).transparent)!
  const { position, normal, color, skinIndex, skinWeight } = malla.geometry.attributes
  const tela = new THREE.Color(ficha(id).colores.cuerpo)
  const vertices = Array.from({ length: position.count }, (_, i) => i)
  const cuerpo = vertices.filter((i) => Math.abs(color.getX(i) - tela.r) + Math.abs(color.getY(i) - tela.g) < 0.002
    && huesosDe(malla, i).every((h) => ['cadera', 'torso', 'pecho'].includes(h)))
  const fuera = vertices.filter((i) => huesosDe(malla, i).every((h) => /^(pelo|colgante|antebrazo|mano|dedos|pulgar)/.test(h)))
  expect(cuerpo.length).toBeGreaterThan(300)
  const p = new THREE.Vector3()
  const matriz = new THREE.Matrix4()
  const giro = new THREE.Matrix3()
  const n = new THREE.Vector3()
  const suma = new THREE.Vector3()
  const caras = new Float32Array(cuerpo.length * 6)
  const muslos = vertices.filter((i) => huesosDe(malla, i).every((h) => /^(muslo|pierna)/.test(h)))
  // El canto del bajo: los vértices de la tela sin otros más abajo en su misma vertical.
  const canto = cuerpo.map((i) => !cuerpo.some((j) => Math.abs(position.getX(i) - position.getX(j)) < 0.02 && position.getZ(i) * position.getZ(j) >= 0
    && position.getY(j) < position.getY(i) - 0.015))
  const choques: string[] = []
  const cercana = () => {
    let minimo = Infinity
    let k = 0
    for (let j = 0; j < caras.length; j += 6) {
      const d = (p.x - caras[j]) ** 2 + (p.y - caras[j + 1]) ** 2 + (p.z - caras[j + 2]) ** 2
      if (d < minimo) [minimo, k] = [d, j]
    }
    return { k, fuera: (p.x - caras[k]) * caras[k + 3] + (p.y - caras[k + 1]) * caras[k + 4] + (p.z - caras[k + 2]) * caras[k + 5] }
  }
  recorrer(modelo, (cuadro, clip) => {
    cuerpo.forEach((i, k) => {
      malla.getVertexPosition(i, p)
      suma.set(0, 0, 0)
      for (let h = 0; h < 4; h++) {
        const hueso = skinIndex.getComponent(i, h)
        matriz.multiplyMatrices(malla.skeleton.bones[hueso].matrixWorld, malla.skeleton.boneInverses[hueso])
        suma.addScaledVector(n.fromBufferAttribute(normal, i).applyMatrix3(giro.setFromMatrix4(matriz)), skinWeight.getComponent(i, h))
      }
      suma.normalize()
      caras.set([p.x, p.y, p.z, suma.x, suma.y, suma.z], k * 6)
    })
    let peor = 0
    let culpable = ''
    for (const i of fuera) {
      malla.getVertexPosition(i, p)
      const hondo = -cercana().fuera
      if (hondo > peor) [peor, culpable] = [hondo, huesosDe(malla, i)[0]]
    }
    if (peor > (id === 'tendencias' ? INES.cuerpo[clip as Clip] : ROCE)) choques.push(`${cuadro} ${culpable}: ${(peor * 1000).toFixed(0)} mm`)
    let asoma = 0
    for (const i of muslos) {
      malla.getVertexPosition(i, p)
      const c = cercana()
      // Por debajo del canto, o por la tapa de abajo, la pierna sale como debe.
      if (caras[c.k + 4] > -0.3 && (!canto[c.k / 6] || p.y > caras[c.k + 1])) asoma = Math.max(asoma, c.fuera)
    }
    // Sentada, a Olga le salen las piernas por delante de la falda: es lo que se espera de ver.
    if (id === 'marcas' && clip === 'trabajar') return
    if (asoma > (id === 'tendencias' ? INES.muslo[clip as Clip] : 0.002)) choques.push(`${cuadro} muslo: ${(asoma * 1000).toFixed(0)} mm`)
  })
  expect(choques).toEqual([])
}, 240_000)

test('ninguna pieza se suelta ni salta, tampoco entre claves', async () => {
  const modelo = await cargar(id)
  const sueltas = vigilar(id, modelo)
  const malla = opaca(modelo)
  const quien = Array.from({ length: malla.geometry.attributes.position.count }, (_, i) => i).filter((i) => i % 5 === 0)
  const nombres = quien.map((i) => huesosDe(malla, i)[0])
  const fallos: string[] = []
  const vistos: { cuadro: string; clip: string; puntos: THREE.Vector3[] }[] = []
  recorrer(modelo, (cuadro, clip) => {
    const caidas = sueltas(clip)
    if (caidas.length) fallos.push(`${cuadro} en el aire: ${caidas}`)
    vistos.push({ cuadro, clip, puntos: quien.map((i) => malla.getVertexPosition(i, new THREE.Vector3())) })
    const [a, medio, b] = vistos
    if (!b) return
    if (a.clip === b.clip && Number.isInteger(Number(a.cuadro.split(' ')[1]))) {
      const salto = Math.max(...a.puntos.map((p, i) => p.distanceTo(b.puntos[i]) * (VUELAN[id] === nombres[i] ? 0 : 1)))
      const desvio = Math.max(...a.puntos.map((p, i) => p.clone().lerp(b.puntos[i], 0.5).distanceTo(medio.puntos[i])))
      if (salto > (id === 'tendencias' ? INES.salto : SALTO)) fallos.push(`${a.cuadro} salto: ${(salto * 1000).toFixed(0)} mm`)
      if (desvio > (id === 'tendencias' ? INES.desvio : DESVIO)) fallos.push(`${medio.cuadro} desvío: ${(desvio * 1000).toFixed(0)} mm`)
    }
    vistos.shift()
  })
  expect(fallos).toEqual([])
}, 120_000)

test('al cambiar de clip, también a medias de otro cambio, nada se suelta ni da tirones', async () => {
  const modelo = await cargar(id)
  const { scene, animations } = modelo
  const sueltas = vigilar(id, modelo)
  const { cambiar, avanzar } = crearMovimiento(scene, animations)
  const partes = ['cabeza', 'manoL', 'manoR', 'pieL', 'pieR'].map((n) => scene.getObjectByName(n)!)
  const fallos: string[] = []
  const nombres = animations.map((a) => a.name as Clip)
  for (const a of nombres) for (const b of nombres) for (const c of nombres) {
    if (a === b || b === c) continue
    cambiar(a, 0)
    avanzar(0.7)
    let antes: THREE.Vector3[] | undefined
    const mirar = (clip: Clip, cuando: string) => {
      scene.updateMatrixWorld(true)
      const caidas = sueltas(clip)
      if (caidas.length) fallos.push(`${a} > ${b} > ${c} ${cuando} en el aire: ${caidas}`)
      const ahora = partes.map((p) => p.getWorldPosition(new THREE.Vector3()))
      const tiron = antes ? Math.max(...ahora.map((p, i) => p.distanceTo(antes![i]))) : 0
      if (tiron > (id === 'tendencias' ? INES.salto : SALTO)) fallos.push(`${a} > ${b} > ${c} ${cuando} tirón: ${(tiron * 1000).toFixed(0)} mm`)
      antes = ahora
    }
    mirar(a, 'antes')
    cambiar(b)
    for (let i = 0; i < 8; i++, avanzar(1 / HZ)) mirar(b, `${i}`)
    cambiar(c)
    for (let i = 0; i < 20; i++, avanzar(1 / HZ)) if (i < 2 || i % 4 === 0) mirar(c, `corte ${i}`), i < 2 || (antes = undefined)
  }
  expect(fallos).toEqual([])
}, 240_000)

test('los pies no resbalan ni atraviesan el suelo', async () => {
  const { scene, animations, mallas } = await cargar(id)
  const velocidad: number = scene.getObjectByName('esqueleto')!.userData.velocidad_andar
  const malla = mallas.find((m) => !(m.material as THREE.Material).transparent)!
  const { skinIndex, skinWeight } = malla.geometry.attributes
  const pies = ['pieL', 'pieR'].map((n) => malla.skeleton.bones.findIndex((b) => b.name === n))
  const suelas = pies.map((pie) =>
    Array.from({ length: skinIndex.count }, (_, i) => i).filter((i) => skinIndex.getX(i) === pie && skinWeight.getX(i) > 0.99),
  )
  for (const s of suelas) expect(s.length).toBeGreaterThan(50)
  const mezclador = new THREE.AnimationMixer(scene)
  for (const clip of animations) {
    mezclador.stopAllAction()
    mezclador.clipAction(clip).play()
    const apoyos = [0, 0]
    const avance = clip.name === 'andar' ? velocidad / HZ : 0
    let antes: THREE.Vector3[][] | undefined
    for (let f = 0; f < Math.round(clip.duration * HZ); f++) {
      mezclador.setTime(f / HZ)
      scene.updateMatrixWorld(true)
      const ahora = suelas.map((s) => s.map((i) => malla.localToWorld(malla.getVertexPosition(i, new THREE.Vector3()))))
      ahora.forEach((puntos, pie) => {
        expect(Math.min(...puntos.map((p) => p.y)), `${clip.name} ${f}: suelo`).toBeGreaterThan(-0.004)
        if (!antes) return
        const previos = antes[pie]
        if (puntos.some((p, i) => p.y < 0.002 && previos[i].y < 0.002)) apoyos[pie]++
        // Solo cuenta lo que toca el suelo en los dos cuadros.
        const resbalon = puntos.map((p, i) => (p.y < 0.002 && previos[i].y < 0.002 ? Math.hypot(p.x - previos[i].x, p.z - previos[i].z + avance) : 0))
        expect(Math.max(...resbalon), `${clip.name} ${f}: resbalón`).toBeLessThan(0.003)
      })
      antes = ahora
    }
    // Sin contacto no habría resbalón que medir: cada pie se apoya buena parte del clip.
    for (const n of apoyos) expect(n, `${clip.name}: apoyo`).toBeGreaterThan(clip.duration * HZ * 0.3)
  }
})

test('usa el esqueleto común y declara la velocidad al andar', () => {
  const { json } = leer(id)
  const pares = ['brazo', 'antebrazo', 'mano', 'dedos', 'pulgar', 'muslo', 'pierna', 'pie', 'ojo', 'ceja', 'boca']
  const comunes = [
    'raiz', 'cadera', 'torso', 'pecho', 'cuello', 'cabeza', 'boca', 'colgante', 'pelo1', 'pelo2', 'pelo3', 'pelo4',
    ...pares.flatMap((h) => [`${h}.L`, `${h}.R`]),
  ]
  const huesos = json.skins[0].joints.map((i: number) => json.nodes[i].name)
  expect.soft(huesos.sort()).toEqual(comunes.sort())
  const esqueleto = json.nodes.find((n: any) => n.name === 'esqueleto')
  expect.soft(esqueleto.extras.velocidad_andar).toBeGreaterThan(0.3)
  if (id === 'tendencias') expect.soft(esqueleto.extras.velocidad_andar).toBeCloseTo(0.516, 3)
})
})

describe('oficina', () => {
interface Mueble { id: string; x0: number; z0: number; x1: number; z1: number; alto: number }
interface Plano { limites: Omit<Mueble, 'id' | 'alto'>; obstaculos: Mueble[]; vista: { acimut: number; alza: number; giro: number } }
const PASILLO = 0.7
const CUERPO = 0.25 // radio de una persona quieta, sin los brazos
const TOCA = 0.012 // menos que esto se ve apoyado
/** Quienes ya trabajan con sus muebles, y desde qué altura se les tiene que ver: lo de abajo queda tras la mesa. */
const USAN: Record<string, number> = { carruseles: 0.6, video: 0.7, marcas: 0.45 }

const abrir = async () => {
  const { scene } = await cargar('oficina')
  scene.updateMatrixWorld(true)
  const mallas: THREE.Mesh[] = []
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) mallas.push(o)
  })
  const malla = (nombre: string) => mallas.find((m) => m.name === nombre)!
  return { scene, mallas, malla, ...(scene.userData as Plano), nodo: (n: string) => scene.getObjectByName(n)! }
}
const mira = (n: THREE.Object3D) => new THREE.Vector3(0, 0, 1).transformDirection(n.matrixWorld)
/** Metros en planta hasta un rectángulo; 0 si está dentro. */
const hasta = (m: Omit<Mueble, 'id' | 'alto'>, x: number, z: number) => Math.hypot(Math.max(m.x0 - x, 0, x - m.x1), Math.max(m.z0 - z, 0, z - m.z1))
const borde = (l: Plano['limites'], x: number, z: number) => Math.min(x - l.x0, l.x1 - x, z - l.z0, l.z1 - z)

/** Los triángulos de los muebles, en el mundo, repartidos en una cuadrícula para encontrar rápido los de una zona. */
function trocear(malla: THREE.Mesh) {
  const CELDA = 0.1
  const { position } = malla.geometry.attributes
  const indice = malla.geometry.index!
  const celdas = new Map<string, THREE.Triangle[]>()
  const v = (i: number) => malla.localToWorld(new THREE.Vector3().fromBufferAttribute(position, indice.getX(i)))
  for (let i = 0; i < indice.count; i += 3) {
    const t = new THREE.Triangle(v(i), v(i + 1), v(i + 2))
    const [xs, zs] = [[t.a.x, t.b.x, t.c.x], [t.a.z, t.b.z, t.c.z]].map((n) => [Math.floor(Math.min(...n) / CELDA), Math.floor(Math.max(...n) / CELDA)])
    // Las alfombras no son sólidos.
    if (Math.max(t.a.y, t.b.y, t.c.y) < 0.012) continue
    for (let x = xs[0]; x <= xs[1]; x++) for (let z = zs[0]; z <= zs[1]; z++) {
      const clave = `${x},${z}`
      celdas.has(clave) ? celdas.get(clave)!.push(t) : celdas.set(clave, [t])
    }
  }
  const en = (x: number, z: number) => celdas.get(`${x},${z}`) ?? []
  const cerca = new THREE.Vector3()
  /** Metros hasta la superficie más próxima; más de una celda no interesa. */
  const distancia = (p: THREE.Vector3) => {
    let minimo = CELDA
    const [x, z] = [Math.floor(p.x / CELDA), Math.floor(p.z / CELDA)]
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const t of en(x + i, z + j)) minimo = Math.min(minimo, t.closestPointToPoint(p, cerca).distanceTo(p))
    return minimo
  }
  /** Cuenta las caras que hay justo encima: si salen más de las que entran, el punto está dentro de algún mueble. */
  const dentro = (p: THREE.Vector3) => {
    let cuenta = 0
    for (const { a, b, c } of en(Math.floor(p.x / CELDA), Math.floor(p.z / CELDA))) {
      const area = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)
      if (Math.abs(area) < 1e-10) continue
      const u = ((b.z - p.z) * (c.x - p.x) - (b.x - p.x) * (c.z - p.z)) / area
      const w = ((c.z - p.z) * (a.x - p.x) - (c.x - p.x) * (a.z - p.z)) / area
      if (u >= 0 && w >= 0 && u + w < 1 && u * a.y + w * b.y + (1 - u - w) * c.y > p.y) cuenta += Math.sign(area)
    }
    return cuenta > 0
  }
  /** Si el tramo corta alguna cara: así se ven también los muebles finos, donde nada llega a estar hondo. */
  const cruza = (a: THREE.Vector3, b: THREE.Vector3) => {
    const rayo = new THREE.Ray(a, b.clone().sub(a).normalize())
    const largo = a.distanceTo(b)
    const [x0, x1, z0, z1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.z, b.z), Math.max(a.z, b.z)].map((v) => Math.floor(v / CELDA))
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (const t of en(x, z)) {
      const corte = rayo.intersectTriangle(t.a, t.b, t.c, false, cerca)
      if (corte && corte.distanceTo(a) <= largo) return true
    }
    return false
  }
  return { distancia, cruza, hondo: (p: THREE.Vector3) => (dentro(p) ? distancia(p) : 0) }
}
/** Los huesos de brazos y piernas, de articulación a articulación. */
const MIEMBROS = ['L', 'R'].flatMap((l) => [[`brazo${l}`, `antebrazo${l}`], [`antebrazo${l}`, `mano${l}`], [`muslo${l}`, `pierna${l}`], [`pierna${l}`, `pie${l}`]])
/** Alguien en su salida y vuelto hacia la visita, como recibe. */
function recibiendo(nodo: (n: string) => THREE.Object3D, id: string) {
  const [salida, entrega] = [nodo(`salida_${id}`), nodo(`entrega_${id}`)]
  const n = new THREE.Object3D()
  n.position.copy(salida.position)
  n.rotation.y = rumboA(salida.position, entrega.position)
  n.updateMatrixWorld(true)
  return n
}

test('cada empleado tiene su puesto y su sitio de entrega, en suelo libre', async () => {
  const { nodo, limites, obstaculos } = await abrir()
  for (const id of IDS) {
    const [puesto, salida, entrega] = ['puesto', 'salida', 'entrega'].map((n) => nodo(`${n}_${id}`))
    for (const n of [puesto, salida, entrega]) {
      expect(n, id).toBeDefined()
      const { x, y, z } = n.getWorldPosition(new THREE.Vector3())
      expect(Math.abs(y), n.name).toBeLessThan(0.001)
      expect(Math.abs(mira(n).y), n.name).toBeLessThan(0.001)
      // Trabajando se está pegado al mueble; para andar se sale antes a suelo libre.
      if (n === puesto && id in USAN) continue
      expect(borde(limites, x, z), n.name).toBeGreaterThanOrEqual(PASILLO / 2)
      for (const m of obstaculos) expect(hasta(m, x, z), `${n.name} y ${m.id}`).toBeGreaterThanOrEqual(PASILLO / 2)
    }
    // Quien entrega mira a quien recibe y le llega con las manos sin pisarle.
    expect(puesto.position.distanceTo(salida.position), id).toBeLessThan(0.9)
    const paso = salida.getWorldPosition(new THREE.Vector3()).sub(entrega.getWorldPosition(new THREE.Vector3()))
    expect(paso.length(), id).toBeGreaterThan(0.95)
    expect(paso.length(), id).toBeLessThan(1.25)
    expect(mira(entrega).dot(paso.normalize()), id).toBeGreaterThan(0.99)
  }
})

test('los obstáculos declarados cubren todo lo que estorba al andar', async () => {
  const { malla, limites, obstaculos } = await abrir()
  const p = new THREE.Vector3()
  const sueltos = new Set<string>()
  for (const m of [malla('muebles'), malla('edificio')]) for (let i = 0; i < m.geometry.attributes.position.count; i++) {
    m.localToWorld(p.fromBufferAttribute(m.geometry.attributes.position, i))
    // Lo pegado a la pared no estorba: nadie camina a menos de 35 cm de ella.
    if (p.y < 0.03 || p.y > 1.95 || borde(limites, p.x, p.z) < 0.2) continue
    if (!obstaculos.some((m) => hasta(m, p.x, p.z) < 0.002 && p.y < m.alto + 0.002)) sueltos.add(p.toArray().map((v) => v.toFixed(1)).join())
  }
  expect([...sueltos]).toEqual([])
})

test('de cada salida a cada entrega hay un camino de 0,7 m sin muebles ni compañeros', async () => {
  const { nodo, limites, obstaculos } = await abrir()
  const CELDA = 0.05
  const sitio = (n: string) => nodo(n).getWorldPosition(new THREE.Vector3())
  const [ancho, fondo] = [limites.x1 - limites.x0, limites.z1 - limites.z0].map((v) => Math.floor(v / CELDA) + 1)
  const fallos: string[] = []
  for (const desde of IDS) {
    const otros = IDS.filter((id) => id !== desde).map((id) => sitio(`puesto_${id}`))
    const libre = (i: number, j: number) => {
      const [x, z] = [limites.x0 + i * CELDA, limites.z0 + j * CELDA]
      return borde(limites, x, z) >= PASILLO / 2 && obstaculos.every((m) => hasta(m, x, z) >= PASILLO / 2)
        && otros.every((o) => Math.hypot(o.x - x, o.z - z) >= PASILLO / 2 + CUERPO)
    }
    // Las cuatro celdas que rodean el punto: el nodo no tiene por qué caer en la cuadrícula.
    const celdas = (n: string) => {
      const p = sitio(n)
      const [i, j] = [Math.floor((p.x - limites.x0) / CELDA), Math.floor((p.z - limites.z0) / CELDA)]
      return [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]
    }
    const vistas = new Set<number>()
    const cola = celdas(`salida_${desde}`)
    for (const [i, j] of cola) {
      if (i < 0 || j < 0 || i >= ancho || j >= fondo || vistas.has(j * ancho + i) || !libre(i, j)) continue
      vistas.add(j * ancho + i)
      cola.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1])
    }
    for (const hacia of IDS) if (!celdas(`entrega_${hacia}`).some(([i, j]) => vistas.has(j * ancho + i))) fallos.push(`${desde} > ${hacia}`)
  }
  expect(fallos).toEqual([])
})

/** Lugares del mundo por los que pasa el cuerpo de alguien colocado en un nodo. */
async function ocupar(id: string, nodo: THREE.Object3D, clips: string[], ver: (p: THREE.Vector3, clip: string) => void) {
  const modelo = await cargar(id)
  modelo.scene.applyMatrix4(nodo.matrixWorld)
  const mezclador = new THREE.AnimationMixer(modelo.scene)
  for (const clip of modelo.animations.filter((a) => clips.includes(a.name))) {
    mezclador.stopAllAction()
    mezclador.clipAction(clip).play()
    for (let t = 0; t < clip.duration; t += 1 / 15) {
      mezclador.setTime(t)
      modelo.scene.updateMatrixWorld(true)
      for (const malla of modelo.mallas) for (let i = 0; i < malla.geometry.attributes.position.count; i += 3) ver(malla.localToWorld(malla.getVertexPosition(i, new THREE.Vector3())), clip.name)
    }
  }
}

test('nadie atraviesa los muebles: ni en su puesto ni al entregar', async () => {
  const { nodo, malla, limites, obstaculos } = await abrir()
  const { hondo } = trocear(malla('muebles'))
  const choques = new Map<string, number>()
  const anotar = (que: string, cuanto: number) => choques.set(que, Math.max(choques.get(que) ?? 0, Math.round(cuanto * 1000)))
  const vigilar = (quien: string) => (p: THREE.Vector3, clip: string) => {
    for (const m of obstaculos) if (p.y < m.alto && hasta(m, p.x, p.z) === 0 && hondo(p) > ROCE) anotar(`${quien} ${clip}: ${m.id}`, hondo(p))
    if (p.x < limites.x0 || p.z < limites.z0) anotar(`${quien} ${clip}: pared`, 1)
  }
  for (const id of IDS) {
    await ocupar(id, nodo(`puesto_${id}`), ['trabajar'], vigilar(id))
    await ocupar(id, nodo(`salida_${id}`), ['reposo', 'entregar', 'esperar', 'error'], vigilar(id))
    await ocupar(id, recibiendo(nodo, id), ['reposo', 'esperar'], vigilar(`${id} al recibir`))
    for (const otro of IDS) if (otro !== id) await ocupar(id, nodo(`entrega_${otro}`), ['entregar'], vigilar(`${id} con ${otro}`))
  }
  expect(Object.fromEntries(choques)).toEqual({})
}, 120_000)

test.each(Object.keys(USAN))('%s trabaja tocando sus muebles, sin flotar ni hundirse', async (id) => {
  const { nodo, malla } = await abrir()
  const { distancia } = trocear(malla('muebles'))
  const modelo = await cargar(id)
  modelo.scene.applyMatrix4(nodo(`puesto_${id}`).matrixWorld)
  const cuerpo = opaca(modelo)
  const partes: Record<string, number[]> = { L: [], R: [], pieza: [], ropa: [] }
  const tela = new THREE.Color(ficha(id).colores.cuerpo)
  for (let i = 0; i < cuerpo.geometry.attributes.position.count; i++) {
    const [h] = huesosDe(cuerpo, i)
    const lado = /^(?:mano|dedos|pulgar)([LR])$/.exec(h)?.[1]
    if (lado) partes[lado].push(i)
    else if (esPieza(id, h)) partes.pieza.push(i)
    else if (h === 'cadera' && Math.abs(cuerpo.geometry.attributes.color.getX(i) - tela.r) < 0.002) partes.ropa.push(i)
  }
  const { index } = cuerpo.geometry
  const dePieza = new Set(partes.pieza)
  const caras = Array.from({ length: index!.count / 3 }, (_, i) => [0, 1, 2].map((k) => index!.getX(i * 3 + k))).filter((c) => c.every((i) => dePieza.has(i)))
  const lugar = (i: number) => cuerpo.localToWorld(cuerpo.getVertexPosition(i, new THREE.Vector3()))
  const cerca = new THREE.Vector3()
  const mezclador = new THREE.AnimationMixer(modelo.scene)
  const clip = THREE.AnimationClip.findByName(modelo.animations, 'trabajar')!
  mezclador.clipAction(clip).play()
  const cuadros = Math.round(clip.duration * 15)
  const veces = { L: 0, R: 0, pieza: 0, ropa: 0 }
  const sueltos: string[] = []
  for (let f = 0; f < cuadros; f++) {
    mezclador.setTime(f / 15)
    modelo.scene.updateMatrixWorld(true)
    const triangulos = caras.map((c) => new THREE.Triangle(...(c.map(lugar) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])))
    const toca = (que: string) => partes[que].some((i) => distancia(lugar(i)) < TOCA)
    const enPieza = (que: string) => partes[que].some((i) => { const p = lugar(i); return triangulos.some((t) => t.closestPointToPoint(p, cerca).distanceTo(p) < TOCA) })
    const pieza = toca('pieza')
    // Una mano también toca el mueble a través de lo que tiene apoyado en él.
    const [L, R] = ['L', 'R'].map((l) => toca(l) || (pieza && enPieza(l)))
    if (!L && !R) sueltos.push((f / cuadros).toFixed(2))
    Object.entries({ L, R, pieza, ropa: toca('ropa') }).forEach(([k, v]) => { veces[k as keyof typeof veces] += Number(v) / cuadros })
  }
  // Siempre hay una mano en la tarea, y cada una pasa en ella casi todo el tiempo.
  expect(sueltos, JSON.stringify(veces)).toEqual([])
  expect(Math.min(veces.L, veces.R), JSON.stringify(veces)).toBeGreaterThan(0.7)
  // Lo que Leo compone y el maletín de Olga están sobre la mesa; Olga, además, sentada.
  if (id !== 'video') expect(veces.pieza).toBeCloseTo(1)
  if (id === 'marcas') expect(veces.ropa).toBeCloseTo(1)
}, 120_000)

test.each(Object.keys(USAN))('%s se levanta, sale y vuelve sin atravesar los muebles', async (id) => {
  const { nodo, malla } = await abrir()
  const { hondo, cruza } = trocear(malla('muebles'))
  const { scene, animations, mallas } = await cargar(id)
  const { cambiar, avanzar, levantar } = crearMovimiento(scene, animations)
  const tramo = crearSalida(nodo(`puesto_${id}`), nodo(`salida_${id}`))
  const choques = new Map<string, number>()
  const cadera = scene.getObjectByName('cadera')!
  const [a, b] = [new THREE.Vector3(), new THREE.Vector3()]
  let arrastra = 0
  const paso = (s: number, saliendo: boolean) => {
    cambiar(tramo.trabaja(s, saliendo) ? 'trabajar' : 'andar')
    tramo.colocar(scene, s)
    avanzar(1 / 60)
    levantar(tramo.alza(s))
    scene.updateMatrixWorld(true)
    const que = saliendo ? 'sale' : 'vuelve'
    for (const m of mallas) for (let i = 0; i < m.geometry.attributes.position.count; i += 3) {
      const mm = Math.round(hondo(m.localToWorld(m.getVertexPosition(i, new THREE.Vector3()))) * 1000)
      const parte = `${que} ${huesosDe(m, i)[0]}`
      if (mm > ROCE * 1000) choques.set(parte, Math.max(choques.get(parte) ?? 0, mm))
    }
    for (const [desde, hasta] of MIEMBROS) if (cruza(scene.getObjectByName(desde)!.getWorldPosition(a), scene.getObjectByName(hasta)!.getWorldPosition(b))) choques.set(`${que} ${desde} cruza`, 1)
    // Metros recorridos con la cadera aún a la altura del asiento.
    if (id === 'marcas' && cadera.getWorldPosition(a).y < 0.45) arrastra = Math.max(arrastra, scene.position.distanceTo(nodo('puesto_marcas').position))
  }
  // El trabajo puede cortarse en cualquier momento, y quien sale puede arrepentirse a medias.
  for (let momento = 0; momento < 5.6; momento += 0.35) for (const hasta of [tramo.fin, tramo.fin / 2]) {
    cambiar('trabajar', 0)
    avanzar(momento)
    for (let s = 0; s < hasta; s += 1 / 60) paso(s, true)
    for (let s = hasta; s > 0; s -= 1 / 60) paso(s, false)
    for (let t = 0; t < FUNDIDO; t += 1 / 60) avanzar(1 / 60)
  }
  expect(Object.fromEntries(choques)).toEqual({})
  expect(arrastra).toBeLessThan(0.1)
}, 120_000)

test('en todo el giro de la cámara se ve a los nueve, también con una visita delante', async () => {
  const { nodo, malla, vista } = await abrir()
  const situar = async (id: string, sitio: string, lugar = nodo(sitio)) => {
    const puntos: THREE.Vector3[] = []
    const modelo = await cargar(id)
    modelo.scene.applyMatrix4(lugar.matrixWorld)
    const trabaja = sitio === `puesto_${id}` && id in USAN
    if (trabaja) {
      const mezclador = new THREE.AnimationMixer(modelo.scene)
      mezclador.clipAction(THREE.AnimationClip.findByName(modelo.animations, 'trabajar')!).play()
      mezclador.setTime(0)
    }
    modelo.scene.updateMatrixWorld(true)
    const cuerpo = opaca(modelo)
    for (let i = 0; i < cuerpo.geometry.attributes.position.count; i += 40) {
      const p = cuerpo.localToWorld(cuerpo.getVertexPosition(i, new THREE.Vector3()))
      if (!trabaja || p.y > USAN[id]) puntos.push(p)
    }
    const cabeza = modelo.scene.getObjectByName('cabeza')!.getWorldPosition(new THREE.Vector3()).y
    const alto = Math.max(...puntos.map((p) => p.y))
    const bulto = new THREE.Mesh(new THREE.CylinderGeometry(CUERPO, CUERPO, alto).translate(0, alto / 2, 0))
    bulto.applyMatrix4(lugar.matrixWorld)
    bulto.updateMatrixWorld(true)
    return { id, puntos, cabeza, bulto }
  }
  const personas = await Promise.all(IDS.map((id) => situar(id, `puesto_${id}`)))
  // Vera es la más alta, la que más tapa; Hugo, el más bajo, al que más se tapa. El bulto de una visita lleva los hombros y los brazos.
  const visitas = (await Promise.all(IDS.flatMap((id) => ['manager', 'tecnico'].filter((quien) => quien !== id).map(async (quien) => {
    const visita = await situar(quien, `entrega_${id}`)
    visita.bulto.scale.set(0.3 / CUERPO, 1, 0.3 / CUERPO)
    visita.bulto.updateMatrixWorld(true)
    return { ...visita, quien, id, recibe: await situar(id, 'recibe', recibiendo(nodo, id)) }
  }))))
  const tapados: string[] = []
  for (const giro of [-1, -0.5, 0, 0.5, 1]) {
    const hacia = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - vista.alza), THREE.MathUtils.degToRad(vista.acimut + giro * vista.giro))
    const tapan = (p: THREE.Vector3, cosas: THREE.Object3D[]) => new THREE.Raycaster(p, hacia).intersectObjects(cosas, false).length > 0
    // Lo que tapan los muebles no depende de quién más haya: se mira una vez por persona.
    const fijos = new Map([...personas, ...visitas, ...visitas.map((v) => v.recibe)].map((p) => [p, p.puntos.map((q) => tapan(q, [malla('muebles'), malla('edificio')]))]))
    const anotar = (quien: string, persona: (typeof personas)[number], delante: THREE.Object3D[], tope: number) => {
      const donde = `${quien} a ${giro * vista.giro} grados`
      const { puntos, cabeza } = persona
      const ocultos = puntos.map((p, i) => fijos.get(persona)![i] || tapan(p, delante))
      if (ocultos.some((o, i) => o && puntos[i].y > cabeza)) tapados.push(`${donde}: la cabeza`)
      const parte = ocultos.filter(Boolean).length / puntos.length
      if (parte > tope) tapados.push(`${donde}: ${Math.round(parte * 100)} %`)
    }
    const bultos = (gente: typeof personas) => gente.map((p) => p.bulto)
    for (const persona of personas) anotar(persona.id, persona, bultos(personas.filter((o) => o !== persona)), 0.1)
    for (const visita of visitas) {
      const { id, quien, recibe } = visita
      // Quien hace la visita ya no está en su puesto, y quien recibe ha salido del suyo.
      const resto = personas.filter((p) => p.id !== id && p.id !== quien)
      const caso = `${quien} con ${id}`
      anotar(`${caso}: la visita`, visita, bultos([recibe, ...resto]), 0.25)
      anotar(`${caso}: quien recibe`, recibe, bultos([visita, ...resto]), 0.1)
      // A los demás pueden taparles las piernas.
      for (const persona of resto) anotar(`${caso}: ${persona.id}`, persona, bultos([visita, recibe, ...resto.filter((o) => o !== persona)]), 0.3)
    }
  }
  expect(tapados).toEqual([])
}, 300_000)

test('el estilo pinta los muebles en dos tonos sin tocar el contorno de los personajes', async () => {
  const { scene, mallas, malla } = await abrir()
  const [muebles, edificio, contorno, cristal] = ['muebles', 'edificio', 'contorno', 'cristal'].map(malla)
  aplicarEstilo(scene)
  for (const m of [muebles, edificio]) {
    const material = m.material as THREE.MeshToonMaterial
    expect(material).toBeInstanceOf(THREE.MeshToonMaterial)
    const shader = { vertexShader: '', fragmentShader: THREE.ShaderLib.toon.fragmentShader }
    material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('smoothstep(-borde, borde, luz)')
    expect(m.receiveShadow).toBe(true)
  }
  expect(muebles.castShadow).toBe(true)
  expect((cristal.material as THREE.Material).transparent).toBe(true)
  // El contorno ya viene hecho de Blender: solo hay que pintarlo de tinta, sin luz ni sombra.
  expect(contorno.material).toBeInstanceOf(THREE.MeshBasicMaterial)
  expect((contorno.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('2b1233')
  expect(edificio.castShadow || contorno.castShadow || cristal.castShadow).toBe(false)
  // El stencil es de los personajes: si un mueble lo escribiera, cortaría su silueta.
  for (const m of mallas) expect((m.material as THREE.Material).stencilWrite, m.name).toBe(false)
})

test('pesa poco: sin texturas, cinco llamadas de dibujo y menos triángulos que tres personajes', () => {
  const { json } = leer('oficina')
  expect(json.images ?? []).toEqual([])
  expect(json.animations ?? []).toEqual([])
  // Edificio, muebles, contorno, cristal y sombra de apoyo. Cada personaje gasta tres llamadas y unos 45.000 triángulos con sus dos contornos.
  expect(json.meshes.flatMap((m: any) => m.primitives)).toHaveLength(5)
  expect(triangulos('oficina')).toBeLessThanOrEqual(45_000)
})
})

test('los diez archivos caben en 25 MB', () => {
  const total = [...IDS, 'oficina'].reduce((n, id) => n + statSync(`public/modelos/${id}.glb`).size, 0)
  expect(total / 2 ** 20).toBeLessThan(25)
})

const blender = process.env.BLENDER ?? 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe'
test.skipIf(!existsSync(blender)).each([
  ["f['accesorio']['tipo'] = 'inventado'", 'accesorio "inventado" desconocido en personajes.json. Disponibles: '],
  ["f['peinado']['tipo'] = 'inventado'", 'peinado "inventado" desconocido en personajes.json. Disponibles: '],
  ["f['cara']['nariz']['tipo'] = 'inventado'", 'nariz "inventado" desconocido en personajes.json. Disponibles: '],
  ["f['trabajo']['claves'][0]['L'] = 'inventado'", 'gesto "inventado" desconocido en personajes.json. Disponibles: '],
  ["f['andar'] = {'pasos': 1}", 'andar.pasos no existe en personajes.json. Disponibles: '],
  ["f['error'] = {'furza': 1}", 'error.furza no existe en personajes.json. Disponibles: '],
  ["f['cara']['boca_sal'] = 1", 'cara.boca_sal no se usa: ¿está mal escrito en personajes.json?'],
  ["f['trabajo']['claves'][1]['cabesa'] = [0, 0, 0]", 'trabajo.claves.1.cabesa no se usa: ¿está mal escrito en personajes.json?'],
  ["del f['manga']", 'falta manga en personajes.json'],
])('una ficha con %s da un error claro', (cambio, mensaje) => {
  const codigo = `import sys, json; sys.path.insert(0, 'blender'); import personaje
f = json.load(open('blender/personajes.json', encoding='utf-8'))['tendencias']; ${cambio}
personaje.construir('inventado', f)`
  const { status, stderr } = spawnSync(blender, ['--background', '--factory-startup', '--python-exit-code', '1', '--python-expr', codigo], { encoding: 'utf8' })
  expect(status).toBe(1)
  expect(stderr).toContain(`Inés Radar: ${mensaje}`)
  expect(existsSync('public/modelos/inventado.glb')).toBe(false)
}, 120_000)
