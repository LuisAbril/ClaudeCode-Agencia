import type { IdEmpleado } from '../compartido/tipos'

const TINTA = '#2b1233'
interface Rasgos {
  cuerpo: string
  color: string
  piel: string
  pelo: string
  /** Detrás y delante de la cara. */
  detras?: string
  delante?: string
  nariz: string
  boca: string
  cejas: string
  /** El detalle propio: trazado y relleno. */
  detalle: [string, string][]
  /** Lo que lleva en la cabeza, encima del pelo. */
  encima?: [string, string][]
}

/** La silueta y el color de cada uno, según la tabla del diseño. */
const RASGOS: Record<IdEmpleado, Rasgos> = {
  jefe: {
    cuerpo: 'M10 114C14 86 28 65 48 65s34 21 38 49Z', color: '#35508a', piel: '#e3a583', pelo: '#b5562b',
    delante: 'M29 36c-8-3-6-13 2-13-1-8 9-12 14-7 5-6 15-3 15 4 8 0 11 11 5 16-4-7-9-9-17-9s-15 3-19 9Z',
    nariz: 'M46 42q8 4 3 9h-5', boca: 'M41 56q8 4 14-1', cejas: 'M36 33l9 2M52 35l9-3', detalle: [['M44 80h10a5 5 0 1 1-6 5h-4Z', '#dba83a']],
  },
  manager: {
    cuerpo: 'M27 114V74q0-10 21-10t21 10v40Z', color: '#8fae8b', piel: '#8a5a3f', pelo: '#3a2230',
    detras: 'M26 20a9 9 0 1 1 18 0 9 9 0 1 1-18 0ZM52 20a9 9 0 1 1 18 0 9 9 0 1 1-18 0Z', delante: 'M30 38c-1-14 8-18 18-18s19 4 18 18c-6-8-11-10-18-10s-12 2-18 10Z',
    nariz: 'M48 43v7h-4', boca: 'M42 56q6 5 12 0', cejas: 'M36 34q4-3 8-1M52 33q4-2 8 1', detalle: [['M27 92h42v9H27Z', '#eba531'], ['M36 89h9v15h-9Z', '#fff8ee'], ['M51 89h9v15h-9Z', '#fff8ee']],
  },
  video: {
    cuerpo: 'M15 82c0-24 66-24 66 0 0 14-18 20-22 32H37c-4-12-22-18-22-32Z', color: '#6d4377', piel: '#f0c3a0', pelo: '#2f2a45',
    delante: 'M29 42c-3-18 7-26 21-25 12 1 18 10 16 23-3-6-6-9-10-11-8 6-18 6-27 13Z',
    nariz: 'M47 42l5 8h-6', boca: 'M43 56h10', cejas: 'M36 37l9-1M53 34l8 2', detalle: [['M24 70l8-5 34 44-9 5Z', '#fff8ee']],
  },
  carruseles: {
    cuerpo: 'M48 62l36 30-14 22H26L12 92Z', color: '#e3aa2d', piel: '#c98a5e', pelo: '#4b2a20',
    detras: 'M30 42c-3-10 0-18 4-20h28c4 2 7 10 4 20Z', delante: 'M35 20 48 7l13 13ZM23 18h50l-6 14q-19-5-38 0Z',
    nariz: 'M44 49a4 4 0 1 0 8 0 4 4 0 1 0-8 0', boca: 'M42 57q7 3 12-2', cejas: 'M36 35h8M53 35h8', detalle: [['M36 82h24v32H36Z', '#fff8ee']],
  },
  tendencias: {
    cuerpo: 'M48 62c15 10 19 28 13 52H35c-6-24-2-42 13-52Z', color: '#1bb3ad', piel: '#cf8f68', pelo: '#74303c',
    detras: 'M62 34c12 6 14 18 11 27 5 7 4 15-1 21 2 6 0 12-5 16-5-5-6-11-3-16-5-6-5-14-1-20-6-8-8-20-1-28Z', delante: 'M30 40c-3-15 8-21 18-21s21 6 18 20c-5-3-9-6-12-12-6 8-15 9-24 13Z',
    nariz: 'M48 41q-7 9 1 10', boca: 'M42 57q5-2 11 1', cejas: 'M36 32q5-3 9 1M53 36h8', detalle: [['M41 88a7 7 0 1 1 14 0 7 7 0 1 1-14 0Z', '#cdeff0']],
  },
  ideas: {
    cuerpo: 'M48 62c6 12 25 6 38 16-11 9-10 24-4 36H14c6-12 7-27-4-36 13-10 32-4 38-16Z', color: '#f07a62', piel: '#f4cbae', pelo: '#c93a8c',
    detras: 'M32 34C26 21 34 14 43 12c5-1 8-4 11-8 1 9 0 17 4 26Z', delante: 'M30 38C27 25 40 22 51 18c10-3 17-9 23-16 0 10-2 15-4 20-1 6-1 11-4 16-7-8-11-10-18-10s-12 2-18 10Z',
    nariz: 'M46 45q3-4 6 0t-6 4', boca: 'M41 54q7 9 14 0Z', cejas: 'M36 31q4-5 8-2M52 29q5-3 8 3', detalle: [['M44 84l4-6 4 6 7 1-5 5 1 7-7-3-7 3 1-7-5-5Z', '#fbe27a']], encima: [['M49 26c3-4 12-5 19-13-1 7-3 11-6 16-4-2-8-3-13-3Z', '#ffc4dd']],
  },
  estrategia: {
    cuerpo: 'M22 114l9-49h34l9 49Z', color: '#6b7785', piel: '#e9b896', pelo: '#f4f1ee',
    detras: 'M23 60l4-28c3-22 39-22 42 0l4 28H58V40H38v20Z', delante: 'M29 41C24 12 62 6 68 34c-10-1-17-5-22-12-3 8-9 14-17 19Z',
    nariz: 'M48 40l-4 11h5', boca: 'M43 57h11', cejas: 'M37 37l8 1M52 38l8-1', detalle: [['M39 78l5-2 9 30-5 2Z', '#eba531']],
  },
  marcas: {
    cuerpo: 'M20 114c2-15 19-18 19-26S22 78 22 70q26-12 52 0c0 8-17 10-17 18s17 11 19 26Z', color: '#8e2f45', piel: '#a86f4c', pelo: '#d9a441',
    delante: 'M29 34C25 19 37 12 50 10c4-6 13-7 17-3 3 3 0 6-1 9 4 5 3 12 1 18-10-6-28-6-38 0Z',
    nariz: 'M50 41q-1 5 3 8-3 3-7 1', boca: 'M41 55q7 6 14 0', cejas: 'M36 36q5-3 9 0M52 36q5-3 9 0', detalle: [], encima: [['M37 22a4 5 0 1 1 8 0 4 5 0 1 1-8 0Z', '#27807f'], ['M28.5 52a2.2 3.2 0 1 1 4.4 0 2.2 3.2 0 1 1-4.4 0ZM63.1 52a2.2 3.2 0 1 1 4.4 0 2.2 3.2 0 1 1-4.4 0Z', '#27807f']],
  },
  tecnico: {
    cuerpo: 'M12 114V73q0-8 8-8h56q8 0 8 8v41Z', color: '#a3c644', piel: '#704733', pelo: '#b9b4bd',
    detras: 'M33 32c-8 2-10 14-4 24h38c6-10 4-22-4-24Z', delante: 'M31 42c1 8 4 12 9 12 4-1.5 12-1.5 16 0 5 0 8-4 9-12 2 16-5 27-17 27S29 58 31 42Z',
    nariz: 'M44.5 45a3.5 3.5 0 1 0 7 0', boca: 'M43 59.5q6 3.5 11-1', cejas: 'M36 35q4-3 8 0M53 35q4-3 8 0',
    detalle: [['M12 90h72v9H12Z', '#34424e'], ['M16 96a8 8 0 1 1 16 0 8 8 0 1 1-16 0ZM21 96a3 3 0 1 0 6 0 3 3 0 1 0-6 0Z', '#d8434e'], ['M66 98v-4M74 98v-4M63 98h14v6l-4 5h-6l-4-5Z', '#f0862b']],
    encima: [['M31 31q17-10 34 0l1-6q-18-11-36 0Z', '#34424e'], ['M34 24a6.5 6.5 0 1 1 13 0 6.5 6.5 0 1 1-13 0ZM49 24a6.5 6.5 0 1 1 13 0 6.5 6.5 0 1 1-13 0Z', '#bfe6e4']],
  },
}

