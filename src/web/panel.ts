import type { Detalle, Empleado, Encargo, EstadoEmpleado, Estados, Evento, FichaMarca, Foto, IdEmpleado, Marca, Material, Novedad, Resumen, Situacion } from '../compartido/tipos'
import { ErrorApi, pedir, urlDe, urlEntrega } from './api'
import { pintarEntregas } from './archivos'
import { $, cortar, crear, pintarTexto, sincronizar, tamano } from './dom'
import { crearEquipo, ESTADOS, type Oficina } from './equipo'
import { ajustar, reducir, type Vista, vistaDe } from './estados'
import type { Escena } from './oficina'
import { retrato } from './retratos'

const MAX_MATERIAL = 200 * 1024 * 1024
const NARRAR_MS = 5000
const ESTADOS_ENCARGO: Record<Encargo['estado'], [string, EstadoEmpleado]> = {
  en_curso: ['En marcha', 'trabajando'], esperando_luis: ['Te espera a ti', 'esperando'], aprobado: ['Aprobado', 'entregando'], parado: ['Parado', 'libre'], error: ['Con error', 'error'],
}

// --- Lo que se sabe ahora ---

let conectado = false
let empleados: Empleado[] = []
let oficina: Oficina
let escena: Escena | undefined
let estados = {} as Estados
/** Cómo está cada uno, según los eventos del encargo actual. */
let equipo = {} as Vista
/** Lo siguiente que pinte la escena es una foto, no algo que acabe de pasar. */
let deGolpe = true
let marca: Marca | null = null
let idActual: string | undefined
/** El encargo en marcha o el último. */
let actual: Detalle | null = null
/** Uno anterior, si Luis lo ha abierto. */
let antiguo: Detalle | null = null
let elegido: IdEmpleado = 'jefe'
/** El encargo que se ha visto o mandado empezar: al acabar hay que avisar. */
let corriendo: string | undefined
/** Botones con una petición a medias. */
const ocupados = new Set<HTMLElement>()

const vista = () => antiguo ?? actual
const enMarcha = () => estados.jefe === 'trabajando'
const preguntaDe = (d: Detalle | null) => (d?.encargo.estado === 'esperando_luis' && d.encargo.pregunta ? d : null)
const conPregunta = () => preguntaDe(antiguo) ?? preguntaDe(actual)
/** A qué contesta Luis en ese encargo: su pregunta o su resumen pendientes. */
const claveDe = (d: Detalle | null) => (d?.encargo.estado === 'esperando_luis' ? `${d.encargo.id}\n${d.encargo.pregunta ?? d.encargo.resumen}` : '')
const nombreDe = (id: IdEmpleado = 'jefe') => empleados.find((e) => e.id === id)!.nombre.split(' ')[0]
const mensajeDe = (e: unknown) => (e as Error).message

/** Parar ha quedado anotado y desde entonces el jefe no ha vuelto a empezar. Así se ve también al recargar o en otra ventana. */
const parando = () => {
  if (!enMarcha() || !actual) return false
  const { actividad } = actual
  return actividad.findLastIndex((e) => e.tipo === 'mensaje' && !e.empleado && e.texto === 'Parando')
    > actividad.findLastIndex((e) => e.empleado === 'jefe' && e.estado === 'trabajando')
}

// --- Acciones ---

/** Una petición de un botón: no se repite mientras dura, y su error sale a su lado. */
async function accion(boton: HTMLButtonElement, error: string, hacer: () => Promise<unknown>) {
  if (ocupados.has(boton) || boton.disabled) return
  const foco = document.activeElement as HTMLElement | null
  $(error).textContent = ''
  ocupados.add(boton)
  pintarBotones()
  try {
    await hacer()
  } catch (e) {
    if (e instanceof ErrorApi && e.estado === 409) await refrescar().catch(() => {}) // esta ventana iba por detrás
    $(error).textContent = mensajeDe(e)
    if (!$(error).checkVisibility()) avisarConflicto(`${mensajeDe(e)}.`)
  } finally {
    ocupados.delete(boton)
    pintarBotones()
    // Desactivar u ocultar un botón le quita el foco.
    if (sinFoco()) foco?.focus()
    if (sinFoco()) $('resultado-titulo').focus({ preventScroll: true })
  }
}
const sinFoco = () => !document.activeElement || document.activeElement === document.body

