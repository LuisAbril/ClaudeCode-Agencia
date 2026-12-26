export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

/** Crea un elemento. Los hijos de texto entran siempre como texto, nunca como HTML. */
export function crear<K extends keyof HTMLElementTagNameMap>(etiqueta: K, propiedades: Partial<HTMLElementTagNameMap[K]> = {}, ...hijos: (Node | string)[]) {
  const e = Object.assign(document.createElement(etiqueta), propiedades)
  e.append(...hijos)
  return e
}

/** Deja `nodos` como hijos sin mover los que ya están: moverlos pararía un vídeo o quitaría el foco. */
export function sincronizar(padre: HTMLElement, nodos: Element[]) {
  for (const n of [...padre.children]) if (!nodos.includes(n)) n.remove()
  nodos.forEach((n, i) => { if (padre.children[i] !== n) padre.insertBefore(n, padre.children[i] ?? null) })
}

/** Texto de un agente: líneas de título en negrita y enlaces que enseñan su dirección real. Todo lo demás, tal cual. */
export function pintarTexto(destino: HTMLElement, texto: string) {
  destino.replaceChildren(...texto.trim().split('\n').flatMap((linea) => {
    const titulo = /^#{1,6}\s+(.*)$/.exec(linea)
    const partes = conEnlaces(titulo ? titulo[1] : linea)
    return [...(titulo ? [crear('strong', {}, ...partes)] : partes), '\n']
  }))
}

function conEnlaces(texto: string): (Node | string)[] {
  return texto.split(/(https?:\/\/[^\s<>"'`[\]]+)/i).flatMap((parte, i) => {
    if (i % 2 === 0) return [parte]
    // Con un bucle: una expresión regular tardaría minutos con miles de puntos seguidos.
    let fin = parte.length
    while (fin && '.,;:!?*)'.includes(parte[fin - 1])) fin--
    if (parte[fin] === ')' && parte.lastIndexOf('(', fin) >= 0) fin++ // .../Riego_(agricultura)
    const direccion = parte.slice(0, fin)
    if (!URL.canParse(direccion)) return [parte]
    const { href } = new URL(direccion) // así se ve a dónde va de verdad, también si imita otro nombre
    return [crear('a', { href, target: '_blank', rel: 'noopener noreferrer' }, href), parte.slice(fin)]
  })
}

export const tamano = (bytes: number) =>
  bytes < 1024 ? `${bytes} bytes` : bytes < 1024 ** 2 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 ** 2).toLocaleString('es', { maximumFractionDigits: 1 })} MB`

export const cortar = (texto: string, max: number) => (texto.length > max ? `${texto.slice(0, max).trimEnd()}…` : texto)
