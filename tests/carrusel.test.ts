import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as fsp from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { crearCarrusel } from '../src/servidor/carrusel'

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, rename: vi.fn(real.rename) }
})
vi.setConfig({ testTimeout: 30_000 })

const estilo = { fondo: '#ffffff', tinta: '#111111', acento: '#d02020' }
const lamina = (titulo: string, texto = 'Un texto corto.') => ({ titulo, texto })
const abrirDeVerdad = chromium.launch.bind(chromium)

let carpeta: string
let navegadores: Browser[]
/** Se ejecuta en la página cuando las láminas ya están puestas, antes de la primera captura. */
let alPintar: ((p: Page) => Promise<unknown>) | undefined

beforeEach(() => {
  carpeta = mkdtempSync(join(tmpdir(), 'carrusel-'))
  navegadores = []
  alPintar = undefined
  vi.spyOn(chromium, 'launch').mockImplementation(async (opciones) => {
    const navegador = await abrirDeVerdad(opciones)
    navegadores.push(navegador)
    const nuevaPagina = navegador.newPage.bind(navegador)
    navegador.newPage = async (o) => {
      const pagina = await nuevaPagina(o)
      const evaluar = pagina.evaluate.bind(pagina) as (...a: unknown[]) => Promise<unknown>
      pagina.evaluate = (async (...a: unknown[]) => {
        const r = await evaluar(...a)
        pagina.evaluate = evaluar as Page['evaluate']
        await alPintar?.(pagina)
        return r
      }) as Page['evaluate']
      return pagina
    }
    return navegador
  })
})
afterEach(() => {
  expect(navegadores.filter((n) => n.isConnected())).toEqual([]) // se cierra siempre, también si falla
  vi.restoreAllMocks()
  rmSync(carpeta, { recursive: true, force: true })
})