/** Hace un cambio en la página y, si oculta o desactiva lo que tenía el foco, lo lleva al resultado. */
function cuidandoFoco(cambiar: () => void) {
  const antes = document.activeElement as HTMLButtonElement | null
  cambiar()
  if (!antes || antes === document.body || ocupados.has(antes) || (antes.isConnected && antes.checkVisibility() && !antes.disabled)) return
  $($('resultado').hidden ? 'peticion' : 'resultado-titulo').focus({ preventScroll: true })
}

// --- Respuestas a Tomás ---

/** Lo escrito y sin enviar, según a qué contestaba. */
const borradores = new Map<string, string>()

function avisarConflicto(texto: string, borrador = '') {
  $('conflicto-texto').textContent = texto
  $('conflicto-borrador').textContent = borrador
  $('conflicto').hidden = false
  $('conflicto').scrollIntoView({ block: 'nearest' })
}
const avisarSinEnviar = (borrador: string) => avisarConflicto('Eso ya se contestó desde otra ventana. Lo que habías escrito aquí no se ha enviado:', borrador)
$('cerrar-conflicto').addEventListener('click', () => {
  $('conflicto').hidden = true
  $($('pregunta').hidden ? 'peticion' : 'respuesta').focus()
})

/** Ata un campo a lo que contesta: al cambiar de pregunta, el borrador no se queda para la siguiente. Devuelve si ha cambiado. */
function atar(campo: string, boton: string, clave: string): boolean {
  const c = $<HTMLTextAreaElement>(campo)
  const antes = c.dataset.clave ?? ''
  if (antes === clave) return false
  if (antes && c.value.trim()) {
    const suyo = [actual, antiguo].find((d) => d?.encargo.id === antes.split('\n')[0]) ?? null
    // Si solo se está mirando otro encargo, espera guardado. Si se está enviando, decide contestar().
    if (!suyo || claveDe(suyo) === antes || ocupados.has($(boton))) borradores.set(antes, c.value)
    else avisarSinEnviar(c.value)
  }
  c.dataset.clave = clave
  c.value = borradores.get(clave) ?? ''
  return true
}

const contestar = (formulario: string, campo: string, boton: string, error: string, falta: string) => enviar(formulario, boton, error, async () => {
  const texto = conTexto(campo, falta)
  const c = $<HTMLTextAreaElement>(campo)
  const clave = c.dataset.clave!
  const id = clave.split('\n')[0]
  try {
    await pedir('POST', urlDe('encargos', id, 'responder'), { texto })
  } catch (e) {
    await refrescar().catch(() => {})
    if (c.dataset.clave === clave) throw e
    borradores.delete(clave)
    return avisarSinEnviar(texto)
  }
  borradores.delete(clave)
  if (c.dataset.clave === clave) c.value = ''
  corriendo = id
  abrirCambios(false)
  await refrescar()
})

const enviar = (formulario: string, boton: string, error: string, hacer: () => Promise<unknown>) =>
  $(formulario).addEventListener('submit', (e) => {
    e.preventDefault()
    void accion($<HTMLButtonElement>(boton), error, hacer)
  })
const pulsar = (boton: string, error: string, hacer: () => Promise<unknown>) =>
  $(boton).addEventListener('click', () => void accion($<HTMLButtonElement>(boton), error, hacer))

function conTexto(campo: string, falta: string) {
  const c = $<HTMLTextAreaElement>(campo)
  if (!c.value.trim()) {
    c.focus()
    throw new Error(falta)
  }
  return c.value
}

