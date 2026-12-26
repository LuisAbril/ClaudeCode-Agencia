import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import fichas from '../../blender/personajes.json'
import { ACERCAR, encuadrar } from './encuadre'
import { aplicarEstilo, crearLuces, ponerSol, sombraDeApoyo } from './estilo3d'
import { type Clip, crearMovimiento } from './movimiento'
import type { Plano } from './rutas'

const CLIPS: Record<Clip, string> = {
  reposo: 'Reposo',
  trabajar: 'Trabajar',
  andar: 'Andar',
  entregar: 'Entregar',
  esperar: 'Esperar',
  error: 'Error',
}
type Id = keyof typeof fichas
const IDS = Object.keys(fichas) as Id[]

const lienzo = document.querySelector('canvas')!
const estado = document.querySelector('#estado')!
const barra = document.querySelector('nav')!
const titulo = document.querySelector('h1')!
const rotulo = document.querySelector('label span')!
const selector = document.querySelector('select')!

function crearRender() {
  try {
    return new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, stencil: true })
  } catch (e) {
    estado.textContent = 'Este navegador no puede mostrar 3D: WebGL no está disponible. Activa la aceleración por hardware o prueba con otro navegador.'
    throw e
  }
}
const render = crearRender()
render.setPixelRatio(Math.min(devicePixelRatio, 2))
render.shadowMap.enabled = true

const escena = new THREE.Scene()
escena.background = new THREE.Color('#f7e3c6')

const { sol, ambiente } = crearLuces('personaje')
escena.add(sol, ambiente)

const suelo = new THREE.Mesh(
  new THREE.CircleGeometry(20, 48).rotateX(-Math.PI / 2),
  new THREE.ShadowMaterial({ color: '#7a3f63', opacity: 0.3 }),
)
suelo.receiveShadow = true
const baldosas = new THREE.GridHelper(4, 8, '#e8cda8', '#e8cda8')
baldosas.position.y = -0.002
escena.add(baldosas, suelo)

const camara = new THREE.PerspectiveCamera()
const orbita = new OrbitControls(camara, lienzo)
orbita.enablePan = false

function encajar() {
  render.setSize(innerWidth, innerHeight)
  camara.aspect = innerWidth / innerHeight
  camara.updateProjectionMatrix()
}
addEventListener('resize', encajar)

/** Cámara, luz y suelo para ver a un personaje de cerca. */
function plantarPersonaje() {
  suelo.visible = baldosas.visible = true
  ponerSol(sol, 'personaje')
  Object.assign(camara, { fov: 30, near: 0.1, far: 40 })
  camara.position.set(0.9, 1.25, 4.1)
  orbita.target.set(0, 0.8, 0)
  Object.assign(orbita, { minDistance: 1.2, maxDistance: 6, minPolarAngle: 0, maxPolarAngle: Math.PI / 2 - 0.03, minAzimuthAngle: -Infinity, maxAzimuthAngle: Infinity })
  encajar()
}

const rad = THREE.MathUtils.degToRad

function plantarOficina({ limites, vista }: Pick<Plano, 'limites' | 'vista'>) {
  suelo.visible = baldosas.visible = false
  ponerSol(sol, 'oficina')
  encajar()
  const { centro, lejos } = encuadrar(camara, { limites, vista })
  camara.position.setFromSphericalCoords(lejos * 1.02, rad(90 - vista.alza), rad(vista.acimut)).add(centro)
  orbita.target.copy(centro)
  Object.assign(orbita, {
    minDistance: lejos / ACERCAR, maxDistance: lejos * 1.02, minPolarAngle: rad(90 - vista.alza), maxPolarAngle: rad(90 - vista.alza),
    minAzimuthAngle: rad(vista.acimut - vista.giro), maxAzimuthAngle: rad(vista.acimut + vista.giro),
  })
}

lienzo.addEventListener('keydown', (e) => {
  const vista = new THREE.Spherical().setFromVector3(camara.position.clone().sub(orbita.target))
  if (e.key === 'ArrowLeft') vista.theta -= 0.15
  else if (e.key === 'ArrowRight') vista.theta += 0.15
  else if (e.key === 'ArrowUp') vista.phi -= 0.1
  else if (e.key === 'ArrowDown') vista.phi += 0.1
  else if (e.key === '+') vista.radius *= 0.9
  else if (e.key === '-') vista.radius *= 1.1
  else return
  e.preventDefault()
  camara.position.setFromSpherical(vista.makeSafe()).add(orbita.target)
})

async function cargar(id: Id) {
  const { scene: modelo, animations } = await new GLTFLoader().loadAsync(`/modelos/${id}.glb`)
  aplicarEstilo(modelo)
  const velocidad: number = modelo.getObjectByName('esqueleto')!.userData.velocidad_andar
  return { modelo, velocidad, animations, ...crearMovimiento(modelo, animations) }
}

