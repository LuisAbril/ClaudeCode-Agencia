import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { Empleado, EstadoEmpleado, IdEmpleado } from '../compartido/tipos'
import { cortar, crear } from './dom'
import type { Oficina } from './equipo'
import type { Vista } from './estados'
import { ACERCAR, encuadrar } from './encuadre'
import { aplicarEstilo, crearLuces, sombraDeApoyo } from './estilo3d'
import { crearMovimiento } from './movimiento'
import { crearReparto, type Persona } from './reparto'
import { colocarRotulos, type Medida, type Silueta } from './rotulos'
import type { Plano } from './rutas'

const CORTO: Record<EstadoEmpleado, string> = { libre: 'Libre', trabajando: 'Trabajando', entregando: 'Entregando', esperando: 'Te espera', error: 'Con error' }
const PAUSA_MS = 60_000 // sin nadie trabajando ni nada nuevo, la imagen se queda quieta
const NOVEDAD_MS = 5000 // lo que se lee la tarea recién encargada o entregada
const ESTRECHA = 560 // píxeles: por debajo, los rótulos solo llevan nombre y estado
const LIMITE_MS = 30_000 // si la oficina no ha llegado para entonces, se abre sin ella
const GESTO_MS = 400 // sin girar la rueda tanto rato, el gesto ha terminado
const rad = THREE.MathUtils.degToRad

export interface Escena extends Oficina {
  /** Señala a alguien, o a nadie. */
  senalar(id?: IdEmpleado): void
  cerrar(): void
}