enviar('form-encargo', 'enviar', 'error-encargo', async () => {
  const peticion = conTexto('peticion', 'Escribe qué quieres encargar')
  const { id } = await pedir<{ id: string }>('POST', urlDe('encargos'), { peticion })
  $<HTMLTextAreaElement>('peticion').value = ''
  $('peticion').focus() // el botón se queda desactivado
  antiguo = null
  idActual = corriendo = id
  await refrescar()
})
contestar('form-pregunta', 'respuesta', 'responder', 'error-pregunta', 'Escribe tu respuesta')
contestar('form-cambios', 'cambios', 'enviar-cambios', 'error-cambios', 'Escribe qué quieres cambiar')
pulsar('aprobar', 'error-aprobar', async () => {
  await pedir('POST', urlDe('encargos', vista()!.encargo.id, 'aprobar'))
  await refrescar()
  $('resultado-titulo').focus()
})
pulsar('reintentar', 'error-reintentar', async () => {
  const { id } = vista()!.encargo
  await pedir('POST', urlDe('encargos', id, 'reintentar'))
  corriendo = id
  await refrescar()
})
pulsar('parar', 'error-parar', async () => {
  await pedir('POST', urlDe('parar')) // contesta cuando ya se ha parado del todo
  await refrescar()
})

function abrirCambios(abierto: boolean) {
  $('form-cambios').hidden = !abierto
  $('pedir-cambios').setAttribute('aria-expanded', String(abierto))
}
$('pedir-cambios').addEventListener('click', () => {
  const abrir = !!$('form-cambios').hidden
  abrirCambios(abrir)
  if (abrir) $('cambios').focus()
})
$('volver').addEventListener('click', () => {
  antiguo = null
  pintar()
  $('resultado-titulo').focus()
})

async function abrirEncargo(id: string) {
  $('error-abrir').textContent = ''
  try {
    const d = id === idActual ? null : await pedir<Detalle>('GET', urlDe('encargos', id))
    antiguo = d
    abrirCambios(false)
    pintar()
    $('resultado-titulo').focus()
  } catch (e) {
    $('error-abrir').textContent = mensajeDe(e)
  }
}

// --- Ficha de marca ---

const CAMPOS = ['nombre', 'tema', 'publico', 'tono', 'limites'] as const
const campo = (n: string) => $<HTMLInputElement>(`m-${n}`)
const dialogo = $<HTMLDialogElement>('marca')

/** Sin ninguna ficha guardada no se puede cerrar, tampoco con Escape. */
function permitirCerrar() {
  $('cerrar-marca').hidden = !marca
  dialogo.setAttribute('closedby', marca ? 'closerequest' : 'none')
}

/** La versión de la ficha que se está editando. */
let versionMarca = ''

/** Siempre con lo último guardado: otra ventana puede haberla cambiado. */
async function abrirMarca() {
  $('error-abrir-marca').textContent = ''
  try {
    const ficha = await pedir<FichaMarca>('GET', urlDe('marca'))
    if (dialogo.open) return
    marca = ficha.marca
    versionMarca = ficha.version
  } catch (e) {
    $('error-abrir-marca').textContent = mensajeDe(e)
    return
  }
  pintar()
  for (const c of CAMPOS) campo(c).value = marca?.[c] ?? ''
  campo('redes').value = marca?.redes.join(', ') ?? ''
  $('error-marca').textContent = ''
  permitirCerrar()
  dialogo.showModal()
  campo('nombre').focus()
}
$('abrir-marca').addEventListener('click', () => void abrirMarca())
$('cerrar-marca').addEventListener('click', () => dialogo.close())
dialogo.addEventListener('close', () => { if (!marca) void abrirMarca() }) // sin ficha no se puede encargar nada

enviar('form-marca', 'guardar-marca', 'error-marca', async () => {
  for (const [c, falta] of [['m-nombre', 'Escribe el nombre de la marca'], ['m-tema', 'Escribe de qué trata la marca']]) {
    $(c).after($('error-marca')) // el error, junto a su campo
    conTexto(c, falta)
  }
  $('guardar-marca').parentElement!.before($('error-marca'))
  const nueva = {
    ...Object.fromEntries(CAMPOS.map((c) => [c, campo(c).value.trim()])),
    redes: campo('redes').value.split(',').map((r) => r.trim()).filter(Boolean),
  } as Marca
  await pedir('PUT', urlDe('marca'), { marca: nueva, version: versionMarca }).catch(async (e) => {
    if (e instanceof ErrorApi && e.estado === 409) {
      marca = (await pedir<FichaMarca>('GET', urlDe('marca'))).marca
      permitirCerrar()
    }
    throw e
  })
  const primera = !marca
  marca = nueva
  dialogo.close()
  pintar()
  if (primera) $('peticion').focus()
})

