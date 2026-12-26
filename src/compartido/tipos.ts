export type IdEmpleado = 'jefe' | 'manager' | 'video' | 'carruseles' | 'tendencias' | 'ideas' | 'estrategia' | 'marcas' | 'tecnico'
export type EstadoEmpleado = 'libre' | 'trabajando' | 'entregando' | 'esperando' | 'error'
export type Herramienta = 'web' | 'carrusel' | 'video'

export interface Ficha {
  id: IdEmpleado
  nombre: string
  rol: string
  caracter: string[]
  skills: string[]
  herramientas: Herramienta[]
  instrucciones: string
}

export interface Marca {
  nombre: string
  tema: string
  publico: string
  tono: string
  redes: string[]
  limites: string
}

export interface Tarea {
  id: string
  empleado: IdEmpleado
  peticion: string
  estado: 'pendiente' | 'en_curso' | 'hecha' | 'error'
  devoluciones: number
  archivos: string[]
  error?: string
}

export interface Encargo {
  id: string
  creado: string
  peticion: string
  estado: 'en_curso' | 'esperando_luis' | 'aprobado' | 'parado' | 'error'
  tareas: Tarea[]
  resumen?: string
  pregunta?: string
  /** Por qué acabó en error. */
  error?: string
  /** Preguntas y resúmenes ya contestados, y lo que respondió Luis: un reintento no debe perderlos. */
  mensajes?: { de: 'jefe' | 'luis'; texto: string }[]
}

export interface Evento {
  fecha: string
  encargo: string
  tipo: 'estado' | 'delegacion' | 'entrega' | 'devolucion' | 'mensaje' | 'fin'
  empleado?: IdEmpleado
  de?: IdEmpleado
  estado?: EstadoEmpleado
  texto?: string
  archivos?: string[]
}

// --- Lo que el servidor envía a la pantalla ---

/** La ficha sin sus instrucciones. */
export type Empleado = Pick<Ficha, 'id' | 'nombre' | 'rol' | 'caracter' | 'skills'>
export type Estados = Record<IdEmpleado, EstadoEmpleado>

export interface Entrega {
  ruta: string
  bytes: number
  /** Cambia cada vez que se rehace el archivo. */
  version: number
  /** "otro" solo se puede descargar. */
  clase: 'imagen' | 'video' | 'audio' | 'texto' | 'otro'
}

export interface Detalle {
  encargo: Encargo
  entregas: Entrega[]
  /** Los últimos eventos de su registro. */
  actividad: Evento[]
}

export interface Situacion {
  estados: Estados
  /** El encargo en marcha o, si no hay, el último. */
  actual?: string
}
/** Lo primero que recibe un navegador al conectarse. */
export interface Foto extends Situacion {
  detalle: Detalle | null
  demo: boolean
}
/** Sin `evento`, ese ya iba en la foto y solo cambian los estados. */
export interface Novedad extends Situacion {
  evento?: Evento
}

/** `version` vuelve al guardar: así una ventana con datos viejos no pisa los nuevos. */
export interface FichaMarca { marca: Marca | null; version: string }

export interface Material { nombre: string; bytes: number }
export type Resumen = Pick<Encargo, 'id' | 'creado' | 'peticion' | 'estado'>