/** Ancho y alto según la cabecera del PNG. */
const medidas = (archivo: string) => {
  const b = readFileSync(archivo)
  expect(b.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}
const contenido = () => Object.fromEntries(readdirSync(carpeta).sort().map((n) => [n, readFileSync(join(carpeta, n)).toString('base64')]))

test('3 láminas dan 3 PNG de 1080 x 1350, con el texto tal cual y sin que nada salga a la red', async () => {
  const visitas: string[] = []
  const servidor = createServer((q, r) => { visitas.push(q.url!); r.end('x') })
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
  const laminas = [
    lamina('<script>alert(1)</script>', `<img src="${url}/img">`),
    lamina('Añade pingüinos ¿ya?', 'Él dijo: "¡Sí!" y «no» & \'quizá\' 🎉👩‍🍳'),
    lamina('Fin', ''),
  ]
  let vistos: unknown
  let archivo = ''
  let etiquetas = -1
  alPintar = async (p) => {
    vistos = await p.locator('section').evaluateAll((ss) => ss.map((s) => ({ titulo: s.querySelector('h1')!.textContent, texto: s.querySelector('p')!.textContent })))
    etiquetas = await p.locator('section script, section img').count()
    // Aunque algo se colara en la página, no podría pedir nada.
    archivo = await p.evaluate(async ([red, local]) => {
      const marco = document.createElement('iframe')
      marco.src = `${red}/marco`
      const imagen = new Image()
      imagen.src = `${red}/imagen`
      document.body.append(marco, imagen)
      await fetch(`${red}/fetch`).catch(() => {})
      const leido = await fetch(local).then((r) => r.text()).catch(() => 'bloqueado')
      marco.remove()
      imagen.remove()
      return leido
    }, [url, 'file:///C:/Windows/win.ini'])
  }
  try {
    const rutas = await crearCarrusel(laminas, estilo, carpeta)
    expect(rutas).toEqual(['lamina-01.png', 'lamina-02.png', 'lamina-03.png'].map((n) => join(carpeta, n)))
    expect(rutas.map(medidas)).toEqual([[1080, 1350], [1080, 1350], [1080, 1350]])
    expect(readdirSync(carpeta)).toHaveLength(3) // sin temporales
    expect(vistos).toEqual(laminas)
    expect(etiquetas).toBe(0)
    expect(archivo).toBe('bloqueado')
    expect(visitas).toEqual([])
  } finally {
    servidor.close()
  }
})

test('los datos que no valen se rechazan sin abrir el navegador', async () => {
  const casos: [Parameters<typeof crearCarrusel>[0], Partial<typeof estilo>, RegExp][] = [
    [[], {}, /entre 1 y 20 láminas/],
    [Array(21).fill(lamina('A')), {}, /entre 1 y 20 láminas/],
    [[lamina('A'), lamina(' \u200b')], {}, /La lámina 2 no tiene título/],
    [[lamina(' \n ')], {}, /La lámina 1 no tiene título/],
    [[lamina('A'), lamina('a' + '\u0301'.repeat(5))], {}, /La lámina 2 .*signos/],
    [[lamina('A', 'e' + '\u0323\u0301'.repeat(3))], {}, /La lámina 1 .*signos/],
    [[lamina('A'), lamina('palabra '.repeat(20))], {}, /^La lámina 2 tiene demasiado texto$/],
    [[lamina('A', 'palabra '.repeat(60))], {}, /^La lámina 1 tiene demasiado texto$/],
    ...['red', '#fff', 'url(http://a.es)', '#ffffff;x', '#ffffff\n'].map((fondo) =>
      [[lamina('A')], { fondo }, /fondo.*#rrggbb/] as [ReturnType<typeof lamina>[], object, RegExp]),
    [[lamina('A')], { tinta: '#bbbbbb' }, /contraste/],
    [[lamina('A')], { acento: '#FFFFFF' }, /acento.*distinto/],
  ]
  for (const [laminas, cambio, error] of casos) {
    await expect(crearCarrusel(laminas, { ...estilo, ...cambio }, carpeta)).rejects.toThrow(error)
  }
  expect(chromium.launch).not.toHaveBeenCalled()
  expect(readdirSync(carpeta)).toEqual([])
})

test('rehacer con menos láminas quita las que sobran y nada más; un error deja el carrusel anterior intacto', async () => {
  for (const n of ['laminas.md', 'lamina-1.png', 'otra.png', 'lamina-03.png', 'lamina-04.png']) writeFileSync(join(carpeta, n), n)
  await crearCarrusel([lamina('Uno'), lamina('Dos')], estilo, carpeta)
  const antes = contenido()
  expect(Object.keys(antes)).toEqual(['lamina-01.png', 'lamina-02.png', 'lamina-1.png', 'laminas.md', 'otra.png'])

  // Dentro de los límites de longitud, pero no cabe: una palabra larguísima y demasiadas líneas.
  await expect(crearCarrusel([lamina('Uno'), lamina('W'.repeat(55))], estilo, carpeta)).rejects.toThrow(/^La lámina 2 tiene demasiado texto$/)
  await expect(crearCarrusel([lamina('Uno', 'W'.repeat(100)), lamina('Dos')], estilo, carpeta)).rejects.toThrow(/^La lámina 1 tiene demasiado texto$/)
  await expect(crearCarrusel([lamina('Uno'), lamina('Dos', 'a\n'.repeat(80))], estilo, carpeta)).rejects.toThrow(/^La lámina 2 tiene demasiado texto$/)
  expect(contenido()).toEqual(antes)

  // El disco falla a mitad de la sustitución.
  let falla = true
  const ruta = (n: string) => {
    const aMedias = n === 'lamina-02.png' && existsSync(join(carpeta, 'lamina-01.png')) && !existsSync(join(carpeta, n))
    if (falla && aMedias) {
      falla = false
      throw new Error('Ruta no permitida')
    }
    return join(carpeta, n)
  }
  await expect(crearCarrusel([lamina('Otro'), lamina('Más')], estilo, carpeta, { ruta })).rejects.toThrow('Ruta no permitida')
  expect(falla).toBe(false)
  expect(contenido()).toEqual(antes)
})

test('un texto en blanco cuenta como vacío, y los acentos sueltos y los emoji valen', async () => {
  const laminas = [lamina('Uno', '   '), lamina('Dos', ' \n\n '), lamina('Pingüino'.normalize('NFD'), 'e\u0323\u0302\u0301 1️⃣ ❤️ 👩🏽‍🍳')]
  expect(await crearCarrusel(laminas, estilo, carpeta)).toHaveLength(3)
})

test('si no se puede recuperar una lámina anterior, lo dice', async () => {
  await crearCarrusel([lamina('Uno'), lamina('Dos')], estilo, carpeta)
  const antes = contenido()
  const ruta = (n: string) => {
    if (n === 'lamina-02.png' && existsSync(join(carpeta, 'lamina-01.png')) && !existsSync(join(carpeta, n))) throw new Error('Disco roto')
    return join(carpeta, n)
  }
  const error: Error = await crearCarrusel([lamina('Otro'), lamina('Más')], estilo, carpeta, { ruta }).then(() => { throw new Error('no ha fallado') }, (e) => e)
  expect(error.message).toMatch(/Disco roto.*lamina-02\.png\.[0-9a-f-]{36}\.old/)
  expect(error.message).not.toContain('lamina-01')
  expect(error.cause).toMatchObject({ message: 'Disco roto' })
  expect(existsSync(join(carpeta, 'lamina-02.png'))).toBe(false)
})

const vieja = '01234567-89ab-cdef-0123-456789abcdef'
test.each([
  ['un cierre brusco al poner las nuevas', ['lamina-01.png', `lamina-01.png.${vieja}.old`, `lamina-02.png.${vieja}.old`, `lamina-02.png.${vieja}.tmp`]],
  ['un carrusel más corto ya terminado', ['lamina-01.png', `lamina-01.png.${vieja}.old`, `lamina-02.png.${vieja}.old`]],
])('restos de %s: un intento cancelado no los toca y uno bueno los quita', async (_, restos) => {
  const ajenos = ['lamina-01.png.tmp', 'otra.png.old', `foto-01.png.${vieja}.tmp`, `lamina-1.png.${vieja}.old`]
  for (const n of [...restos, ...ajenos]) writeFileSync(join(carpeta, n), n)
  const antes = contenido()
  const control = new AbortController()
  const cancelar = (n: string) => {
    if (n.startsWith('lamina-02.png.') && n.endsWith('.tmp')) control.abort()
    return join(carpeta, n)
  }
  const nuevas = [lamina('Uno'), lamina('Dos')]
  await expect(crearCarrusel(nuevas, estilo, carpeta, { senal: control.signal, ruta: cancelar })).rejects.toThrow('El trabajo se ha cancelado')
  expect(contenido()).toEqual(antes)

  // Un resto que no se deja borrar no estropea un carrusel ya terminado.
  const terco = `lamina-01.png.${vieja}.old`
  const ruta = (n: string) => {
    if (n === terco) throw new Error('Ruta no permitida')
    return join(carpeta, n)
  }
  await crearCarrusel(nuevas, estilo, carpeta, { ruta })
  expect(readdirSync(carpeta).sort()).toEqual(['lamina-01.png', 'lamina-02.png', terco, ...ajenos].sort())
  await crearCarrusel(nuevas, estilo, carpeta)
  expect(readdirSync(carpeta).sort()).toEqual(['lamina-01.png', 'lamina-02.png', ...ajenos].sort())
  for (const n of ['lamina-01.png', 'lamina-02.png']) expect(medidas(join(carpeta, n))).toEqual([1080, 1350])
})

test.each([1, 2])('al cancelar mientras se escribe la lámina %i, el carrusel anterior queda intacto', async (cual) => {
  writeFileSync(join(carpeta, 'lamina-01.png'), 'anterior')
  const control = new AbortController()
  const pedidas: string[] = []
  const ruta = (n: string) => {
    pedidas.push(n)
    if (n.startsWith(`lamina-0${cual}.png.`)) control.abort()
    return join(carpeta, n)
  }
  await expect(crearCarrusel([lamina('Uno'), lamina('Dos')], estilo, carpeta, { senal: control.signal, ruta })).rejects.toThrow('El trabajo se ha cancelado')
  expect(readdirSync(carpeta)).toEqual(['lamina-01.png'])
  expect(readFileSync(join(carpeta, 'lamina-01.png'), 'utf8')).toBe('anterior')
  expect(pedidas.some((n) => n.endsWith('.old'))).toBe(false)
})

test('solo pide cerrar las láminas si el disco dice que están en uso', async () => {
  const con = (code: string) => crearCarrusel([lamina('Uno')], estilo, carpeta, {
    ruta: (n) => {
      if (n.endsWith('.tmp')) throw Object.assign(new Error('fallo'), { code })
      return join(carpeta, n)
    },
  })
  await expect(con('EACCES')).rejects.toThrow(/EACCES.*cierra las que tengas abiertas/)
  await expect(con('ENOSPC')).rejects.toThrow(/^No se pueden guardar las láminas \(ENOSPC\)$/)
})

test('si Edge se cae a mitad del dibujo, lo dice en español', async () => {
  alPintar = () => navegadores[0].close()
  const error: Error = await crearCarrusel([lamina('Uno')], estilo, carpeta).then(() => { throw new Error('no ha fallado') }, (e) => e)
  expect(error.message).toMatch(/^Microsoft Edge ha fallado/)
  expect(error.cause).toBeInstanceOf(Error)
})

test('lo que las skills permiten cabe siempre, aunque las palabras sean largas', async () => {
  const titulo = 'Responsabilidades internacionalizadas ya' // 40
  const texto = 'Desafortunadamente, la internacionalización exige responsabilidades extraordinarias. '.repeat(3).slice(0, 180)
  expect(await crearCarrusel([lamina(titulo, texto), lamina(titulo, texto)], estilo, carpeta)).toHaveLength(2)
})

test('al cancelar durante el dibujo, el navegador se cierra y no se escribe nada', async () => {
  const control = new AbortController()
  alPintar = async () => control.abort()
  await expect(crearCarrusel([lamina('Uno')], estilo, carpeta, { senal: control.signal })).rejects.toThrow('El trabajo se ha cancelado')
  expect(readdirSync(carpeta)).toEqual([])
})

test('si el dibujo se alarga demasiado, se corta con un mensaje claro', async () => {
  const limite = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limite.signal)
  alPintar = async () => limite.abort()
  await expect(crearCarrusel([lamina('Uno')], estilo, carpeta)).rejects.toThrow(/ha tardado demasiado/)
  expect(readdirSync(carpeta)).toEqual([])
})

test('si falta Edge, lo dice en español', async () => {
  vi.mocked(chromium.launch).mockRejectedValue(new Error("browserType.launch: Chromium distribution 'msedge' is not found at C:\\x\\msedge.exe"))
  await expect(crearCarrusel([lamina('Uno')], estilo, carpeta)).rejects.toThrow(/Microsoft Edge/)
  expect(readdirSync(carpeta)).toEqual([])
})

test('si Edge no acaba nunca de cerrarse, las imágenes salen igual y no quedan ni el proceso ni su perfil', async () => {
  const temporales = mkdtempSync(join(tmpdir(), 'edge-'))
  vi.stubEnv('TEMP', temporales) // el perfil se crea aquí
  let proceso = 0
  let desconectado = false
  const abrir = vi.mocked(chromium.launch).getMockImplementation()!
  vi.mocked(chromium.launch).mockImplementation(async (o) => {
    const navegador = await abrir(o)
    const cdp = await navegador.newBrowserCDPSession()
    proceso = (await cdp.send('SystemInfo.getProcessInfo')).processInfo.find((p) => p.type === 'browser')!.id
    navegador.once('disconnected', () => { desconectado = true })
    navegador.close = () => new Promise(() => {})
    return navegador
  })
  const vivo = () => { try { return process.kill(proceso, 0) } catch { return false } }
  try {
    const inicio = performance.now()
    expect(await crearCarrusel([lamina('Uno')], estilo, carpeta)).toHaveLength(1)
    expect(performance.now() - inicio).toBeLessThan(12_000)
    expect(desconectado).toBe(true)
    expect(proceso).toBeGreaterThan(0)
    expect(vivo()).toBe(false)
    await vi.waitFor(() => expect(readdirSync(temporales)).toEqual([]), { timeout: 5000 })
  } finally {
    if (vivo()) process.kill(proceso)
    vi.unstubAllEnvs()
    rmSync(temporales, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('al deshacer insiste menos: una lámina bloqueada no alarga el error', async () => {
  const una = (titulo: string) => crearCarrusel([lamina(titulo)], estilo, carpeta)
  await una('Antes')
  const real = vi.mocked(fsp.rename).getMockImplementation()!
  vi.mocked(fsp.rename).mockReset().mockImplementationOnce(real).mockRejectedValue(Object.assign(new Error('ocupado'), { code: 'EPERM' }))
  try {
    await expect(una('Después')).rejects.toThrow('se han quedado con otro nombre')
    expect(fsp.rename).toHaveBeenCalledTimes(1 + 12 + 6) // retirar, poner y deshacer
  } finally {
    vi.mocked(fsp.rename).mockReset().mockImplementation(real)
  }
})