// --- Material ---

const entrada = $<HTMLInputElement>('archivos')
let subiendo = false

async function cargarMaterial() {
  const lista = await pedir<Material[]>('GET', urlDe('material'))
  $('material').replaceChildren(...lista.map(({ nombre, bytes }) => crear('li', {},
    crear('span', { className: 'entrega-nombre' }, nombre), crear('span', { className: 'nota' }, tamano(bytes)),
    crear('button', { type: 'button', className: 'discreto', ariaLabel: `Borrar ${nombre}`, onclick: (e) => borrar(e.currentTarget as HTMLButtonElement, nombre) }, 'Borrar'))))
}

const borrar = (boton: HTMLButtonElement, nombre: string) => {
  if (!confirm(`¿Borrar "${nombre}" de tu material? No se puede deshacer.`)) return
  void accion(boton, 'error-material', async () => {
    await pedir('DELETE', urlDe('material', nombre))
    $('subiendo').textContent = `Borrado: ${nombre}`
    await cargarMaterial()
    entrada.focus()
  })
}

entrada.addEventListener('change', async () => {
  const archivos = [...entrada.files!]
  entrada.value = '' // para poder elegir otra vez el mismo
  if (!archivos.length) return
  const fallos: string[] = []
  $('error-material').textContent = ''
  subiendo = true
  pintarBotones()
  for (const [i, archivo] of archivos.entries()) {
    $('subiendo').textContent = `Subiendo ${archivo.name} (${i + 1} de ${archivos.length})…`
    await subir(archivo).catch((e) => fallos.push(`${archivo.name}: ${mensajeDe(e)}.`))
  }
  subiendo = false
  $('subiendo').textContent = fallos.length === archivos.length ? '' : 'Archivos añadidos.'
  $('error-material').textContent = fallos.join('\n')
  pintarBotones()
  if (sinFoco()) entrada.focus()
  await cargarMaterial().catch(() => {})
})

async function subir(archivo: File) {
  if (archivo.size > MAX_MATERIAL) throw new Error('pasa de 200 MB')
  const url = `${urlDe('material')}?nombre=${encodeURIComponent(archivo.name)}`
  await pedir('POST', url, archivo).catch((e) => {
    if (e instanceof ErrorApi && e.estado === 409 && confirm(`${e.message}. ¿Lo sustituyes por el nuevo?`)) return pedir('POST', `${url}&sustituir=1`, archivo)
    throw e
  })
}

// --- Pintar ---

const pintar = () => {
  cuidandoFoco(pintarTodo)
  llevarFoco()
}
function pintarTodo() {
  const demo = $('demo').hidden ? '' : 'Demostración · '
  $('empresa').textContent = marca?.nombre ?? 'Sin nombre todavía'
  document.title = `${conPregunta() ? '¡Tomás te pregunta! · ' : ''}${demo}${marca?.nombre ?? 'Empresa virtual'}`
  pintarEquipo()
  pintarPregunta()
  pintarActividad()
  pintarResultado()
  pintarBotones()
}

function pintarBotones() {
  const ahora = parando()
  const porque = !conectado ? 'Sin conexión con la app.' : !marca ? 'Rellena primero la ficha de marca.'
    : ahora ? 'El encargo anterior se está parando.' : enMarcha() ? 'Espera a que acabe el encargo en marcha o páralo.' : ''
  const desactivar = (id: string, si: boolean) => { $<HTMLButtonElement>(id).disabled = si || ocupados.has($(id)) }
  for (const id of ['enviar', 'responder', 'enviar-cambios', 'reintentar']) desactivar(id, !!porque)
  desactivar('aprobar', !conectado)
  desactivar('parar', !conectado || ahora)
  desactivar('guardar-marca', !conectado)
  $('parar').hidden = !enMarcha()
  $('parar').textContent = ahora || ocupados.has($('parar')) ? 'Parando…' : 'Parar'
  $('encargo-nota').textContent = porque
    || `${$('demo').hidden ? 'Cada encargo gasta de tu plan de Claude.' : 'Es una demostración: no gasta de tu plan de Claude.'} Nada se publica: los archivos se quedan en este PC.`
  entrada.disabled = !conectado || subiendo
  for (const b of $('material').querySelectorAll('button')) b.disabled = !conectado || ocupados.has(b)
}

