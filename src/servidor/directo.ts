import type { ServerResponse } from 'node:http'
import type { Detalle, Encargo, Estados, Evento, Foto, IdEmpleado, Novedad, Situacion } from '../compartido/tipos'

const LATIDO_MS = 15_000
/** Un navegador con más de esto sin leer se desconecta: al volver recibe otra foto. */
const MAX_PENDIENTE = 4 * 1024 * 1024

interface Oyente {
  res: ServerResponse
  /** Lo que llega mientras se prepara su foto. */
  espera?: Evento[]
  /** Los eventos que ya iban en su foto. */
  vistos: Set<string>
}

/** Los navegadores conectados y cómo está cada empleado ahora. */
export class Directo {
  private oyentes = new Set<Oyente>()
  situacion: Situacion
  private latido = setInterval(() => { for (const o of this.oyentes) this.escribir(o, ': latido\n\n') }, LATIDO_MS).unref()

  constructor(private ids: IdEmpleado[], ultimo: Encargo | undefined, private leer: (id: string) => Promise<Detalle>, private demo: boolean) {
    const jefe = ultimo?.estado === 'esperando_luis' ? 'esperando' : ultimo?.estado === 'error' ? 'error' : 'libre'
    this.situacion = { actual: ultimo?.id, estados: { ...this.libres(), ...this.fallidos(ultimo), jefe } }
  }

  get cuantos() {
    return this.oyentes.size
  }

  /** Nunca espera a nadie: un navegador lento no puede frenar un encargo. */
  emitir(ev: Evento) {
    const empieza = ev.empleado === 'jefe' && ev.estado === 'trabajando'
    // Aprobar un encargo anterior no dice nada de cómo está el equipo en el actual.
    if (ev.tipo === 'estado' && ev.empleado && ev.estado && (empieza || ev.encargo === this.situacion.actual)) {
      this.situacion = {
        actual: empieza ? ev.encargo : this.situacion.actual,
        // Al empezar, o al quedar libre el jefe porque el encargo se cierra, los fallos de antes ya no cuentan.
        estados: { ...(empieza || (ev.empleado === 'jefe' && ev.estado === 'libre') ? this.libres() : this.situacion.estados), [ev.empleado]: ev.estado },
      }
    }
    for (const o of this.oyentes) o.espera ? o.espera.push(ev) : this.novedad(o, ev)
  }

  /** Primero apunta al navegador y luego lee el disco: lo que pase entre medias le llega después de la foto. */
  async conectar(res: ServerResponse) {
    const o: Oyente = { res, espera: [], vistos: new Set() }
    this.oyentes.add(o)
    res.on('close', () => this.oyentes.delete(o))
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    res.write('retry: 2000\n\n')
    const { actual } = this.situacion
    const detalle = actual ? await this.leer(actual).catch((e) => {
      console.error(`No se puede leer el encargo ${actual}: ${(e as Error).message}`)
      return null
    }) : null
    // El registro se escribe antes de emitir: un evento puede estar ya en la foto y aún no haberse emitido.
    for (const ev of detalle?.actividad ?? []) o.vistos.add(JSON.stringify(ev))
    this.enviar(o, 'foto', { ...this.situacion, detalle, demo: this.demo } satisfies Foto)
    const pendientes = o.espera!
    o.espera = undefined
    for (const ev of pendientes) this.novedad(o, ev)
  }

  cerrar() {
    clearInterval(this.latido)
    for (const o of this.oyentes) o.res.end()
  }

  /** Tras un reinicio, quien falló en un encargo que acabó en error sigue en error. */
  private fallidos(ultimo?: Encargo) {
    if (ultimo?.estado !== 'error') return {}
    const ultimas = new Map(ultimo.tareas.map((t) => [t.empleado, t.estado]))
    return Object.fromEntries([...ultimas].filter(([, estado]) => estado === 'error')) as Partial<Estados>
  }

  private libres() {
    return Object.fromEntries(this.ids.map((id) => [id, 'libre'])) as Estados
  }

  private novedad(o: Oyente, evento: Evento) {
    const repetido = o.vistos.delete(JSON.stringify(evento))
    this.enviar(o, repetido ? 'estados' : 'evento', { ...this.situacion, ...(!repetido && { evento }) } satisfies Novedad)
  }

  private enviar(o: Oyente, tipo: string, dato: object) {
    this.escribir(o, `event: ${tipo}\ndata: ${JSON.stringify(dato)}\n\n`)
  }

  private escribir(o: Oyente, texto: string) {
    if (o.res.destroyed) return
    o.res.write(texto)
    if (o.res.writableLength > MAX_PENDIENTE) o.res.destroy()
  }
}