type Personaje = Awaited<ReturnType<typeof cargar>>
/** Uno en la vista de personaje; los nueve, en el orden de IDS, en la de oficina. */
let presentes: Personaje[] = []
let taller: THREE.Object3D | undefined
let clipActual: Clip = 'reposo'

function reproducir(clip: Clip) {
  clipActual = clip
  for (const b of barra.children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.clip === clip))
  if (!presentes.length) return
  presentes.forEach((p, i) => {
    p.cambiar(clip)
    // En el puesto solo se trabaja: para lo demás se sale a suelo libre.
    const sitio = taller?.getObjectByName(`${clip === 'trabajar' ? 'puesto' : 'salida'}_${IDS[i]}`)
    if (!sitio) return
    p.modelo.position.copy(sitio.position)
    p.modelo.quaternion.copy(sitio.quaternion)
  })
  estado.textContent = `Animación: ${CLIPS[clip]}`
}

function vaciar() {
  for (const o of [taller, ...presentes.map((p) => p.modelo)]) {
    o?.removeFromParent()
    o?.traverse((m) => {
      if (m instanceof THREE.Mesh) m.geometry.dispose()
    })
  }
  taller = undefined
  presentes = []
}

async function mostrar(id: Id | 'oficina') {
  selector.value = id
  titulo.textContent = id === 'oficina' ? 'Oficina' : fichas[id].nombre
  rotulo.textContent = id === 'oficina' ? 'Vista' : 'Personaje'
  lienzo.setAttribute('aria-label', `${id === 'oficina' ? 'Oficina en 3D con los nueve empleados' : `${fichas[id].nombre} en 3D`}. Flechas para girar, más y menos para acercar o alejar.`)
  estado.textContent = 'Cargando…'
  vaciar()
  try {
    const nuevos = await Promise.all((id === 'oficina' ? IDS : [id]).map(cargar))
    const sala = id === 'oficina' ? (await new GLTFLoader().loadAsync('/modelos/oficina.glb')).scene : undefined
    // Si mientras cargaba se ha elegido otro, este ya no toca.
    if (selector.value !== id) return
    presentes = nuevos
    taller = sala
    if (sala) {
      aplicarEstilo(sala)
      escena.add(sala)
      for (const n of nuevos) n.modelo.add(sombraDeApoyo())
      plantarOficina(sala.userData as Plano)
    } else plantarPersonaje()
    escena.add(...nuevos.map((n) => n.modelo))
    reproducir(clipActual)
  } catch (e) {
    console.error(e)
    if (selector.value !== id) return
    const falta = (e as { response?: Response }).response?.status === 404
    estado.textContent = falta
      ? `Falta el modelo. Ejecuta: npm run modelo -- ${id}`
      : 'No se pudo mostrar el modelo. Recarga la página; el detalle del error está en la consola.'
  }
}

for (const clip of Object.keys(CLIPS) as Clip[]) {
  const boton = document.createElement('button')
  boton.type = 'button'
  boton.dataset.clip = clip
  boton.textContent = CLIPS[clip]
  boton.addEventListener('click', () => reproducir(clip))
  barra.append(boton)
}
for (const [id, { nombre }] of Object.entries(fichas)) selector.add(new Option(nombre, id))
selector.add(new Option('Oficina', 'oficina'))
selector.addEventListener('change', () => {
  history.replaceState(null, '', `?id=${selector.value}`)
  mostrar(selector.value as Id | 'oficina')
})

const reloj = new THREE.Timer()
reloj.connect(document)
render.setAnimationLoop(() => {
  reloj.update()
  const paso = reloj.getDelta()
  for (const p of presentes) p.avanzar(paso)
  // El suelo retrocede a la velocidad de la zancada: así se ve si los pies resbalan.
  if (presentes.length && clipActual === 'andar') baldosas.position.z = (baldosas.position.z - presentes[0].velocidad * paso) % 0.5
  orbita.update()
  render.render(escena, camara)
})

const pedido = new URLSearchParams(location.search).get('id') ?? ''
plantarPersonaje()
await mostrar(pedido === 'oficina' || pedido in fichas ? (pedido as Id | 'oficina') : 'tendencias')