function pintarEquipo() {
  const tareas = actual?.encargo.tareas ?? []
  const vistas = Object.fromEntries(empleados.map(({ id }) => {
    const v = equipo[id]
    const suya = id === 'jefe' ? actual?.encargo : tareas.findLast((t) => t.empleado === id)
    const tarea = v.tarea || (v.estado === 'trabajando' ? suya?.peticion : v.estado === 'error' ? suya?.error : '') || ''
    return [id, { ...v, tarea: cortar(tarea.replace(/\s+/g, ' '), 90) }]
  })) as Vista
  oficina.pintar(vistas, elegido)
  if (escena) {
    escena.pintar(vistas, elegido, deGolpe)
    deGolpe = false
  }

  const e = empleados.find((x) => x.id === elegido)!
  if ($('ficha').dataset.empleado !== elegido) {
    $('ficha').dataset.empleado = elegido
    $('ficha-retrato').replaceChildren(retrato(elegido))
    $('ficha-nombre').textContent = e.nombre
    $('ficha-rol').textContent = e.rol
    $('ficha-caracter').textContent = e.caracter.join(', ')
    $('ficha-skills').textContent = e.skills.join(', ')
  }
  pintarEstado('ficha-estado', ESTADOS[estados[elegido]], estados[elegido])
  const suyas = tareas.filter((t) => t.empleado === elegido)
  const ultima = suyas.at(-1)
  $('ficha-tarea').textContent = elegido === 'jefe' ? actual?.encargo.peticion ?? 'Ninguna'
    : ultima ? `${ultima.peticion}${ultima.error ? `\n\nHa fallado: ${ultima.error}` : ''}` : 'Ninguna en este encargo'
  const rutas = new Set(suyas.flatMap((t) => t.archivos.map((a) => a.toLowerCase())))
  const suyos = (actual?.entregas ?? []).filter((x) => rutas.has(x.ruta.toLowerCase()))
  const claves = suyos.map((x) => `${idActual}/${x.ruta}`).join('\n')
  if ($('ficha-entregas').dataset.claves !== claves || !claves) {
    $('ficha-entregas').dataset.claves = claves
    $('ficha-entregas').replaceChildren(...(suyos.length
      ? suyos.map((x) => crear('li', {}, crear('a', { href: urlEntrega(idActual!, x.ruta), target: '_blank', rel: 'noopener' }, x.ruta)))
      : [crear('li', {}, 'Ninguna en este encargo')]))
  }
}

function pintarEstado(id: string, texto: string, estado: EstadoEmpleado) {
  $(id).textContent = texto
  $(id).dataset.estado = estado
}

function pintarPregunta() {
  const d = conPregunta()
  $('pregunta').hidden = !d
  if (!atar('respuesta', 'responder', claveDe(d))) return
  $('error-pregunta').textContent = ''
  if (!d) return
  $('pregunta-encargo').textContent = `Encargo: ${cortar(d.encargo.peticion, 120)}`
  pintarTexto($('pregunta-texto'), d.encargo.pregunta!)
}

