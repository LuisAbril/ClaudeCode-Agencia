import * as THREE from 'three'

const TINTA = '#2b1233'
const GROSOR = { interior: 0.0032, silueta: 0.0085 } // metros
let personajes = 0

/** De dónde viene el sol y qué zona da sombra. En la oficina entra por el lado abierto y deja la pared izquierda en sombra. */
const SOLES = {
  personaje: { lugar: [-2.2, 3.2, 3], mapa: 2048, zona: { left: -1.5, right: 1.5, top: 2, bottom: -1.5, near: 0.5, far: 500 } },
  oficina: { lugar: [-1.2, 12, 14], mapa: 1536, zona: { left: -4.6, right: 4.6, top: 4.5, bottom: -3, near: 5, far: 32 } },
} as const

export function ponerSol(sol: THREE.DirectionalLight, donde: keyof typeof SOLES) {
  const { lugar, mapa, zona } = SOLES[donde]
  sol.position.fromArray(lugar)
  // El mapa ya creado no cambia de tamaño solo.
  sol.shadow.map?.dispose()
  sol.shadow.map = null
  sol.shadow.mapSize.set(mapa, mapa)
  Object.assign(sol.shadow.camera, zona).updateProjectionMatrix()
}

/** Las dos luces del estilo: la ambiente, malva, da el tono de sombra; el sol lo completa hasta el color de la ficha. */
export function crearLuces(donde: keyof typeof SOLES) {
  const sol = new THREE.DirectionalLight()
  sol.color.setRGB(1.35, 1.6, 1.3)
  sol.castShadow = true
  ponerSol(sol, donde)
  const ambiente = new THREE.AmbientLight()
  ambiente.color.setRGB(1.8, 1.54, 1.84)
  return { sol, ambiente }
}

/**
 * Comedia de tinta: color plano en dos tonos y contorno. Vale para un personaje o para la oficina.
 * El render debe crearse con `stencil: true`, y la escena llevar las luces de `crearLuces`.
 */
export function aplicarEstilo(modelo: THREE.Object3D) {
  const fijas: THREE.Mesh[] = []
  modelo.traverse((o) => {
    if (o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh)) fijas.push(o)
  })
  fijas.forEach(pintarFija)
  // shortcut: el stencil distingue 255 personajes, cambiar de método si algún día hay más.
  const ref = (personajes++ % 255) + 1
  const interior = tinta(GROSOR.interior)
  const silueta = tinta(GROSOR.silueta)
  // La línea gruesa solo pinta fuera del propio personaje: por dentro queda la fina.
  Object.assign(silueta, { stencilWrite: true, stencilRef: ref, stencilFunc: THREE.NotEqualStencilFunc })

  const mallas: THREE.SkinnedMesh[] = []
  modelo.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) mallas.push(o)
  })
  for (const malla of mallas) {
    const { transparent, opacity } = malla.material as THREE.MeshStandardMaterial
    malla.material = new THREE.MeshToonMaterial({
      vertexColors: true, transparent, opacity,
      stencilWrite: true, stencilRef: ref, stencilZPass: THREE.ReplaceStencilOp,
    })
    malla.material.onBeforeCompile = dosTonos
    if (transparent) continue
    malla.castShadow = true
    for (const material of [interior, silueta]) {
      const linea = new THREE.SkinnedMesh(malla.geometry, material)
      linea.name = material === silueta ? 'silueta' : 'interior'
      linea.renderOrder = 1
      linea.bind(malla.skeleton, malla.bindMatrix)
      malla.add(linea)
    }
  }
}

