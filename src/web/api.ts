export const urlDe = (...partes: string[]) => `/api/${partes.map(encodeURIComponent).join('/')}`
export const urlEntrega = (id: string, ruta: string) => urlDe('encargos', id, 'archivos', ...ruta.split('/'))

export class ErrorApi extends Error {
  constructor(mensaje: string, public estado = 0) {
    super(mensaje)
  }
}

/** Llama a la app. Con un archivo lo envía tal cual; con lo demás, como JSON. */
export async function pedir<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, dato?: unknown): Promise<T> {
  const archivo = dato instanceof File
  const res = await fetch(url, method === 'GET' ? {} : {
    method,
    headers: { 'Content-Type': archivo ? 'application/octet-stream' : 'application/json' },
    body: archivo ? dato : JSON.stringify(dato ?? {}),
  }).catch(() => { throw new ErrorApi('No hay conexión con la app: comprueba que sigue abierta y vuelve a intentarlo') })
  const respuesta = await res.json().catch(() => ({}))
  if (!res.ok) throw new ErrorApi(respuesta.error ?? 'La app ha contestado algo que no se entiende', res.status)
  return respuesta
}