function pintarResultado() {
  const d = vista()
  $('resultado').hidden = !d
  if (!d) return
  const { encargo: e, entregas } = d
  $('viendo-otro').hidden = !antiguo
  $('viendo-otro-texto').textContent = preguntaDe(actual) || (estados.jefe === 'esperando' && actual?.encargo.resumen)
    ? 'Estás viendo un encargo anterior. Tomás te espera en el actual.' : 'Estás viendo un encargo anterior.'
  $('resultado-titulo').textContent = e.estado === 'en_curso' ? 'En marcha' : e.resumen ? 'Resultado' : 'Encargo'
  const [texto, estado] = ESTADOS_ENCARGO[e.estado]
  pintarEstado('resultado-estado', texto, estado)
  $('resultado-fecha').textContent = fecha(e.creado)
  $('resultado-peticion').textContent = e.peticion

  $('roto').hidden = !['parado', 'error'].includes(e.estado)
  $('roto-motivo').textContent = `${e.estado === 'parado' ? 'Lo paraste tú.' : `No se ha podido terminar. ${(e.error ?? 'No se sabe por qué').replace(/\.?$/, '.')}`} Lo que ya estaba hecho se conserva y Reintentar sigue desde ahí.`
  if ($('roto').hidden) $('error-reintentar').textContent = ''

  $('resumen').hidden = !e.resumen
  if ($('resumen').dataset.texto !== (e.resumen ?? '')) {
    $('resumen').dataset.texto = e.resumen ?? ''
    pintarTexto($('resumen'), e.resumen ?? '')
  }
  $('decidir').hidden = !(e.estado === 'esperando_luis' && e.resumen)
  if (atar('cambios', 'enviar-cambios', $('decidir').hidden ? '' : claveDe(d))) abrirCambios(!!$<HTMLTextAreaElement>('cambios').value)
  if ($('decidir').hidden) $('error-aprobar').textContent = $('error-cambios').textContent = ''

  $('archivos-titulo').textContent = entregas.length ? `Archivos (${entregas.length})` : 'Todavía no hay archivos'
  $('aviso-video').hidden = !entregas.some((x) => x.clase === 'video')
  pintarEntregas($('entregas'), e.id, entregas)

  $('conversacion').hidden = !e.mensajes?.length
  const hablado = JSON.stringify([e.id, e.mensajes])
  if ($('mensajes').dataset.hablado === hablado) return
  $('mensajes').dataset.hablado = hablado
  $('mensajes').replaceChildren(...(e.mensajes ?? []).map((m) => {
    const cuerpo = crear('div', { className: 'documento' })
    pintarTexto(cuerpo, m.texto)
    return crear('li', { className: m.de }, crear('strong', {}, m.de === 'luis' ? 'Tú' : 'Tomás'), cuerpo)
  }))
}

const fecha = (iso: string) => new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

// --- Actividad ---

const pintados = new Map<string, HTMLLIElement>()

/** Un evento en palabras, o nada si solo cambia un estado que ya se ve en la oficina. */
function frase(e: Evento): string | undefined {
  const quien = nombreDe(e.empleado)
  switch (e.tipo) {
    case 'delegacion': return `${nombreDe(e.de)} pide a ${quien}: ${e.texto}`
    case 'devolucion': return `${nombreDe(e.de)} devuelve el trabajo a ${quien}: ${e.texto}`
    case 'entrega': return `${quien} entrega ${e.archivos?.join(', ')}`
    case 'mensaje': return e.empleado ? `${quien} te dice: ${e.texto}` : e.texto
    case 'fin': return e.texto
    case 'estado':
      if (e.empleado === 'jefe') return e.estado === 'trabajando' ? 'Tomás se pone con el encargo' : undefined
      return e.estado === 'error' ? `${quien} ha tenido un problema${e.texto ? `: ${e.texto}` : ''}` : undefined
  }
}

function pintarActividad() {
  const lineas = new Map<string, HTMLLIElement>()
  for (const e of vista()?.actividad ?? []) {
    const texto = frase(e)
    if (!texto) continue
    const clave = JSON.stringify(e)
    lineas.set(clave, pintados.get(clave) ?? crear('li', { className: `evento-${e.tipo}` },
      crear('time', { dateTime: e.fecha }, new Date(e.fecha).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })), crear('span', {}, cortar(texto, 260))))
  }
  pintados.clear()
  for (const [clave, li] of lineas) pintados.set(clave, li)
  sincronizar($('actividad'), [...lineas.values()].reverse()) // lo último, arriba
  $('sin-actividad').hidden = lineas.size > 0
}

let pendiente = ''
let reloj: number | undefined
/** Lee en alto lo último, como mucho una frase cada pocos segundos. */
function narrar(texto: string) {
  pendiente = texto
  if (reloj) return
  const decir = () => {
    if (pendiente) $('narrador').textContent = pendiente
    reloj = pendiente ? window.setTimeout(decir, NARRAR_MS) : undefined
    pendiente = ''
  }
  decir()
}

// --- Encargos anteriores ---

