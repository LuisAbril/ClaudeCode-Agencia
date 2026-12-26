import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import { build } from 'vite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { Ejecutor, Peticion } from '../src/servidor/agente'
import { Almacen } from '../src/servidor/almacen'
import { abrirApp, type App } from '../src/servidor/http'

type Usar = (nombre: string, args: Record<string, unknown>) => Promise<unknown>
let papel: (usar: Usar, p: Peticion) => Promise<unknown>
const ejecutar: Ejecutor = async (p) => {
  const usar: Usar = (nombre, args) => p.herramientas.find((h) => h.name === nombre)!.handler(args, {})
  if (p.ficha.id === 'jefe') await papel(usar, p)
  else await usar('guardar_archivo', { ruta: 'informe.md', contenido: INFORME })
  return { texto: 'listo' }
}
const TRAMPA = '<img src=x onerror="document.title=\'roto\'"><b>hola</b>'
const INFORME = `# ${TRAMPA}
[Banco](https://banco.example@malo.example/a_(b)), http://xn--pple-43d.com.
javascript:alert(1) [x](javascript:alert(1)) data:text/html,x file:///C:/x`

let web: string
let datos: string
let navegador: Browser
let app: App
let pag: Page
let quejas: string[]
const abrir = (puerto = 0, demo = false) => abrirApp({ raiz: process.cwd(), datos, web, puerto, ejecutar, demo })

beforeAll(async () => {
  web = mkdtempSync(join(tmpdir(), 'web-'))
  await build({ configFile: false, logLevel: 'error', build: { outDir: web, emptyOutDir: true, assetsInlineLimit: 0 } })
  navegador = await chromium.launch({ channel: 'msedge', headless: true })
}, 60_000)
afterAll(async () => {
  await navegador?.close()
  rmSync(web, { recursive: true, force: true })
}, 30_000)
beforeEach(async () => {
  datos = mkdtempSync(join(tmpdir(), 'pantalla-'))
  await new Almacen(datos).guardarMarca({ nombre: TRAMPA, tema: 'x', publico: '', tono: '', redes: [], limites: '' })
  app = await abrir()
  pag = await navegador.newPage()
  pag.setDefaultTimeout(8000)
  quejas = []
  pag.on('console', (m) => { if (['error', 'warning'].includes(m.type())) quejas.push(m.text()) }).on('pageerror', (e) => quejas.push(e.message))
  await pag.goto(`http://127.0.0.1:${app.puerto}/`)
  await pag.locator('#enviar:enabled').waitFor()
})
afterEach(async () => {
  await pag.close()
  await app.cerrar()
  rmSync(datos, { recursive: true, force: true, maxRetries: 5 })
}, 30_000)
/** Otra ventana con la misma app, sin mirar su consola. */
const otraVentana = async () => {
  const otra = await navegador.newPage()
  otra.setDefaultTimeout(8000)
  await otra.goto(pag.url())
  await otra.locator('#enviar:enabled').waitFor()
  return otra
}
/** Recarga la página con algo que le impide enseñar la oficina en 3D. */
const sin3D = async (falta: string) => {
  if (falta === 'un modelo') await pag.route('**/modelos/video.glb', (r) => r.fulfill({ status: 404, body: '' }))
  else await pag.addInitScript(() => {
    const abrir = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, tipo: string, ...resto: unknown[]) {
      return tipo.startsWith('webgl') ? null : (abrir as (...a: unknown[]) => unknown).call(this, tipo, ...resto)
    } as typeof abrir
  })
  await pag.reload()
  await pag.locator('#oficina-aviso:has-text("No se puede mostrar")').waitFor()
  await pag.locator('#enviar:enabled').waitFor()
}
const rotulo = (nombre: string) => pag.locator(`.rotulo:has(strong:text-is("${nombre}"))`)
const conFoco = (id: string) => pag.waitForFunction((i) => document.activeElement!.id === i, id)
const encargar = async (texto: string) => {
  await pag.fill('#peticion', texto)
  await pag.dblclick('#enviar')
}