/** Muebles y paredes. Su contorno viene hecho de Blender, y no tocan el stencil, que es de los personajes. */
function pintarFija(malla: THREE.Mesh) {
  const { name, transparent, opacity } = malla.material as THREE.MeshStandardMaterial
  if (name === 'contorno') malla.material = new THREE.MeshBasicMaterial({ name, color: TINTA })
  else if (name === 'apoyo') malla.material = manchaDeApoyo(opacity)
  // El cristal es luz del cielo: no se sombrea.
  else if (transparent) malla.material = new THREE.MeshBasicMaterial({ name, vertexColors: true, transparent, opacity, depthWrite: false })
  else {
    malla.material = new THREE.MeshToonMaterial({ name, vertexColors: true })
    malla.material.onBeforeCompile = (shader) => {
      dosTonos(shader)
      sombraNitida(shader)
    }
    malla.receiveShadow = true
    malla.castShadow = malla.name === 'muebles'
  }
  // De delante a atrás, tras los personajes: la GPU se ahorra pintar lo que ya está tapado.
  malla.renderOrder = { muebles: 0.4, edificio: 0.5 }[malla.name] ?? 0.6
}

/** Igual para muebles y pies. Escribe profundidad con comparación estricta: donde dos manchas se cruzan no se oscurece dos veces. */
const manchaDeApoyo = (opacity: number) => new THREE.MeshBasicMaterial({ name: 'apoyo', color: TINTA, transparent: true, opacity, depthFunc: THREE.LessDepth })

/** La mancha que lleva un personaje bajo los pies dentro de la oficina, a la misma altura que la de los muebles: se añade a su modelo. */
export function sombraDeApoyo() {
  const mancha = new THREE.Mesh(new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2).scale(0.19, 1, 0.15), manchaDeApoyo(0.24))
  mancha.position.set(0, 0.009, 0.04)
  mancha.renderOrder = 0.6
  return mancha
}

/** Corte nítido entre luz y sombra, suavizado solo en el píxel del borde. */
function dosTonos(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.fragmentShader = cambiar(shader.fragmentShader, '#include <gradientmap_pars_fragment>', `
    vec3 getGradientIrradiance(vec3 normal, vec3 lightDirection) {
      float luz = dot(normal, lightDirection);
      float borde = fwidth(luz);
      return vec3(smoothstep(-borde, borde, luz));
    }`)
}

/** Una lectura del mapa de sombras en vez de las cinco de Three.js: borde más limpio y menos gasto en lo que llena la pantalla. */
function sombraNitida(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.fragmentShader = cambiar(shader.fragmentShader, '#include <shadowmap_pars_fragment>', `
    #include <shadowmap_pars_fragment>
    #if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF )
      float unaLectura(sampler2DShadow mapa, vec2 talla, float fuerza, float sesgo, float radio, vec4 lugar) {
        vec3 p = lugar.xyz / lugar.w;
        bool dentro = p.x >= 0.0 && p.x <= 1.0 && p.y >= 0.0 && p.y <= 1.0 && p.z <= 1.0;
        return dentro ? mix(1.0, texture(mapa, vec3(p.xy, p.z + sesgo)), fuerza) : 1.0;
      }
      #define getShadow unaLectura
    #endif`)
}

/** `replace` no avisa si no encuentra el trozo: tras actualizar Three.js el estilo desaparecería en silencio. */
function cambiar(shader: string, trozo: string, nuevo: string) {
  if (!shader.includes(trozo)) throw new Error(`El shader de Three.js ya no contiene ${trozo}: revisa estilo3d.ts`)
  return shader.replace(trozo, nuevo)
}

/** Casco invertido: la malla vuelta del revés e inflada. `_linea` (0 a 1) viene de Blender y afina cada pieza. */
function tinta(grosor: number) {
  const material = new THREE.MeshBasicMaterial({ color: TINTA, side: THREE.BackSide })
  material.defines = { GROSOR: grosor }
  material.onBeforeCompile = (shader) => {
    const conAtributo = cambiar(shader.vertexShader, '#include <common>', '#include <common>\nattribute float _linea;')
    shader.vertexShader = cambiar(conAtributo, '#include <skinning_vertex>', '#include <skinning_vertex>\ntransformed += normalize(objectNormal) * GROSOR * _linea;')
  }
  return material
}
