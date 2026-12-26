import { setTimeout as esperar } from 'node:timers/promises'
import type { IdEmpleado } from '../compartido/tipos'
import type { Ejecutor } from './agente'
import { arrancar } from './arranque'

type Usar = (herramienta: string, args: Record<string, unknown>) => Promise<string>
interface Escenario {
  usar: Usar
  prompt: string
  pausa: (segundos: number) => Promise<unknown>
}

const PREGUNTA = 'Antes de seguir: ¿lo enfocamos a gente que empieza con sus primeras plantas o a quien ya tiene muchas en casa?'
const RESUMEN = `Listo. Es una demostración: el contenido es siempre el mismo, pidas lo que pidas.

- Informe de Inés con sus fuentes.
- Ideas y ganchos de Cala.
- Carrusel de 3 láminas de Leo. Se lo devolví una vez porque la portada no decía qué ibas a aprender.
- Vídeo vertical de Nico. El primer intento falló: Hugo comprobó que la herramienta funciona y que faltaba un clip.

Revísalo y dime si lo apruebas o qué cambiarías.`
const ESTILO = { fondo: '#fbeed6', tinta: '#2b1233', acento: '#e0685f' }
const laminas = (portada: string) => [
  { titulo: portada, texto: 'Tres señales que tu planta te da antes de ponerse mustia.' },
  { titulo: 'Mete el dedo', texto: 'Si los dos primeros centímetros de tierra están secos, toca regar.' },
  { titulo: 'Levanta la maceta', texto: 'Si pesa poco, le falta agua. Si pesa mucho, espera.' },
]

/** Lo que haría cada uno, con sus herramientas de verdad. */
const PAPELES: Partial<Record<IdEmpleado, (e: Escenario) => Promise<unknown>>> = {
  async jefe({ usar, prompt, pausa }) {
    const hecha = (id: IdEmpleado) => new RegExp(`^- t\\d+ \\| ${id} \\| hecha`, 'm').test(prompt)
    const intentada = (id: IdEmpleado) => prompt.includes(` | ${id} | `)
    const delegar = async (empleado: IdEmpleado, peticion: string) => {
      await pausa(1.5)
      return usar('delegar', { empleado, peticion })
    }
    await pausa(1)
    if (!hecha('tendencias')) await delegar('tendencias', 'Busca qué se está contando ahora sobre regar plantas en casa. Quiero tres tendencias con su enlace.')
    if (!prompt.includes('<usuario>')) return usar('preguntar', { texto: PREGUNTA })
    if (!hecha('ideas')) await delegar('ideas', 'Con el informe de Inés, dame tres ganchos para un carrusel y un vídeo corto.')
    if (!hecha('carruseles')) {
      const tarea = /Tarea (t\d+)/.exec(await delegar('carruseles', 'Haz un carrusel de 3 láminas sobre cuándo regar, con la primera idea de Cala.'))![1]
      await pausa(2)
      await usar('devolver', { tarea, motivo: 'La portada no dice qué voy a aprender. Cambia el título por uno que prometa algo concreto.' })
    }
    if (!hecha('video')) {
      if (intentada('video') && !hecha('tecnico')) await delegar('tecnico', 'El vídeo ha fallado al buscar clip-riego.mp4. No sé si el problema es el archivo o la herramienta: averígualo y dime cómo seguir.')
      await delegar('video', intentada('video')
        ? 'Repite el vídeo sin el clip que faltaba: solo con textos.'
        : 'Monta un vídeo vertical de tres escenas con el clip del riego y los textos del carrusel.')
    }
    if (prompt.includes('Es una demostración')) await delegar('manager', 'El usuario ha pedido cambios. Recógelos en una nota de cambios.')
    await pausa(1.5)
    return usar('terminar', { resumen: RESUMEN })
  },
  async tendencias({ usar, pausa }) {
    await pausa(2.5)
    await usar('guardar_archivo', { ruta: 'informe.md', contenido: `# Regar plantas en casa: tres tendencias

Informe de ejemplo. Los enlaces llevan a páginas de prueba.

## 1. Regar menos y mirar más
La gente pregunta cuándo regar, no cuánto. https://example.com/riego?tema=cuando

## 2. El truco del dedo
Vídeos de menos de 15 segundos con una sola prueba. https://example.org/dedo

## 3. Macetas con reserva de agua
Interesa a quien viaja. Pocas fuentes: tómalo con cuidado.
` })
  },
  async ideas({ usar, pausa }) {
    await pausa(2)
    await usar('guardar_archivo', { ruta: 'ideas.md', contenido: '# Tres ganchos\n\n- Tu planta no tiene sed: tiene miedo a tu regadera.\n- Riego solo cuando la maceta me lo dice.\n- El dedo que salvó mi ficus.\n' })
    await usar('guardar_archivo', { ruta: 'tablero.html', contenido: '<!doctype html><title>Tablero</title><p>Los HTML se descargan: nunca se abren dentro de la app.</p>' })
  },
  async carruseles({ usar, prompt, pausa }) {
    await pausa(2)
    await usar('crear_carrusel', { laminas: laminas(prompt.includes('<correccion>') ? 'Aprende a regar en 3 gestos' : 'Tus plantas'), estilo: ESTILO, destino: 'carrusel-riego' })
  },
  async video({ usar, prompt, pausa }) {
    await pausa(3)
    const medio = prompt.includes('sin el clip') ? undefined : 'clip-riego.mp4'
    await usar('crear_video', {
      escenas: ['¿Riego hoy o no?', 'Mete el dedo en la tierra', 'Si sale seco, riega'].map((texto, i) => ({ texto, segundos: 2.5, ...(!i && medio && { medio }) })),
      voz: 'ninguna', destino: 'video.mp4',
    })
  },
  async tecnico({ usar, pausa }) {
    await pausa(3)
    await usar('guardar_archivo', { ruta: 'diagnostico.md', contenido: `# Por qué falló el vídeo

- Qué pasa: crear_video se paró al buscar clip-riego.mp4.
- Causa: ese clip no está en tu material. La herramienta funciona bien.
- Arreglo: montar el vídeo solo con textos, o añadir el clip en "Tu material" y pedir cambios.

No he conectado ni activado nada.
` })
  },
  async manager({ usar, pausa }) {
    await pausa(3)
    await usar('guardar_archivo', { ruta: 'cambios.md', contenido: '# Nota de cambios\n\nCambios pedidos: anotados. En una demostración no se rehace el contenido.\n' })
  },
}

/** Sustituye a Claude por un guion fijo. `ritmo` 0 va sin pausas. */
export const ejecutorDemo = (ritmo = 1): Ejecutor => async ({ ficha, prompt, herramientas, senal }) => {
  const papel = PAPELES[ficha.id]
  if (!papel) throw new Error(`${ficha.nombre} no sale en la demostración`)
  await papel({
    prompt,
    pausa: (segundos) => esperar(segundos * 1000 * ritmo, undefined, { signal: senal }),
    async usar(nombre, args) {
      const r = await herramientas.find((h) => h.name === nombre)!.handler(args, {})
      const { text } = r.content[0] as { text: string }
      if (r.isError) throw new Error(text)
      return text
    },
  })
  return { texto: 'Hecho.' }
}

/** Lo que abre npm run demo. Otra carpeta de datos y otro puerto: no toca los encargos de verdad. */
export const empezar = () => arrancar({ datos: 'datos-demo', web: 'dist/demo', puerto: 4811, ejecutar: ejecutorDemo(), demo: true })