/** El dibujo plano de un empleado: contorno grueso fuera y fino dentro. */
export function retrato(id: IdEmpleado): SVGSVGElement {
  const r = RASGOS[id]
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 96 114')
  svg.setAttribute('aria-hidden', 'true')
  const trazo = (d: string, fill: string, grosor: number) => {
    const p = document.createElementNS(svg.namespaceURI, 'path') as SVGPathElement
    for (const [k, v] of Object.entries({ d, fill, stroke: TINTA, 'stroke-width': grosor, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' })) p.setAttribute(k, String(v))
    svg.append(p)
  }
  if (r.detras) trazo(r.detras, r.pelo, 3)
  trazo(r.cuerpo, r.color, 3.5)
  for (const [d, color] of r.detalle) trazo(d, color, 2)
  trazo('M31 40c0-26 34-26 34 0 0 14-7 24-17 24S31 54 31 40Z', r.piel, 3)
  if (r.delante) trazo(r.delante, id === 'carruseles' ? '#fff8ee' : r.pelo, 3)
  for (const [d, color] of r.encima ?? []) trazo(d, color, 2)
  for (const x of [41, 56]) {
    trazo(`M${x - 3.6} 43a3.6 4.6 0 1 1 7.2 0 3.6 4.6 0 1 1-7.2 0Z`, '#fffaf0', 1.5)
    trazo(`M${x} 43.5v1`, 'none', 3)
  }
  trazo(r.cejas, 'none', 3)
  trazo(r.nariz, 'none', 2)
  trazo(r.boca, r.boca.endsWith('Z') ? '#fffaf0' : 'none', 2)
  return svg
}
