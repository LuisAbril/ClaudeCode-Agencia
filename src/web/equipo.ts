import type { Empleado, EstadoEmpleado, IdEmpleado } from '../compartido/tipos'
import { crear } from './dom'
import type { Vista } from './estados'
import { retrato } from './retratos'

/** Lo que cumplen las dos maneras de ver la oficina: la lista, que está siempre, y la escena en 3D. */
export interface Oficina {
  /** `deGolpe`: no es algo que acabe de pasar, sino cómo están las cosas al conectarse. */
  pintar(vista: Vista, elegido: IdEmpleado, deGolpe?: boolean): void
}

export const ESTADOS: Record<EstadoEmpleado, string> = {
  libre: 'Libre', trabajando: 'Trabajando', entregando: 'Entregando', esperando: 'Te espera a ti', error: 'Ha tenido un problema',
}

/** La oficina como lista de botones, uno por empleado. */
export function crearEquipo(contenedor: HTMLElement, empleados: Empleado[], alElegir: (id: IdEmpleado) => void, alSenalar: (id?: IdEmpleado) => void): Oficina {
  const puestos = empleados.map(({ id, nombre, rol }) => {
    const estado = crear('span', { className: 'estado' })
    const tarea = crear('span', { className: 'puesto-tarea' })
    const boton = crear('button', { type: 'button', className: 'puesto', onclick: () => alElegir(id), onfocus: () => alSenalar(id), onblur: () => alSenalar(), onmouseenter: () => alSenalar(id), onmouseleave: () => alSenalar() },
      retrato(id) as unknown as Node,
      crear('span', { className: 'placa' }, crear('strong', {}, nombre), crear('span', { className: 'puesto-rol' }, rol), estado, tarea))
    return { id, boton, estado, tarea }
  })
  contenedor.replaceChildren(crear('ul', { className: 'puestos' }, ...puestos.map((p) => crear('li', {}, p.boton))))
  return {
    pintar(vista, elegido) {
      for (const p of puestos) {
        const v = vista[p.id]
        p.boton.dataset.estado = p.estado.dataset.estado = v.estado
        p.boton.setAttribute('aria-pressed', String(p.id === elegido))
        if (p.estado.textContent !== ESTADOS[v.estado]) p.estado.textContent = ESTADOS[v.estado]
        if (p.tarea.textContent !== v.tarea) p.tarea.textContent = v.tarea
      }
    },
  }
}