async function cargarEncargos() {
  const lista = await pedir<Resumen[]>('GET', urlDe('encargos'))
  $('sin-encargos').hidden = lista.length > 0
  const foco = (document.activeElement as HTMLElement | null)?.dataset.encargo
  $('encargos').replaceChildren(...lista.map((e) => {
    const [texto, estado] = ESTADOS_ENCARGO[e.estado]
    const marcaEstado = crear('span', { className: 'estado' }, texto)
    marcaEstado.dataset.estado = estado
    const boton = crear('button', { type: 'button', onclick: () => void abrirEncargo(e.id) },
      crear('span', { className: 'encargo-peticion' }, cortar(e.peticion, 140)), crear('span', { className: 'nota' }, fecha(e.creado)), marcaEstado)
    boton.dataset.encargo = e.id
    return crear('li', {}, boton)
  }))
  if (foco) document.querySelector<HTMLElement>(`[data-encargo="${foco}"]`)?.focus()
}

// --- En directo ---

let lectura: Promise<unknown> = Promise.resolve()
/** Vuelve a leer lo que se está viendo. De una en una: una respuesta vieja no puede llegar después de la nueva. */
function refrescar(): Promise<void> {
  const turno = lectura.then(releer)
  lectura = turno.catch(() => {})
  return turno
}
async function releer() {
  const [a, b] = await Promise.all([idActual, antiguo?.encargo.id].map((id) => (id ? pedir<Detalle>('GET', urlDe('encargos', id)) : null)))
  if (a?.encargo.id === idActual) cambiarActual(a)
  if (b && antiguo?.encargo.id === b.encargo.id) antiguo = b.encargo.id === idActual ? null : b
  pintar()
  void cargarEncargos().catch(() => {})
}

let refrescando: Promise<unknown> | undefined
let otraVez = false
function refrescarPronto() {
  if (refrescando) {
    otraVez = true
    return
  }
  refrescando = new Promise((r) => setTimeout(r, 100)).then(refrescar).catch((e) => console.warn(mensajeDe(e))).finally(() => {
    refrescando = undefined
    if (otraVez) refrescarPronto()
    otraVez = false
  })
}

/** Dónde tiene que ir el foco en cuanto esté pintado. */
let porEnfocar = ''
/** Lleva el foco a lo que acaba de pasar, salvo que Luis esté escribiendo o mirando otro encargo. */
function llevarFoco() {
  const destino = porEnfocar
  porEnfocar = ''
  const activo = document.activeElement
  const escribiendo = dialogo.open || (activo instanceof HTMLTextAreaElement && activo.value !== '')
  if (destino && !escribiendo && !antiguo) $(destino).focus()
}

/** Cuando el encargo en marcha acaba o pregunta, lo dice y pide el foco. */
function cambiarActual(nuevo: Detalle | null) {
  actual = nuevo
  const ahora = nuevo?.encargo
  if (ahora?.estado === 'en_curso') corriendo = ahora.id
  if (!ahora || ahora.estado === 'en_curso' || corriendo !== ahora.id) return
  corriendo = undefined
  const texto = ahora.pregunta ? `Tomás te pregunta: ${ahora.pregunta}` : ahora.resumen ? 'Tomás ha terminado. Revisa el resultado.' : ahora.estado === 'error' ? 'El encargo no se ha podido terminar.' : 'Encargo parado.'
  $('alerta').textContent = texto
  porEnfocar = ahora.pregunta ? 'respuesta' : 'resultado-titulo'
}

function situar(s: Situacion) {
  estados = s.estados
  idActual = s.actual
  if (antiguo?.encargo.id === idActual) antiguo = null
}

async function alConectar(foto: Foto) {
  situar(foto)
  equipo = ajustar((foto.detalle?.actividad ?? []).reduce(reducir, vistaDe(Object.keys(foto.estados) as IdEmpleado[])), estados)
  deGolpe = true
  $('demo').hidden = !foto.demo
  $('cambios-plan').hidden = foto.demo
  if (foto.detalle?.encargo.id === idActual) cambiarActual(foto.detalle)
  const [ficha, gente] = await Promise.all([pedir<FichaMarca>('GET', urlDe('marca')), pedir<Empleado[]>('GET', urlDe('empleados'))])
  marca = ficha.marca
  empleados = gente
  if (!oficina) {
    oficina = crearEquipo($('oficina'), empleados, elegir, (id) => escena?.senalar(id))
    void abrirOficina()
  }
  conexion(true)
  pintar()
  await Promise.all([cargarMaterial(), cargarEncargos()])
  refrescarPronto() // por lo que haya pasado mientras tanto
  if (!marca) void abrirMarca()
}