test('lo que escriben los agentes sale como texto y solo hay enlaces http con su dirección real', async () => {
  papel = async (usar) => {
    await usar('delegar', { empleado: 'tendencias', peticion: TRAMPA })
    await usar('terminar', { resumen: TRAMPA })
  }
  await encargar(TRAMPA)
  await pag.locator('#aprobar:enabled').waitFor()
  expect(await pag.textContent('#resumen')).toContain(TRAMPA)
  expect(await pag.textContent('#empresa')).toBe(TRAMPA)
  await pag.click('#entregas summary')
  await pag.locator('#entregas .documento a').first().waitFor()
  expect(await pag.locator('#entregas .documento a').evaluateAll((l) => l.map((a) => [(a as HTMLAnchorElement).href, a.textContent, a.getAttribute('rel'), a.getAttribute('target')]))).toEqual(
    ['https://banco.example@malo.example/a_(b)', 'http://xn--pple-43d.com/'].map((u) => [u, u, 'noopener noreferrer', '_blank']))
  expect(await pag.locator('main b, main img[src=x], #empresa *').count()).toBe(0)
  expect(await new Almacen(datos).listar()).toHaveLength(1) // el doble clic no manda dos
  expect(quejas).toEqual([])
}, 30_000)

test('Parando se ve hasta que se para de verdad, también al recargar', async () => {
  let soltar!: () => void
  papel = () => new Promise<void>((r) => { soltar = r }) // no hace caso a la cancelación
  await encargar('Uno')
  await pag.click('#parar')
  const parando = () => pag.locator('#parar:disabled:text-is("Parando…")').waitFor()
  await parando()
  await pag.reload()
  await parando()
  expect(await pag.isDisabled('#enviar')).toBe(true)
  soltar()
  await pag.locator('#reintentar:enabled').waitFor()
  expect(await pag.isVisible('#parar')).toBe(false)
  expect(await pag.textContent('#roto-motivo')).toContain('Lo paraste tú')
}, 30_000)

test('una pregunta no interrumpe a quien escribe y, si no, recibe el foco', async () => {
  let seguir!: () => void
  papel = async (usar) => {
    await new Promise<void>((r) => { seguir = r })
    await usar('preguntar', { texto: '¿A quién?' })
  }
  await encargar('Uno')
  await vi.waitFor(() => expect(seguir).toBeDefined())
  await pag.fill('#peticion', 'Otra idea')
  seguir()
  await pag.locator('#pregunta').waitFor()
  await pag.waitForTimeout(200)
  expect(await pag.evaluate(() => document.activeElement!.id)).toBe('peticion')
  expect(await pag.textContent('#alerta')).toContain('¿A quién?')
  await pag.fill('#peticion', '')
  await pag.fill('#respuesta', 'A todos')
  await pag.click('#responder')
  await pag.locator('#pregunta').waitFor({ state: 'hidden' })
  await pag.waitForTimeout(300)
  await pag.focus('#parar') // desaparece al llegar la pregunta
  seguir()
  await pag.waitForFunction(() => document.activeElement!.id === 'respuesta')
}, 30_000)

test('si se corta la conexión lo dice y vuelve sola', async () => {
  papel = async () => {}
  const { puerto } = app
  await app.cerrar()
  await pag.locator('#conexion.rota').waitFor()
  expect(await pag.isDisabled('#enviar')).toBe(true)
  app = await abrir(puerto)
  await pag.locator('#enviar:enabled').waitFor({ timeout: 15_000 })
  expect(await pag.textContent('#conexion')).toBe('')
}, 40_000)

test('una pregunta que llega con la conexión cortada recibe el foco al volver', async () => {
  let seguir!: () => void
  papel = async (usar) => {
    await new Promise<void>((r) => { seguir = r })
    await usar('preguntar', { texto: '¿A quién?' })
  }
  await encargar('Uno')
  await vi.waitFor(() => expect(seguir).toBeDefined())
  await pag.locator('#parar:enabled').waitFor()
  await pag.evaluate(() => (document.activeElement as HTMLElement).blur())
  await pag.waitForTimeout(500) // que no quede ninguna lectura pendiente de antes del corte
  app.servidor.closeAllConnections()
  await pag.locator('#conexion.rota').waitFor()
  seguir()
  await conFoco('respuesta')
}, 30_000)