// Para blender/capturar.mjs: congela un instante y encuadra. Solo existe en desarrollo.
if (import.meta.env.DEV) {
  const congelar = ({ mezclador, cambiar, animations }: Personaje, clip: Clip, momento: number) => {
    cambiar(clip, 0)
    mezclador.setTime(momento * THREE.AnimationClip.findByName(animations, clip)!.duration)
  }
  const encuadrar = (mira: THREE.Vector3, lejos: number, grados: number, alza: number) => {
    camara.position.setFromSphericalCoords(lejos, Math.PI / 2 - alza, THREE.MathUtils.degToRad(grados)).add(mira)
    camara.lookAt(mira)
    render.render(escena, camara)
  }
  Object.assign(window, {
    /** Con `antes`, el instante es el de un cambio: segundos desde que se dejó ese clip a la mitad. */
    posar(clip: Clip, momento: number, grados: number, cara: boolean, antes?: Clip) {
      render.setAnimationLoop(null)
      const [personaje] = presentes
      if (antes) {
        congelar(personaje, antes, 0.5)
        personaje.cambiar(clip)
        personaje.avanzar(momento)
      } else congelar(personaje, clip, momento)
      const cuello = personaje.modelo.getObjectByName('cabeza')!.getWorldPosition(new THREE.Vector3()).y
      const talla = Math.max(1, new THREE.Box3().setFromObject(personaje.modelo).max.y / 1.75)
      encuadrar(new THREE.Vector3(0, cara ? cuello + 0.3 : 0.83 * talla, 0), cara ? 1.5 : 3.6 * talla, grados, 0.08)
    },
    /** Todo el equipo en fila, a su altura real. */
    async juntar(equipo: [Id, Clip, number][], grados: number, silueta: boolean) {
      render.setAnimationLoop(null)
      vaciar()
      const hueco = 1.15
      baldosas.removeFromParent()
      Object.assign(sol.shadow.camera, { left: -6, right: 6 }).updateProjectionMatrix()
      for (const [i, [id, clip, momento]] of equipo.entries()) {
        const uno = await cargar(id)
        uno.modelo.position.x = (i - (equipo.length - 1) / 2) * hueco
        uno.modelo.rotation.y = -THREE.MathUtils.degToRad(grados)
        escena.add(uno.modelo)
        congelar(uno, clip, momento)
        if (silueta) uno.modelo.traverse((o) => {
          if (o instanceof THREE.SkinnedMesh) o.material = new THREE.MeshBasicMaterial({ color: '#000' })
        })
      }
      if (silueta) {
        escena.background = new THREE.Color('#fff')
        suelo.removeFromParent()
      }
      camara.fov = 10
      encajar()
      encuadrar(new THREE.Vector3(0, 0.98, 0), 14, 0, 0.1)
    },
    /** La oficina con cada uno en el instante dado de `trabajar`; `cerca` encuadra solo un puesto. */
    async retratarOficina(momentos: Record<Id, number>, giro: number, cerca?: Id, visita?: Id) {
      render.setAnimationLoop(null)
      const { vista, ...resto } = taller!.userData as Plano
      plantarOficina({ vista, ...resto })
      IDS.forEach((id, i) => {
        const puesto = taller!.getObjectByName(`puesto_${id}`)!
        presentes[i].modelo.position.copy(puesto.position)
        presentes[i].modelo.quaternion.copy(puesto.quaternion)
        congelar(presentes[i], 'trabajar', momentos[id])
      })
      // La visita llega y entrega; se queda en escena, así que va en la última foto.
      if (visita && cerca) {
        const quien = await cargar(visita)
        const sitio = taller!.getObjectByName(`entrega_${cerca}`)!
        quien.modelo.position.copy(sitio.position)
        quien.modelo.quaternion.copy(sitio.quaternion)
        presentes[IDS.indexOf(visita)].modelo.visible = false
        escena.add(quien.modelo)
        congelar(quien, 'entregar', 0.45)
      }
      const mira = cerca ? taller!.getObjectByName(`puesto_${cerca}`)!.position.clone().add(new THREE.Vector3(-0.2, 0.75, -0.2)) : orbita.target
      encuadrar(mira, cerca ? 16 : camara.position.distanceTo(mira), vista.acimut + giro, rad(vista.alza))
    },
    /**
     * Milisegundos desde que empieza un cuadro hasta que se puede leer un píxel suyo: suma CPU, GPU y la espera de la lectura.
     * Sirve para comparar con y sin oficina, no como tiempo de GPU: ese se mide con EXT_disjoint_timer_query_webgl2.
     */
    medir(cuadros: number) {
      render.setAnimationLoop(null)
      const gl = render.getContext()
      const tiempos: { con: number[]; sin: number[] } = { con: [], sin: [] }
      // Un cuadro con oficina y otro sin ella, para que los cambios de velocidad de la GPU afecten igual a los dos.
      for (let i = -20; i < cuadros; i++) for (const caso of ['con', 'sin'] as const) {
        taller!.visible = caso === 'con'
        const inicio = performance.now()
        for (const p of presentes) p.avanzar(1 / 60)
        render.render(escena, camara)
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
        if (i >= 0) tiempos[caso].push(performance.now() - inicio)
      }
      const resumir = (t: number[]) => ({ mediana: t.sort((a, b) => a - b)[cuadros >> 1], p95: t[Math.floor(cuadros * 0.95)] })
      return { con: resumir(tiempos.con), sin: resumir(tiempos.sin) }
    },
  })
}
