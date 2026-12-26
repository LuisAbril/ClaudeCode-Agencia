import type { Entrega } from '../compartido/tipos'
import { urlEntrega } from './api'
import { crear, pintarTexto, sincronizar, tamano } from './dom'

const MAX_LEER = 300_000
const ORDEN: Entrega['clase'][] = ['imagen', 'video', 'audio', 'texto', 'otro']
const pintadas = new Map<string, HTMLLIElement>()

/** Las entregas con su vista previa. Las que no han cambiado se quedan como están, con su vídeo a medias. */
export function pintarEntregas(lista: HTMLElement, id: string, entregas: Entrega[]) {
  const claves = new Map(entregas.toSorted((a, b) => ORDEN.indexOf(a.clase) - ORDEN.indexOf(b.clase)).map((e) => [`${id}/${e.ruta}@${e.version}`, e]))
  for (const clave of pintadas.keys()) if (!claves.has(clave)) pintadas.delete(clave)
  sincronizar(lista, [...claves].map(([clave, e]) => {
    if (!pintadas.has(clave)) pintadas.set(clave, tarjeta(id, e))
    return pintadas.get(clave)!
  }))
}

function tarjeta(id: string, e: Entrega): HTMLLIElement {
  const base = urlEntrega(id, e.ruta)
  const url = `${base}?v=${e.version}` // si se rehace, el navegador no enseña el de antes
  const pie = crear('p', { className: 'entrega-pie' },
    crear('span', { className: 'entrega-nombre' }, e.ruta), crear('span', { className: 'nota' }, tamano(e.bytes)),
    crear('a', { href: `${base}?descargar=1`, download: '', ariaLabel: `Descargar ${e.ruta}` }, 'Descargar'))
  return crear('li', { className: `entrega ${e.clase}` }, ...vista(e, url), pie)
}

function vista(e: Entrega, url: string): Node[] {
  switch (e.clase) {
    case 'imagen': return [crear('a', { href: url, target: '_blank', rel: 'noopener' }, crear('img', { src: url, alt: `Imagen ${e.ruta}. Ábrela en grande`, loading: 'lazy' }))]
    case 'video': return [crear('video', { src: url, controls: true, preload: 'metadata', ariaLabel: `Vídeo ${e.ruta}` })]
    case 'audio': return [crear('audio', { src: url, controls: true, preload: 'metadata', ariaLabel: `Audio ${e.ruta}` })]
    case 'texto': {
      if (e.bytes > MAX_LEER) return []
      const documento = crear('div', { className: 'documento' }, 'Abriendo…')
      const plegable = crear('details', {}, crear('summary', {}, `Leer ${e.ruta}`), documento)
      let leido = false
      plegable.addEventListener('toggle', async () => {
        if (!plegable.open || leido) return
        leido = true
        try {
          const res = await fetch(url)
          if (!res.ok) throw new Error()
          pintarTexto(documento, await res.text())
        } catch {
          leido = false
          documento.textContent = 'No se ha podido abrir. Cierra y abre este apartado para probar otra vez.'
        }
      })
      return [plegable]
    }
    case 'otro': return [crear('p', { className: 'nota' }, 'Este tipo de archivo solo se puede descargar.')]
  }
}