/** La oficina en 3D. Si no puede abrirse, falla; si deja de funcionar después, cierra y llama a `alCaer`. */
export async function abrirEscena(contenedor: HTMLElement, empleados: Empleado[], alElegir: (id: IdEmpleado, quieta: boolean) => void, alCaer: () => void): Promise<Escena> {
  const lienzo = crear('canvas')
  const render = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, stencil: true })
  const escena = new THREE.Scene()
  const fin = new AbortController()
  let cuadro = 0
  function cerrar() {
    if (fin.signal.aborted) return
    fin.abort()
    cancelAnimationFrame(cuadro)
    escena.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.LineSegments)) return
      o.geometry.dispose()
      for (const m of [o.material].flat()) m.dispose()
      if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose()
    })
    render.dispose()
    render.forceContextLoss()
    contenedor.replaceChildren()
  }
  lienzo.addEventListener('webglcontextlost', () => {
    cerrar()
    alCaer()
  }, { signal: fin.signal })
  const limite = setTimeout(cerrar, LIMITE_MS)
  try {
    return await montar()
  } catch (e) {
    cerrar()
    throw e
  } finally {
    clearTimeout(limite)
  }

  async function montar(): Promise<Escena> {
    render.setPixelRatio(Math.min(devicePixelRatio, 2))
    render.shadowMap.enabled = true
    escena.background = new THREE.Color('#f7e3c6')
    const { sol, ambiente } = crearLuces('oficina')
    const cargador = new GLTFLoader()
    const abrir = async (id: string) => {
      const r = await fetch(`/modelos/${id}.glb`, { signal: fin.signal })
      if (!r.ok) throw new Error(`No se puede leer el modelo ${id}: ${r.status}`)
      const { scene: modelo, animations } = await cargador.parseAsync(await r.arrayBuffer(), '')
      if (fin.signal.aborted) throw new Error('La oficina se ha cerrado')
      aplicarEstilo(modelo)
      return { modelo, animations }
    }
    const { modelo: sala } = await abrir('oficina')
    escena.add(sala, sol, ambiente)
    const plano = sala.userData as Plano
    const nodo = (n: string) => {
      const o = sala.getObjectByName(n)
      if (!o) throw new Error(`A la oficina le falta ${n}`)
      return o
    }
    const personas = {} as Record<IdEmpleado, Persona>
    // De uno en uno: entre medias, la página sigue atendiendo a Luis.
    for (const { id } of empleados) {
      const { modelo, animations } = await abrir(id)
      modelo.add(sombraDeApoyo())
      escena.add(modelo)
      personas[id] = {
        modelo, ...crearMovimiento(modelo, animations), velocidad: modelo.getObjectByName('esqueleto')!.userData.velocidad_andar,
        entrega: THREE.AnimationClip.findByName(animations, 'entregar')!.duration,
      }
    }
    const reparto = crearReparto(personas, nodo, plano)
    const papel = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.02, 0.18), new THREE.MeshBasicMaterial({ color: '#fffaf0' }))
    papel.add(new THREE.LineSegments(new THREE.EdgesGeometry(papel.geometry), new THREE.LineBasicMaterial({ color: '#2b1233' })))
    papel.visible = false
    escena.add(papel)

    // --- Rótulos ---

    const capa = crear('div', { className: 'rotulos' })
    capa.setAttribute('aria-hidden', 'true') // la lista de abajo dice lo mismo
    const hilos = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    capa.append(hilos)
    const rotulos = empleados.map(({ id, nombre }) => {
      const estado = crear('span', { className: 'estado' })
      const detalle = crear('span', { className: 'rotulo-detalle' })
      const caja = crear('div', { className: 'rotulo' }, crear('strong', {}, nombre.split(' ')[0]), estado, detalle)
      const hilo = document.createElementNS(hilos.namespaceURI, 'path')
      caja.dataset.id = id
      hilos.append(hilo)
      capa.append(caja)
      const { modelo } = personas[id]
      return { id, caja, hilo, estado, detalle, modelo, alto: new THREE.Box3().setFromObject(modelo).max.y, cuello: modelo.getObjectByName('cabeza')!.getWorldPosition(new THREE.Vector3()).y, medidas: [] as Medida[], hueco: 0, breve: false, explicacion: '', novedad: 0, escrito: '' }
    })

    // --- Cámara ---

    const camara = new THREE.PerspectiveCamera()
    const menos = matchMedia('(prefers-reduced-motion: reduce)')
    let marco = { centro: new THREE.Vector3(), lejos: 1, saliente: 0 }
    let [ancho, alto] = [0, 0]
    /** A dónde va la cámara y dónde está: grados desde el centro, veces que se acerca y punto al que mira. */
    const quiere = { giro: 0, zoom: 1, foco: new THREE.Vector3() }
    const esta = { giro: 0, zoom: 1, foco: new THREE.Vector3() }
    const acimut = () => rad(plano.vista.acimut + esta.giro)
    function colocarCamara() {
      // De lejos se mira al centro; al acercarse, a lo que interesa.
      const mira = marco.centro.clone().lerp(esta.foco, Math.min(1, (esta.zoom - 1) / 1.2))
      const hacia = new THREE.Vector3().setFromSphericalCoords(1, rad(90 - plano.vista.alza), acimut())
      const lejos = (marco.lejos * 1.02) / esta.zoom
      camara.position.copy(mira).addScaledVector(hacia, lejos)
      camara.lookAt(mira)
      camara.near = Math.max(0.3, lejos + mira.sub(marco.centro).dot(hacia) - marco.saliente)
      camara.updateProjectionMatrix()
      camara.updateMatrixWorld()
    }
    function mover(paso: number) {
      const t = menos.matches ? 1 : 1 - Math.exp(-paso * 9)
      esta.giro += (quiere.giro - esta.giro) * t
      esta.zoom += (quiere.zoom - esta.zoom) * t
      esta.foco.lerp(quiere.foco, t)
      colocarCamara()
    }
    const girarVista = (grados: number) => {
      quiere.giro = THREE.MathUtils.clamp(quiere.giro + grados, -plano.vista.giro, plano.vista.giro)
      despertar()
    }
    /** `parte`: cuánto se acerca la mirada a ese punto. */
    const acercar = (veces: number, a: THREE.Vector3, parte = 1) => {
      if (quiere.zoom === 1) esta.foco.copy(quiere.foco.copy(a))
      else quiere.foco.lerp(a, parte)
      quiere.zoom = THREE.MathUtils.clamp(quiere.zoom * veces, 1, ACERCAR)
      if (quiere.zoom < 1.02) quiere.zoom = 1
      despertar()
    }
    const sitioDe = (id: IdEmpleado) => nodo(`salida_${id}`).position.clone().setY(0.75)
    const verTodo = () => {
      Object.assign(quiere, { giro: 0, zoom: 1 })
      despertar()
    }

    // --- Ratón, dedos y botones ---

    const oir = <K extends keyof HTMLElementEventMap>(tipo: K, hacer: (e: HTMLElementEventMap[K]) => void) => contenedor.addEventListener(tipo, hacer, { signal: fin.signal, passive: false })
    const lugarDe = (e: MouseEvent) => {
      const c = lienzo.getBoundingClientRect()
      return new THREE.Vector2(e.clientX - c.left, e.clientY - c.top)
    }
    const enPantalla = (p: THREE.Vector3) => {
      const q = p.clone().project(camara)
      return new THREE.Vector3(((q.x + 1) / 2) * ancho, ((1 - q.y) / 2) * alto, q.z)
    }
    /** El punto del suelo que hay bajo el puntero. */
    const suelo = (p: THREE.Vector2) => {
      const rayo = new THREE.Raycaster()
      rayo.setFromCamera(new THREE.Vector2((p.x / ancho) * 2 - 1, 1 - (p.y / alto) * 2), camara)
      const { limites: l } = plano
      const punto = rayo.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.75), new THREE.Vector3()) ?? marco.centro.clone()
      return punto.set(THREE.MathUtils.clamp(punto.x, l.x0, l.x1), 0.75, THREE.MathUtils.clamp(punto.z, l.z0, l.z1))
    }
    const silueta = ({ modelo, alto: talla, cuello }: (typeof rotulos)[number]): Silueta => {
      const [pies, barbilla, coronilla] = [0, cuello, talla].map((y) => enPantalla(modelo.position.clone().setY(y)))
      return { x: pies.x, y: pies.y, arriba: coronilla.y, barbilla: barbilla.y, medio: (pies.y - coronilla.y) * 0.24 }
    }
    const quienHay = (p: THREE.Vector2) => rotulos.map((r) => ({ id: r.id, z: enPantalla(r.modelo.position).z, ...silueta(r) }))
      .filter((s) => Math.abs(p.x - s.x) < Math.max(s.medio, 14) && p.y > s.arriba - 4 && p.y < s.y + 6).sort((a, b) => a.z - b.z)[0]?.id

    const dedos = new Map<number, THREE.Vector2>()
    let recorrido = 0
    /** Tras tocar la oficina, la rueda la acerca; hasta entonces, mueve la página. */
    let activa = false
    let ultima = -Infinity
    /** El rótulo en el que ha empezado el toque: es de su dueño, aunque debajo haya otra persona. */
    let tocado: IdEmpleado | undefined
    oir('pointerdown', (e) => {
      if (e.button) return
      activa = true
      const en = e.target as HTMLElement
      if (en.closest('.mandos')) return
      tocado = en.closest<HTMLElement>('.rotulo')?.dataset.id as IdEmpleado | undefined
      if (!dedos.size) recorrido = 0
      dedos.set(e.pointerId, lugarDe(e))
      contenedor.setPointerCapture(e.pointerId)
    })
    oir('pointermove', (e) => {
      const p = lugarDe(e)
      const antes = dedos.get(e.pointerId)
      if (!antes) {
        lienzo.classList.toggle('sobre-alguien', !!quienHay(p))
        return
      }
      const otro = [...dedos].find(([id]) => id !== e.pointerId)?.[1]
      recorrido += p.distanceTo(antes)
      if (otro) acercar(p.distanceTo(otro) / Math.max(1, antes.distanceTo(otro)), suelo(p.clone().add(otro).divideScalar(2)), 0.1)
      else if (recorrido > 5) girarVista(((antes.x - p.x) / ancho) * 70)
      dedos.set(e.pointerId, p)
    })
    const soltar = (e: PointerEvent) => {
      const p = dedos.get(e.pointerId)
      dedos.delete(e.pointerId)
      if (e.type !== 'pointerup' || !p || dedos.size || recorrido > 5) return
      const id = tocado ?? quienHay(p)
      if (id) alElegir(id, e.pointerType === 'mouse')
    }
    oir('pointerup', soltar)
    oir('pointercancel', soltar)
    oir('pointerleave', () => { activa = false })
    oir('wheel', (e) => {
      const cerca = e.deltaY < 0
      const queda = cerca ? quiere.zoom < ACERCAR : quiere.zoom > 1
      // Al llegar al tope, lo que queda del gesto no salta a la página; el siguiente ya es suyo.
      const sigue = activa && e.timeStamp - ultima < GESTO_MS
      if (!e.ctrlKey && !(activa && queda) && !sigue) return // la página se desplaza como siempre
      ultima = e.timeStamp
      e.preventDefault()
      const pixeles = e.deltaY * (e.deltaMode ? 30 : 1)
      if (queda) acercar(Math.exp(-pixeles * (e.ctrlKey ? 0.008 : 0.0016)), suelo(lugarDe(e)), cerca ? 0.3 : 0)
    })

    let elegido: IdEmpleado | undefined
    const boton = (texto: string, etiqueta: string, onclick: () => void) => crear('button', { type: 'button', ariaLabel: etiqueta, title: etiqueta, onclick }, texto)
    const mandos = crear('div', { className: 'mandos', role: 'group', ariaLabel: 'Vista de la oficina' },
      boton('+', 'Acercar', () => acercar(1.5, sitioDe(elegido!), quiere.zoom === 1 ? 1 : 0)), boton('−', 'Alejar', () => acercar(1 / 1.5, quiere.foco)),
      boton('↶', 'Girar a la izquierda', () => girarVista(-12.5)), boton('↷', 'Girar a la derecha', () => girarVista(12.5)), boton('Ver todo', 'Ver toda la oficina', verTodo))

    // --- Pintar ---

    let vista: Vista | undefined
    let senalado: IdEmpleado | undefined
    function escribir() {
      const ahora = performance.now()
      for (const r of rotulos) {
        const { estado, tarea } = vista![r.id]
        const lleva = reparto.entregando(r.id) || (menos.matches && !!vista![r.id].destino && r.novedad > ahora)
        const visto = lleva ? 'entregando' : estado
        const explica = ancho >= ESTRECHA && reparto.quieto(r.id) && (visto === 'error' || visto === 'esperando' || (visto === 'trabajando' && r.novedad > ahora))
        const detalle = explica ? cortar(tarea, 64) : ''
        const escrito = [visto, detalle, r.id === elegido, r.id === senalado, ancho >= ESTRECHA].join('|')
        if (r.escrito === escrito) continue
        r.escrito = escrito
        r.caja.dataset.estado = r.estado.dataset.estado = visto
        r.estado.textContent = CORTO[visto]
        r.caja.classList.toggle('elegido', r.id === elegido)
        r.caja.classList.toggle('senalado', r.id === senalado)
        const medir = (texto: string) => {
          r.detalle.textContent = texto
          return { ancho: r.caja.offsetWidth, largo: r.caja.offsetHeight }
        }
        r.medidas = [...(detalle ? [medir(detalle)] : []), medir('')]
        r.explicacion = detalle
        r.breve = false
      }
    }
    function rotular() {
      escribir()
      const andan = reparto.enCamino()
      const gente = rotulos.map((r) => ({ r, s: silueta(r), hueco: r.hueco, medidas: r.breve && andan ? r.medidas.slice(-1) : r.medidas }))
        .filter(({ r, s }) => {
          const fuera = s.x < 0 || s.x > ancho || s.y < 0 || s.arriba > alto
          r.caja.classList.toggle('fuera', fuera)
          r.hilo.setAttribute('d', '')
          return !fuera
        })
      colocarRotulos(gente, ancho, alto).forEach(({ x, y, hueco, medida }, i) => {
        const { r, s } = gente[i]
        r.hueco = hueco
        // La explicación que no cabe no vuelve hasta que todos paran: si no, parpadearía al pasar gente.
        r.breve = medida !== r.medidas[0]
        const texto = r.breve ? '' : r.explicacion
        if (r.detalle.textContent !== texto) r.detalle.textContent = texto
        // Si no cabe junto a su dueño, un hilo dice de quién es.
        const cerca = [THREE.MathUtils.clamp(s.x, x + 8, x + medida.ancho - 8), THREE.MathUtils.clamp(s.y, y, y + medida.largo)]
        if (Math.hypot(cerca[0] - s.x, cerca[1] - s.y) > 14) r.hilo.setAttribute('d', `M${cerca} L${[s.x, s.y]}`)
        r.caja.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
      })
    }

    let anterior = 0
    let hasta = 0
    let aLaVista = true
    function cuadroSeguro(ahora: number) {
      try {
        dibujar(ahora)
      } catch (e) {
        console.error('La oficina en 3D ha fallado:', e)
        cerrar()
        alCaer()
      }
    }
    function dibujar(ahora: number) {
      cuadro = 0
      const paso = anterior ? (ahora - anterior) / 1000 : 0
      anterior = ahora
      // Si la pestaña ha estado oculta, no se repite lo que nadie vio.
      if (paso > 1) reparto.pintar(vista!, true, acimut())
      mover(Math.min(paso, 0.1))
      reparto.avanzar(Math.min(paso, 0.1), acimut())
      const encargo = reparto.encargando()
      const vuelo = encargo ? (encargo.lleva - 0.6) / 0.9 : -1
      papel.visible = vuelo >= 0 && vuelo <= 1
      if (papel.visible) {
        papel.position.lerpVectors(personas.jefe.modelo.position, personas[encargo!.a].modelo.position, vuelo)
        papel.position.y = 1.15 + Math.sin(vuelo * Math.PI) * 0.8
        papel.rotation.set(0.5, vuelo * 7, 0.2)
      }
      rotular()
      render.render(escena, camara)
      const trabajan = Object.values(vista!).some((v) => v.estado === 'trabajando')
      if (aLaVista && (trabajan || reparto.enCamino() || ahora < hasta)) cuadro = requestAnimationFrame(cuadroSeguro)
      else anterior = 0
    }
    function despertar() {
      hasta = performance.now() + PAUSA_MS
      if (!cuadro && vista && aLaVista && ancho && !fin.signal.aborted) cuadro = requestAnimationFrame(cuadroSeguro)
    }

    contenedor.replaceChildren(lienzo, capa, mandos)
    const medir = new ResizeObserver(() => {
      const c = contenedor.getBoundingClientRect()
      if (!c.width || !c.height || (c.width === ancho && c.height === alto)) return
      ;[ancho, alto] = [c.width, c.height]
      render.setSize(ancho, alto, false)
      camara.aspect = ancho / alto
      marco = encuadrar(camara, plano)
      for (const r of rotulos) r.escrito = ''
      despertar()
    })
    medir.observe(contenedor)
    const visible = new IntersectionObserver((avisos) => {
      aLaVista = avisos.at(-1)!.isIntersecting
      despertar()
    })
    visible.observe(contenedor)
    menos.addEventListener('change', () => {
      if (menos.matches && vista) reparto.pintar(vista, true, acimut())
      despertar()
    }, { signal: fin.signal })
    fin.signal.addEventListener('abort', () => {
      medir.disconnect()
      visible.disconnect()
    })
    await render.compileAsync(escena, camara)
    if (fin.signal.aborted) throw new Error('La oficina se ha cerrado')

    return {
      cerrar,
      senalar(id) {
        senalado = id
        if (id && quiere.zoom > 1) quiere.foco.copy(sitioDe(id))
        despertar()
      },
      pintar(nueva, quien, deGolpe = false) {
        if (quien !== elegido && elegido && quiere.zoom > 1) quiere.foco.copy(sitioDe(quien))
        elegido = quien
        const ahora = performance.now()
        for (const r of rotulos) {
          const [era, es] = [vista?.[r.id], nueva[r.id]]
          if (r.id !== 'jefe' && era && !deGolpe && es.tarea && es.tarea !== era.tarea) r.novedad = ahora + NOVEDAD_MS
        }
        // Si nadie mira, los paseos no se guardan para luego.
        reparto.pintar(nueva, deGolpe || menos.matches || !aLaVista || document.hidden, acimut())
        vista = nueva
        despertar()
      },
    }
  }
}
