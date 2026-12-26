/** Las acciones de una misma fila van de una en una: dos a la vez no pueden pasar la misma comprobación. */
export function crearFila() {
  let ultima: Promise<unknown> = Promise.resolve()
  return <T>(accion: () => Promise<T>): Promise<T> => {
    const turno = ultima.then(accion)
    ultima = turno.catch(() => {})
    return turno
  }
}