test('el hueco para la pregunta se rehace si solo cambia la ventana', async () => {
  papel = (usar) => usar('preguntar', { texto: '¿A quién?' })
  await encargar('Uno')
  await conFoco('respuesta')
  const hueco = (hay: boolean) => pag.waitForFunction((h) => !!document.documentElement.style.scrollPaddingTop === h, hay)
  for (const [height, hay] of [[900, true], [700, false], [900, true]] as const) {
    await pag.setViewportSize({ width: 1280, height })
    await hueco(hay)
  }
}, 30_000)

test('sin la oficina en 3D, los nueve retratos caben sin huecos: Tomás en su fila y los demás en filas completas', async () => {
  await sin3D('no')
  for (const [width, columnas] of [[1280, 4], [400, 2]]) {
    await pag.setViewportSize({ width, height: 900 })
    const alturas = await pag.locator('.puesto').evaluateAll((l) => l.map((b) => Math.round(b.getBoundingClientRect().top)))
    const filas = [...new Set(alturas)].map((y) => alturas.filter((a) => a === y).length)
    expect(filas, String(width)).toEqual([1, ...Array(8 / columnas).fill(columnas)])
    expect(await pag.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})

test('una pregunta larga deja llegar al resto de la página y se lee entera con el teclado', async () => {
  papel = async (usar) => {
    await usar('delegar', { empleado: 'tendencias', peticion: 'x' })
    await usar('preguntar', { texto: Array.from({ length: 25 }, (_, i) => `Línea ${i + 1} de una pregunta muy larga`).join('\n') })
  }
  await encargar('Uno')
  await conFoco('respuesta')
  await pag.locator('#entregas summary').waitFor()
  for (const [width, height] of [[1280, 900], [1280, 720], [400, 850], [400, 600]]) {
    await pag.setViewportSize({ width, height })
    await pag.focus('#pregunta-texto')
    await pag.evaluate(() => { document.getElementById('pregunta-texto')!.scrollTop = 0 }) // si ya está al final, Fin mueve la página
    await pag.keyboard.press('End')
    await pag.waitForFunction(() => { const t = document.getElementById('pregunta-texto')!; return t.scrollTop + t.clientHeight >= t.scrollHeight - 2 })
    // Por larga que sea, el botón de responder se ve sin desplazar el aviso.
    expect(await pag.evaluate(() => document.getElementById('responder')!.getBoundingClientRect().bottom <= document.getElementById('pregunta')!.getBoundingClientRect().bottom), `${width}x${height}`).toBe(true)
    // Un rótulo de la oficina que pase por debajo no se pinta encima.
    expect(await pag.evaluate(() => {
      const p = document.getElementById('pregunta')!.getBoundingClientRect()
      return [...document.querySelectorAll('.rotulo')].filter((r) => {
        const c = r.getBoundingClientRect(), x = c.x + c.width / 2, y = c.y + c.height / 2
        return y > Math.max(0, p.top) && y < p.bottom && document.elementFromPoint(x, y)?.closest('.rotulo')
      }).map((r) => r.textContent)
    }), `${width}x${height}`).toEqual([])
    // Con el tabulador, lo que recibe el foco nunca queda debajo de la pregunta.
    await pag.focus('#respuesta')
    const tapados = []
    for (let i = 0; i < 45; i++) {
      await pag.keyboard.press(i < 30 ? 'Tab' : 'Shift+Tab')
      tapados.push(await pag.evaluate(() => new Promise<string>((r) => requestAnimationFrame(() => {
        const e = document.activeElement!
        if (e === document.body || e.closest('#pregunta')) return r('')
        const c = e.getBoundingClientRect()
        const p = document.getElementById('pregunta')!.getBoundingClientRect()
        const libre = Math.min(c.bottom, innerHeight) - Math.max(c.top, c.bottom > p.top ? p.bottom : 0) // lo de encima de la pregunta no lo tapa ella
        r(libre < Math.min(c.height, 20) ? `${e.id || e.textContent} (${Math.round(libre)})` : '')
      }))))
    }
    expect([width, height, tapados.filter(Boolean)]).toEqual([width, height, []])
    const alto = await pag.evaluate(() => { const p = document.getElementById('pregunta')!; return getComputedStyle(p).position === 'sticky' ? p.offsetHeight / innerHeight : 0 })
    expect(alto, `${width}x${height}`).toBeLessThan(0.66)
  }
}, 60_000)

test('un texto hostil no bloquea la página', async () => {
  papel = async (usar) => {
    await usar('delegar', { empleado: 'tendencias', peticion: 'x' })
    await usar('terminar', { resumen: 'Listo' })
  }
  await encargar('Uno')
  await pag.locator('#aprobar:enabled').waitFor()
  const [{ id }] = await new Almacen(datos).listar()
  writeFileSync(join(datos, 'encargos', id, 'entregas', 'hostil.md'), `https://a.example/${'.'.repeat(149_000)}a${')'.repeat(149_000)}`)
  await pag.reload()
  const t = Date.now()
  await pag.click('#entregas summary:has-text("hostil")')
  await pag.locator('.documento:has-text("https://a.example/")').last().waitFor()
  await pag.evaluate(() => 1)
  expect(Date.now() - t).toBeLessThan(2500)
}, 60_000)

test('los eventos que llegan antes que el equipo no dan error ni se pierden', async () => {
  let seguir!: () => void
  papel = async (usar) => {
    await new Promise<void>((r) => { seguir = r })
    await usar('delegar', { empleado: 'tendencias', peticion: 'Mira esto' })
    await usar('terminar', { resumen: 'Listo' })
  }
  await encargar('Uno')
  await vi.waitFor(() => expect(seguir).toBeDefined())
  let soltar!: () => void
  const espera = new Promise<void>((r) => { soltar = r })
  const pedido = new Promise<void>((r) => void pag.route('**/api/empleados', async (ruta) => { r(); await espera; await ruta.continue() }))
  await pag.reload()
  await pedido
  seguir()
  await vi.waitFor(async () => expect((await new Almacen(datos).listar())[0].estado).toBe('esperando_luis'))
  await pag.waitForTimeout(300)
  soltar()
  await pag.locator('#aprobar:enabled').waitFor()
  expect(await pag.textContent('#actividad')).toContain('Mira esto')
  expect(quejas).toEqual([])
}, 30_000)

test('si otra ventana responde antes, se dice y el borrador no pasa a la pregunta siguiente', async () => {
  let veces = 0
  papel = (usar) => usar('preguntar', { texto: `Pregunta ${++veces}` })
  await encargar('Uno')
  await conFoco('respuesta')
  const otra = await otraVentana()
  await pag.fill('#respuesta', 'Mi borrador')
  await otra.fill('#respuesta', 'Desde la otra')
  await otra.click('#responder')
  await pag.locator('#pregunta-texto:has-text("Pregunta 2")').waitFor()
  expect(await pag.inputValue('#respuesta')).toBe('')
  expect(await pag.locator('#conflicto').innerText()).toMatch(/otra ventana[\s\S]*Mi borrador/)
  await pag.click('#cerrar-conflicto')
  expect(await pag.isVisible('#conflicto')).toBe(false)

  // Enviada, pero rechazada porque la otra llegó antes.
  await pag.route('**/responder', async (ruta) => {
    await otra.fill('#respuesta', 'Otra vez antes')
    await otra.click('#responder')
    await otra.locator('#pregunta-texto:has-text("Pregunta 3")').waitFor()
    await ruta.fulfill({ status: 409, contentType: 'application/json', body: '{"error":"No se puede responder"}' })
  })
  await pag.fill('#respuesta', 'Llego tarde')
  await pag.click('#responder')
  await pag.locator('#conflicto:has-text("Llego tarde")').waitFor()
  await pag.locator('#pregunta-texto:has-text("Pregunta 3")').waitFor()
  expect(await pag.inputValue('#respuesta')).toBe('')
  await otra.close()
}, 40_000)

test('un borrador sigue ahí al mirar otro encargo y volver', async () => {
  let veces = 0
  papel = (usar) => usar('preguntar', { texto: `Pregunta ${++veces}` })
  await encargar('Uno')
  await conFoco('respuesta')
  await encargar('Dos')
  await pag.locator('#pregunta-texto:has-text("Pregunta 2")').waitFor()
  await pag.fill('#respuesta', 'Para la dos')
  await pag.click('#encargos button:has-text("Uno")')
  await pag.locator('#pregunta-texto:has-text("Pregunta 1")').waitFor()
  expect(await pag.inputValue('#respuesta')).toBe('')
  await pag.click('#volver')
  expect(await pag.inputValue('#respuesta')).toBe('Para la dos')
  expect(await pag.isVisible('#conflicto')).toBe(false)
}, 30_000)

test('si otra ventana oculta lo que tenía el foco, pasa al resultado, y la conversación no se rehace', async () => {
  papel = (usar) => usar('terminar', { resumen: 'Listo' })
  await encargar('Uno')
  await pag.click('#pedir-cambios')
  await pag.fill('#cambios', 'Más corto')
  await pag.click('#enviar-cambios')
  await pag.locator('#conversacion').waitFor()
  await pag.locator('#aprobar:enabled').waitFor()
  await pag.waitForTimeout(300)
  await pag.evaluate(() => { document.querySelector('#mensajes li')!.id = 'el-mismo' })
  await pag.focus('#aprobar')
  const otra = await otraVentana()
  await otra.click('#aprobar')
  await pag.locator('#resultado-estado:has-text("Aprobado")').waitFor()
  await conFoco('resultado-titulo')
  expect(await pag.locator('#el-mismo').count()).toBe(1)
  await otra.close()
}, 30_000)

test('la ficha se lee al abrirla y un guardado viejo se rechaza sin perder lo escrito', async () => {
  const otra = await otraVentana()
  const cambiar = async (limites: string) => {
    await otra.click('#abrir-marca')
    await otra.fill('#m-limites', limites)
    await otra.click('#guardar-marca')
    await otra.locator('#marca').waitFor({ state: 'hidden' })
  }
  await cambiar('Sin política')
  await pag.click('#abrir-marca')
  await pag.locator('#marca[open]').waitFor()
  expect(await pag.inputValue('#m-limites')).toBe('Sin política')
  await cambiar('Sin política ni religión')
  await pag.fill('#m-tono', 'Muy serio')
  await pag.click('#guardar-marca')
  await pag.locator('#error-marca:has-text("otra ventana")').waitFor()
  expect(await pag.inputValue('#m-tono')).toBe('Muy serio')
  expect(await new Almacen(datos).leerMarca()).toMatchObject({ limites: 'Sin política ni religión', tono: '' })
  await pag.click('#cerrar-marca')
  await pag.click('#abrir-marca')
  await pag.locator('#marca[open]').waitFor()
  expect(await pag.inputValue('#m-limites')).toBe('Sin política ni religión')
  await otra.close()
}, 30_000)

test('un encargo cuyo final no se guardó ofrece Reintentar', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const guardar = Almacen.prototype.guardar
  const disco = vi.spyOn(Almacen.prototype, 'guardar').mockImplementation(function (this: Almacen, e) {
    return e.estado === 'en_curso' ? guardar.call(this, e) : Promise.reject(new Error('No se puede guardar'))
  })
  papel = (usar) => usar('terminar', { resumen: 'Listo' })
  await encargar('Uno')
  await pag.locator('#reintentar:enabled').waitFor()
  expect(await pag.textContent('#resultado-estado')).toBe('Con error')
  disco.mockRestore()
  await pag.click('#reintentar')
  await pag.locator('#aprobar:enabled').waitFor()
  vi.restoreAllMocks()
}, 30_000)

test('la demostración no dice que gaste del plan', async () => {
  await pag.locator('#encargo-nota:has-text("gasta de tu plan")').waitFor()
  await app.cerrar()
  app = await abrir(0, true)
  await pag.goto(`http://127.0.0.1:${app.puerto}/`)
  await pag.locator('#enviar:enabled').waitFor()
  await pag.locator('#encargo-nota:has-text("demostración")').waitFor()
  expect(await pag.locator('main').innerText()).not.toMatch(/Cada encargo gasta|vuelve a usar tu plan/)
}, 30_000)

test('la oficina en 3D enseña lo mismo que la lista: quién trabaja, quién falla y por qué', async () => {
  await pag.setViewportSize({ width: 1280, height: 2000 }) // fuera de la vista no se dibuja
  let seguir!: () => void
  papel = async (usar) => {
    await usar('delegar', { empleado: 'tendencias', peticion: 'Mira esto' })
    await new Promise<void>((r) => { seguir = r })
    throw new Error('Se acabó la tinta')
  }
  await rotulo('Tomás').waitFor()
  expect(await pag.locator('.rotulo').count()).toBe(9)
  await encargar('Uno')
  await pag.locator('.rotulo[data-estado=trabajando]:has-text("Tomás")').waitFor()
  await vi.waitFor(() => expect(seguir).toBeDefined())
  seguir()
  await pag.locator('.rotulo[data-estado=error]:has-text("Tomás"):has-text("Con error")').waitFor()
  await pag.locator('.puesto:has-text("Tomás"):has-text("Se acabó la tinta")').waitFor()
  // Al recargar, cada uno está ya como está.
  await pag.reload()
  await pag.locator('.rotulo[data-estado=error]:has-text("Tomás"):has-text("Se acabó la tinta")').waitFor()
  await rotulo('Olga').click()
  expect(await pag.textContent('#ficha-nombre')).toBe('Olga Puente')
  await pag.locator('.puesto:has-text("Vera")').focus()
  await pag.locator('.rotulo.senalado:has-text("Vera")').waitFor()
  expect(quejas).toEqual([])
}, 40_000)

test('la rueda mueve la página hasta que se toca la oficina, y sus botones la acercan y la devuelven entera', async () => {
  await pag.setViewportSize({ width: 1000, height: 600 })
  await rotulo('Tomás').waitFor()
  await pag.waitForTimeout(500)
  const donde = () => pag.evaluate(() => scrollY)
  const sitio = () => rotulo('Nico').getAttribute('style')
  const { x, y } = (await pag.locator('.escena').boundingBox())!
  await pag.mouse.move(x + 40, y + 40)
  const entera = await sitio()
  await pag.mouse.wheel(0, 100)
  await vi.waitFor(async () => expect(await donde()).toBeGreaterThan(50))
  await pag.evaluate(() => scrollTo(0, 0))
  await pag.waitForTimeout(200)
  expect(await sitio()).toBe(entera)
  await pag.mouse.click(x + 40, y + 40)
  await pag.mouse.wheel(0, -300)
  await vi.waitFor(async () => expect(await sitio()).not.toBe(entera))
  expect(await donde()).toBe(0)
  await pag.click('button:text-is("Ver todo")')
  await vi.waitFor(async () => expect(await sitio()).toBe(entera), 5000)
  await pag.click('[aria-label=Acercar]')
  await vi.waitFor(async () => expect(await sitio()).not.toBe(entera))
}, 40_000)

test.each(['WebGL', 'un modelo'])('sin %s vuelven los retratos, se dice y la app sigue', async (falta) => {
  papel = (usar) => usar('terminar', { resumen: 'Listo' })
  await sin3D(falta)
  expect(await pag.isVisible('#escena')).toBe(false)
  expect(await pag.locator('.puesto svg').first().boundingBox().then((c) => c!.height)).toBeGreaterThan(60)
  await encargar('Uno')
  await pag.locator('#aprobar:enabled').waitFor()
}, 30_000)

test('tras reiniciar la app, quien falló sigue en error y se ve por qué', async () => {
  papel = async (usar) => {
    await usar('delegar', { empleado: 'video', peticion: 'x' })
    throw new Error('Se acabó la tinta')
  }
  await encargar('Uno')
  await pag.locator('#reintentar:enabled').waitFor()
  const almacen = new Almacen(datos)
  const [e] = await almacen.listar()
  await app.cerrar()
  Object.assign(e.tareas[0], { estado: 'error', error: 'Falta un clip' })
  await almacen.guardar(e)
  app = await abrir()
  await pag.goto(`http://127.0.0.1:${app.puerto}/`)
  await pag.locator('.puesto:has-text("Nico"):has-text("Falta un clip")').waitFor()
  await pag.locator('.rotulo[data-estado=error]:has-text("Nico")').waitFor()
}, 30_000)

test('si la tarjeta gráfica se cae, vuelven los retratos', async () => {
  papel = (usar) => usar('terminar', { resumen: 'Listo' })
  await rotulo('Tomás').waitFor()
  await pag.evaluate(() => document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext())
  await pag.locator('#oficina-aviso:has-text("se ha cerrado")').waitFor()
  expect(await pag.locator('canvas').count()).toBe(0)
  await encargar('Uno')
  await pag.locator('#aprobar:enabled').waitFor()
}, 30_000)

test('con movimiento reducido nadie anda: cada uno aparece donde le toca', async () => {
  await pag.setViewportSize({ width: 1280, height: 2000 }) // fuera de la vista no se dibuja
  await pag.emulateMedia({ reducedMotion: 'reduce' })
  papel = async (usar) => {
    await usar('delegar', { empleado: 'tendencias', peticion: 'Mira esto' })
    await usar('terminar', { resumen: 'Listo' })
  }
  await rotulo('Inés').waitFor()
  await encargar('Uno')
  await pag.locator('.rotulo[data-estado=esperando]').waitFor()
  // Aun sin paseo, se ve quién ha entregado.
  await pag.locator('.rotulo[data-estado=entregando]:has-text("Inés")').waitFor()
  await pag.locator('.rotulo[data-estado=libre]:has-text("Inés")').waitFor()
}, 30_000)

test('al pedir menos movimiento a media entrega, el paseo se corta', async () => {
  await pag.setViewportSize({ width: 1280, height: 2000 }) // fuera de la vista no se dibuja
  papel = async (usar) => {
    await usar('delegar', { empleado: 'video', peticion: 'Mira esto' })
    await usar('terminar', { resumen: 'Listo' })
  }
  await rotulo('Nico').waitFor()
  const sitio = () => rotulo('Nico').getAttribute('style')
  const enCasa = await sitio()
  await encargar('Uno')
  await pag.locator('.rotulo[data-estado=entregando]').waitFor()
  await vi.waitFor(async () => expect(await sitio()).not.toBe(enCasa), 5000)
  await pag.emulateMedia({ reducedMotion: 'reduce' })
  await pag.locator('.rotulo[data-estado=libre]:has-text("Nico")').waitFor({ timeout: 6000 })
}, 30_000)

test.each([1280, 820])('a %s, tras pulsar a cualquiera la rueda acerca la oficina, y en el tope la página no salta', async (width) => {
  await pag.setViewportSize({ width, height: 700 })
  await rotulo('Tomás').waitFor()
  await pag.waitForTimeout(500)
  const donde = () => pag.evaluate(() => scrollY)
  const lejos = () => pag.evaluate(() => { const c = [...document.querySelectorAll('.rotulo:not(.fuera)')].map((r) => r.getBoundingClientRect().x); return Math.max(...c) - Math.min(...c) })
  for (const nombre of ['Tomás', 'Vera', 'Nico', 'Leo', 'Inés', 'Cala', 'Marta', 'Olga', 'Hugo']) {
    const antes = await lejos()
    await rotulo(nombre).scrollIntoViewIfNeeded()
    const y = await donde()
    // En estrecho, pulsar a alguien baja hasta su ficha: ahí se toca el suelo.
    if (width > 900) await rotulo(nombre).click()
    else {
      await pag.locator('.escena').click({ position: { x: 20, y: 60 } })
      await rotulo(nombre).hover()
    }
    await pag.mouse.wheel(0, -300)
    await vi.waitFor(async () => expect(await lejos(), nombre).not.toBeCloseTo(antes, 0))
    // Al alejar de un tirón, lo que sobra del gesto no mueve la página…
    for (let i = 0; i < 8; i++) await pag.mouse.wheel(0, 300)
    await pag.waitForTimeout(450)
    expect(await donde(), nombre).toBe(y)
  }
  // …pero el gesto siguiente sí.
  await pag.evaluate(() => scrollTo(0, 0))
  await pag.mouse.wheel(0, 300)
  await vi.waitFor(async () => expect(await donde()).toBeGreaterThan(100))
}, 60_000)

test('en una ventana estrecha, pulsar a alguien con el ratón enseña su ficha', async () => {
  await pag.setViewportSize({ width: 820, height: 550 })
  await rotulo('Nico').waitFor()
  await pag.waitForTimeout(500)
  await rotulo('Nico').click()
  await vi.waitFor(async () => expect(await pag.evaluate(() => document.getElementById('ficha')!.getBoundingClientRect().top)).toBeLessThan(450))
  expect(await pag.locator('#ficha').textContent()).toContain('Nico')
}, 30_000)

test('un pellizco que empieza en un rótulo acerca la oficina, no la página', async () => {
  const movil = await navegador.newContext({ viewport: { width: 400, height: 850 }, hasTouch: true, isMobile: true })
  const p = await movil.newPage()
  await p.goto(pag.url())
  const nombre = p.locator('.rotulo:has(strong:text-is("Tomás"))')
  await nombre.waitFor()
  await p.waitForTimeout(500)
  const c = (await nombre.boundingBox())!
  const [x, y] = [c.x + c.width / 2, c.y + c.height / 2]
  const antes = await p.locator('.rotulo:has(strong:text-is("Nico"))').getAttribute('style')
  const cdp = await movil.newCDPSession(p)
  const tocar = (type: 'touchStart' | 'touchMove' | 'touchEnd', abierto: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x - abierto, y, id: 0 }, { x: x + abierto, y, id: 1 }] })
  await tocar('touchStart', 8)
  for (let i = 1; i <= 10; i++) await tocar('touchMove', 8 + i * 8)
  await tocar('touchEnd', 0)
  await vi.waitFor(async () => expect(await p.locator('.rotulo:has(strong:text-is("Nico"))').getAttribute('style')).not.toBe(antes))
  expect(await p.evaluate(() => [visualViewport!.scale, scrollY])).toEqual([1, 0])
  await movil.close()
}, 30_000)

test('si algo falla al dibujar, la oficina se cierra y vuelven los retratos', async () => {
  await rotulo('Tomás').waitFor()
  await pag.evaluate(() => { WebGL2RenderingContext.prototype.drawElements = () => { throw new Error('No se puede dibujar') } })
  await pag.locator('#oficina-aviso:has-text("se ha cerrado")').waitFor()
  expect(await pag.locator('canvas').count()).toBe(0)
}, 30_000)

test('un modelo que no termina de llegar no deja la oficina preparándose para siempre', async () => {
  await pag.clock.install()
  await pag.route('**/modelos/video.glb', () => {}) // nunca contesta
  await pag.reload()
  await pag.locator('#oficina-aviso:has-text("Preparando")').waitFor()
  await pag.waitForTimeout(500)
  await pag.clock.fastForward(31_000)
  await pag.locator('#oficina-aviso:has-text("No se puede mostrar")').waitFor()
}, 30_000)
