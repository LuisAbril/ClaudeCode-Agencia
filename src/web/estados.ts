import type { Estados, EstadoEmpleado, Evento, IdEmpleado } from '../compartido/tipos'

export interface VistaEmpleado {
  estado: EstadoEmpleado
  /** Qué hace o qué le ha pasado. */
  tarea: string
  /** A quién acaba de llevar su trabajo. Sigue puesto hasta que hace otra cosa. */
  destino?: IdEmpleado
}
export type Vista = Record<IdEmpleado, VistaEmpleado>

const libres = (vista: Vista) => Object.fromEntries(Object.keys(vista).map((id) => [id, { estado: 'libre', tarea: '' }])) as Vista
export const vistaDe = (ids: IdEmpleado[]) => libres(Object.fromEntries(ids.map((id) => [id, null])) as unknown as Vista)

/** Cómo queda la oficina después de un evento. Solo vale para los eventos de un mismo encargo o de uno que empieza. */
export function reducir(vista: Vista, e: Evento): Vista {
  const poner = (id: IdEmpleado, cambio: Partial<VistaEmpleado>) => ({ ...vista, [id]: { ...vista[id], ...cambio } })
  switch (e.tipo) {
    case 'delegacion':
    case 'devolucion':
      return poner(e.empleado!, { tarea: e.texto ?? '', destino: undefined })
    case 'entrega':
      return poner(e.empleado!, { tarea: `Ha entregado ${e.archivos?.join(', ')}`, destino: 'jefe' })
    case 'mensaje':
      return e.empleado ? poner(e.empleado, { tarea: e.texto ?? '' }) : vista
    case 'fin':
      return vista.jefe.estado === 'error' ? poner('jefe', { tarea: e.texto ?? '' }) : vista
    case 'estado': {
      const { empleado: id, estado } = e as Required<Evento>
      // El jefe empieza de cero al ponerse con un encargo, y al quedar libre lo ha cerrado: los fallos de antes ya no cuentan.
      if (id === 'jefe' && (estado === 'trabajando' || estado === 'libre')) return { ...libres(vista), jefe: { estado, tarea: '' } }
      if (estado === 'error') return poner(id, { estado, tarea: e.texto ?? '', destino: undefined })
      if (estado === 'libre' && !vista[id].destino) return poner(id, { estado, tarea: '' })
      return poner(id, { estado })
    }
  }
}

/** Manda lo que dice el servidor: puede saber algo que el registro no cuenta, como que la app se cerró a medias. */
export const ajustar = (vista: Vista, estados: Estados): Vista =>
  Object.fromEntries(Object.entries(vista).map(([id, v]) => {
    const estado = estados[id as IdEmpleado]
    return [id, v.estado === estado ? v : { estado, tarea: '' }]
  })) as Vista
