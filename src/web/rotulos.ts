/** Dónde se ve a alguien en la pantalla, en píxeles: los pies, la coronilla, la barbilla y medio ancho. */
export interface Silueta { x: number; y: number; arriba: number; barbilla: number; medio: number }
export interface Medida { ancho: number; largo: number }
export interface Caja { x0: number; y0: number; x1: number; y1: number }
interface Sitio { x: number; y: number; hueco: number; medida: Medida }

/** Dónde puede ir un rótulo respecto a los pies: en medios anchos y en altos, siempre pegado a su dueño. Puede ir sobre su ropa o, con `null`, encima de la cabeza. */
const HUECOS = [0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75, -1, 1].flatMap((dx) => [0, 0.3, -0.25, -0.5, -0.75, -1, -1.25, -1.5, null].map((dy) => [dx, dy] as const))
/** Lo que cuesta cada píxel tapado, estar más cerca de otra persona y cambiar de hueco. */
const [CARA, CUERPO, ROTULO, ROPA, AJENO, SALTO] = [40, 3, 40, 0.02, 60, 25]

export const caraDe = (s: Silueta): Caja => ({ x0: s.x - s.medio, x1: s.x + s.medio, y0: s.arriba, y1: s.barbilla })
export const cuerpoDe = (s: Silueta): Caja => ({ ...caraDe(s), y0: caraDe(s).y1, y1: s.y })
export const cruce = (a: Caja, b: Caja) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
export const cajaDe = ({ x, y, medida }: Sitio): Caja => ({ x0: x, y0: y, x1: x + medida.ancho, y1: y + medida.largo })

/**
 * Coloca un rótulo por persona, a sus pies o a su lado, sin tapar caras ni, si se puede, cuerpos u otros rótulos.
 * `medidas` va de la que más cuenta a la más corta: se usa la primera que cabe sin molestar. `hueco` es el del cuadro anterior.
 */
export function colocarRotulos(gente: { s: Silueta; medidas: Medida[]; hueco: number }[], ancho: number, alto: number): Sitio[] {
  const sitios: Sitio[] = []
  const orden = [...gente.keys()].sort((a, b) => gente[b].s.y - gente[a].s.y)
  // La segunda vuelta deja apartarse a los primeros, que se colocaron sin saber de los demás.
  for (const i of [...orden, ...orden]) {
    const { s, medidas, hueco: antes } = gente[i]
    const otros = gente.filter((_, j) => j !== i).map((o) => o.s)
    const cajas = sitios.flatMap((o, j) => (j === i ? [] : [cajaDe(o)]))
    for (const medida of medidas) {
      let mejor = { x: 0, y: 0, hueco: 0, medida }
      let [menos, estorba] = [Infinity, 0]
      HUECOS.forEach(([dx, dy], hueco) => {
        const x = acotar(s.x - medida.ancho / 2 + dx * (medida.ancho / 2 + s.medio), 2, ancho - medida.ancho - 2)
        const y = acotar(dy === null ? s.arriba - 3 - medida.largo : s.y + 3 + dy * medida.largo, 2, alto - medida.largo - 2)
        const [cx, cy] = [x + medida.ancho / 2, y + medida.largo / 2]
        const base = Math.hypot(cx - s.x, cy - s.y) + (hueco === antes ? 0 : SALTO) // sin esto, saltan cada vez que pasa alguien
        if (base >= menos) return
        const caja = cajaDe({ x, y, hueco, medida })
        let tapa = CARA * cruce(caja, caraDe(s))
        for (const o of otros) tapa += CARA * cruce(caja, caraDe(o)) + CUERPO * cruce(caja, cuerpoDe(o))
        for (const c of cajas) tapa += ROTULO * cruce(caja, c)
        if (otros.some((o) => alCuerpo(cx, cy, o) < alCuerpo(cx, cy, s))) tapa += AJENO
        const pena = tapa + base + ROPA * cruce(caja, cuerpoDe(s))
        if (pena < menos) [menos, estorba, mejor] = [pena, tapa, { x, y, hueco, medida }]
      })
      sitios[i] = mejor
      if (!estorba) break
    }
  }
  return sitios
}

/** Píxeles de un punto a la línea que va de los pies a la coronilla. */
export const alCuerpo = (x: number, y: number, s: Silueta) => Math.hypot(x - s.x, y - acotar(y, s.arriba, s.y))
const acotar = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max))