/** `quieta`: con el ratón sobre la oficina, la página no se mueve si la ficha ya asoma; si no, la rueda dejaría de acercarla. */
function elegir(id: IdEmpleado, quieta = false) {
  elegido = id
  pintarEquipo()
  narrar(`Ficha de ${empleados.find((e) => e.id === id)!.nombre}`)
  const { top, bottom } = $('ficha').getBoundingClientRect()
  const asoma = top < innerHeight - 100 && bottom > 100
  if (!quieta || !asoma) $('ficha').scrollIntoView({ block: 'nearest' })
}

/** La escena en 3D llega cuando puede. Mientras tanto, y si falla, están los retratos. */
async function abrirOficina() {
  const verEscena = (si: boolean, aviso: string) => {
    $('escena').hidden = !si
    $('oficina').classList.toggle('compacta', si)
    $('oficina-aviso').textContent = aviso
  }
  const plana = (porque: string) => {
    escena = undefined
    verEscena(false, `${porque} Ves los retratos y todo lo demás funciona igual. Para volver a intentarlo, recarga la página.`)
  }
  verEscena(false, 'Preparando la oficina en 3D…')
  try {
    const { abrirEscena } = await import('./oficina')
    const nueva = await abrirEscena($('escena'), empleados, elegir, () => plana('La oficina en 3D se ha cerrado por un fallo.'))
    escena = nueva
    deGolpe = true
    verEscena(true, '')
    pintarEquipo()
  } catch (e) {
    console.warn('Sin oficina en 3D:', e)
    plana('No se puede mostrar la oficina en 3D.')
  }
}

function conexion(bien: boolean, texto = 'Sin conexión con la app. Volviendo a conectar…') {
  conectado = bien
  $('conexion').textContent = bien ? '' : texto
  $('conexion').classList.toggle('rota', !bien)
  if (oficina) pintarBotones()
}

function conectar() {
  const fuente = new EventSource(urlDe('eventos'))
  const recibir = (e: MessageEvent<string>) => {
    const novedad: Novedad = JSON.parse(e.data)
    situar(novedad)
    if (novedad.evento?.encargo === idActual) equipo = reducir(equipo, novedad.evento!)
    equipo = ajustar(equipo, estados)
    if (!oficina) return // todavía no se sabe quién es quién: alConectar vuelve a leerlo todo al acabar
    const texto = novedad.evento && frase(novedad.evento)
    if (texto) narrar(cortar(texto, 160))
    cuidandoFoco(() => {
      pintarEquipo()
      pintarBotones()
    })
    refrescarPronto()
  }
  fuente.addEventListener('foto', (e) => {
    alConectar(JSON.parse(e.data)).catch((causa) => {
      fuente.close()
      conexion(false, `${mensajeDe(causa)}. Se vuelve a probar enseguida.`)
      setTimeout(conectar, 3000)
    })
  })
  fuente.addEventListener('evento', recibir)
  fuente.addEventListener('estados', recibir)
  fuente.addEventListener('error', () => {
    conexion(false)
    if (fuente.readyState === EventSource.CLOSED) setTimeout(conectar, 3000) // el navegador se ha rendido
  })
}

entrada.accept = '.jpg,.jpeg,.png,.webp,.mp4,.mov,.webm,.mp3,.wav,.m4a'
// Al ir a algo con el tabulador, que no se quede debajo de la pregunta.
const dejarHueco = () => {
  const p = $('pregunta')
  document.documentElement.style.scrollPaddingTop = getComputedStyle(p).position === 'sticky' ? `${p.offsetHeight + 16}px` : ''
}
new ResizeObserver(dejarHueco).observe($('pregunta'))
addEventListener('resize', dejarHueco) // con la ventana baja deja de estar fija, aunque mida lo mismo
$('pregunta-retrato').append(retrato('jefe'))
conectar()
