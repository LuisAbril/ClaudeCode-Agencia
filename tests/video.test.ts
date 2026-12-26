import type { ChildProcess } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { crearVideo, ejecutar, type Escena } from '../src/servidor/video'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

type Lanzado = { programa: string; args: string[]; hijo: ChildProcess }
const procesos = vi.hoisted(() => ({
  lanzados: [] as Lanzado[],
  alLanzar: undefined as ((l: Lanzado) => void) | undefined,
  /** Cambia lo que se ejecuta, para simular un programa que falla. */
  cambiar: undefined as ((programa: string, args: string[]) => [string, string[]]) | undefined,
}))
vi.mock('node:child_process', async (importar) => {
  const real = await importar<typeof import('node:child_process')>()
  return {
    ...real,
    spawn: (programa: string, args: string[], opciones: object) => {
      const hijo = real.spawn(...(procesos.cambiar?.(programa, args) ?? [programa, args]), opciones)
      const lanzado = { programa, args, hijo }
      procesos.lanzados.push(lanzado)
      procesos.alLanzar?.(lanzado)
      return hijo
    },
  }
})

const viva = (pid: number) => { try { return process.kill(pid, 0) } catch { return false } }
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], { maxBuffer: 1e9 })
const sondear = (archivo: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', archivo], { encoding: 'utf8' }))
const duracion = (archivo: string) => Number(sondear(archivo).format.duration)
/** El fotograma del segundo `t`, en RGB. */
const fotograma = (archivo: string, t: number) => {
  const b = ffmpeg('-ss', String(t), '-i', archivo, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
  expect(b.length).toBe(1080 * 1920 * 3)
  return (x: number, y: number) => [...b.subarray((y * 1080 + x) * 3, (y * 1080 + x) * 3 + 3)]
}
const color = ([r, g, b]: number[]) => (r > 150 && g < 100 && b < 100 ? 'rojo' : b > 150 && r < 100 && g < 100 ? 'azul' : g > 90 && r < 100 && b < 100 ? 'verde' : `${r},${g},${b}`)
/** El volumen máximo (0 a 32768) entre dos segundos. */
const pico = (archivo: string, desde: number, hasta: number) => {
  const b = ffmpeg('-i', archivo, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-')
  let max = 0
  for (let i = Math.round(desde * 8000); i < Math.min(hasta * 8000, b.length / 2); i++) max = Math.max(max, Math.abs(b.readInt16LE(i * 2)))
  return max
}

let raiz: string
let material: string
let salida: string
let temporales: string
let destino: string
const crear = (escenas: Escena[], opciones: Partial<Parameters<typeof crearVideo>[1]> = {}) =>
  crearVideo(escenas, { voz: 'ninguna', material, ...opciones }, destino)
const en = (nombre: string) => join(material, nombre)

beforeAll(() => {
  raiz = mkdtempSync(join(tmpdir(), 'video-'))
  material = join(raiz, 'material')
  mkdirSync(material)
  const mitades = 'color=red:s=160x180:r=25:d=0.4[a];color=blue:s=160x180:r=25:d=0.4[b];[a][b]hstack'
  // Horizontal y sin audio: mitad roja, mitad azul.
  ffmpeg('-f', 'lavfi', '-i', mitades, '-pix_fmt', 'yuv420p', en('horizontal.mp4'))
  ffmpeg('-display_rotation', '90', '-i', en('horizontal.mp4'), '-c', 'copy', en('girado.mov'))
  // 0,4 s, con sonido: empieza rojo y acaba verde.
  ffmpeg('-f', 'lavfi', '-i', 'color=red:s=180x320:r=25:d=0.2[a];color=green:s=180x320:r=25:d=0.2[b];[a][b]concat',
    '-f', 'lavfi', '-i', 'sine=440:d=0.4', '-pix_fmt', 'yuv420p', '-shortest', en("con 100% 'audio'.mp4"))
  ffmpeg('-f', 'lavfi', '-i', 'color=blue:s=300x200', '-frames:v', '1', '-update', '1', en('foto%03d.jpg'))
  ffmpeg('-f', 'lavfi', '-i', 'color=blue:s=1920x1080:r=30:d=1', '-pix_fmt', 'yuv420p', en('clip.mp4'))
  // 1,5 s: tono el primer medio segundo y después silencio.
  ffmpeg('-f', 'lavfi', '-i', 'sine=440:d=0.5,apad=whole_dur=1.5', en('grabacion.mp3'))
  ffmpeg('-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '181', en('larga.wav'))
  writeFileSync(en('nota.txt'), 'x')
  writeFileSync(en('foto.HEIC'), 'x')
  // Seis franjas de color, en normal y en los dos HDR de los móviles; el PQ, sin decir primarios ni matriz.
  const franjas = ['red', '0x00c800', 'blue', 'white', 'gray', '0xc89678'].map((c, i) => `color=${c}:s=270x80:r=30:d=0.2[${i}]`).join(';')
    + ';[0][1][2][3][4][5]vstack=6,scale=out_color_matrix=bt709:out_range=tv,format=yuv444p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv'
  ffmpeg('-f', 'lavfi', '-i', franjas, '-pix_fmt', 'yuv420p', en('sdr.mp4'))
  for (const [nombre, curva, primarios, matriz] of [['hlg.mov', 'arib-std-b67', 9, 9], ['pq.mov', 'smpte2084', 2, 2]] as const) {
    ffmpeg('-f', 'lavfi', '-i', `${franjas},zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt2020:t=${curva}:m=bt2020nc:r=tv:npl=203,format=yuv420p10le`,
      '-c:v', 'libx265', '-x265-params', 'log-level=error', en(`_${nombre}`))
    ffmpeg('-i', en(`_${nombre}`), '-c', 'copy', '-bsf:v', `hevc_metadata=colour_primaries=${primarios}:transfer_characteristics=${curva === 'smpte2084' ? 16 : 18}:matrix_coefficients=${matriz}`, en(nombre))
  }
  for (const tinta of ['black', 'white']) {
    ffmpeg('-f', 'lavfi', '-i', `color=${tinta}:s=60x60,format=rgba,pad=180:320:60:130:color=${tinta}@0`, '-frames:v', '1', '-update', '1', en(`logo-${tinta}.png`))
  }
  // Sanos pero raros: fotogramas irregulares, y HEVC cortado sin recomprimir.
  ffmpeg('-f', 'lavfi', '-i', "testsrc2=s=180x320:r=60:d=1,select='not(mod(n,7))+lt(n,20)'", '-fps_mode', 'vfr', '-pix_fmt', 'yuv420p', en('irregular.mp4'))
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=180x320:r=30:d=3', '-c:v', 'libx265', '-x265-params', 'log-level=error:keyint=30:open-gop=1', en('_hevc.mov'))
  ffmpeg('-ss', '1.3', '-i', en('_hevc.mov'), '-c', 'copy', en('hevc.mov'))
  // Cortados por la mitad, como una copia que no acabó.
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=180x320:r=30:d=2', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', en('_entero.mp4'))
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=180x320:r=30:d=2', '-c:v', 'libvpx', en('_entero.webm'))
  for (const tipo of ['mp4', 'webm']) {
    const bytes = readFileSync(en(`_entero.${tipo}`))
    writeFileSync(en(`cortado.${tipo}`), bytes.subarray(0, bytes.length / 2))
  }
  writeFileSync(en('rota.png'), 'esto no es una imagen')
  writeFileSync(join(raiz, 'secreto.mp4'), readFileSync(en('horizontal.mp4')))
})
afterAll(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 5 }))
beforeEach(() => {
  salida = mkdtempSync(join(raiz, 'salida-'))
  temporales = mkdtempSync(join(raiz, 'temp-'))
  destino = join(salida, 'video.mp4')
  vi.stubEnv('TEMP', temporales)
  Object.assign(procesos, { lanzados: [], alLanzar: undefined, cambiar: undefined })
})
afterEach(() => {
  // Acabe como acabe, no quedan procesos ni carpetas de trabajo.
  // Sin mirar el pid: Windows lo reutiliza enseguida para otro programa.
  expect(procesos.lanzados.filter((l) => l.hijo.pid && l.hijo.exitCode === null && l.hijo.signalCode === null).map((l) => l.programa)).toEqual([])
  expect(readdirSync(temporales).filter((n) => n.startsWith('empresa-video-'))).toEqual([])
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

test('dos escenas de texto: MP4 vertical, con pista de audio, texto tal cual y dentro de la zona libre', async () => {
  const abrir = chromium.launch.bind(chromium)
  let vistos: unknown
  vi.spyOn(chromium, 'launch').mockImplementation(async (o) => {
    const navegador = await abrir(o)
    const nueva = navegador.newPage.bind(navegador)
    navegador.newPage = async (o) => {
      const pagina = await nueva(o)
      const evaluar = pagina.evaluate.bind(pagina) as any
      pagina.evaluate = (async (...a: unknown[]) => {
        const r = await evaluar(...a)
        vistos = await pagina.locator('section').evaluateAll((ss) => ss.map((s) => s.textContent))
        return r
      }) as any
      return pagina
    }
    return navegador
  })
  const textos = ['Él dijo: "sí", \'no\' y 100% {x}; [v] \\n %{pts} <b>ñ</b>', 'Fin: ¿ya?']
  expect(await crear([{ texto: textos[0], segundos: 0.7 }, { texto: textos[1], segundos: 0.55 }])).toBe(destino)
  expect(vistos).toEqual(textos)
  const { streams: [v, a, ...mas], format } = sondear(destino)
  expect(mas).toEqual([])
  expect(v).toMatchObject({ codec_name: 'h264', width: 1080, height: 1920, pix_fmt: 'yuv420p', r_frame_rate: '30/1' })
  expect(a).toMatchObject({ codec_name: 'aac' })
  expect(Math.abs(format.duration - 1.25)).toBeLessThan(0.2)
  const bytes = readFileSync(destino)
  expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat')) // +faststart
  expect(pico(destino, 0, 2)).toBe(0)
  expect(readdirSync(salida)).toEqual(['video.mp4'])

  const pixel = fotograma(destino, 0.3)
  const claros = { x: [] as number[], y: [] as number[] }
  for (let y = 0; y < 1920; y += 3) for (let x = 0; x < 1080; x += 3) if (pixel(x, y)[1] > 128) { claros.x.push(x); claros.y.push(y) }
  expect(claros.x.length).toBeGreaterThan(1000)
  const [minX, maxX, minY, maxY] = [claros.x, claros.y].flatMap((l) => [l.reduce((m, n) => Math.min(m, n)), l.reduce((m, n) => Math.max(m, n))])
  expect(minX).toBeGreaterThan(60)
  expect(maxX).toBeLessThan(1080 - 140)
  expect(minY).toBeGreaterThan(200)
  expect(maxY).toBeLessThan(1920 - 400)
})

test('clips con y sin audio, más cortos o largos que su escena, girados, y fotos', async () => {
  await crear([
    { texto: '', segundos: 0.8, medio: "con 100% 'audio'.mp4" },
    { texto: 'Hola', segundos: 0.5, medio: 'material/horizontal.mp4' },
    { texto: '', segundos: 0.5, medio: 'GIRADO.mov' },
    { texto: '', segundos: 0.5, medio: 'foto%03d.jpg' },
    { texto: '', segundos: 0.5, medio: 'clip.mp4' },
  ])
  expect(Math.abs(duracion(destino) - 2.8)).toBeLessThan(0.2)
  expect(color(fotograma(destino, 0.1)(540, 960))).toBe('rojo')
  expect(color(fotograma(destino, 0.75)(540, 960))).toBe('verde') // el último fotograma se mantiene
  const horizontal = fotograma(destino, 1.05) // llena el cuadro con recorte centrado
  expect([[5, 5], [5, 1915], [1075, 5], [1075, 1915]].map(([x, y]) => color(horizontal(x, y)))).toEqual(['rojo', 'rojo', 'azul', 'azul'])
  const girado = fotograma(destino, 1.55)
  expect([[5, 5], [1075, 5]].map(([x, y]) => color(girado(x, y)))).toEqual(['azul', 'azul'])
  expect([[5, 1915], [1075, 1915]].map(([x, y]) => color(girado(x, y)))).toEqual(['rojo', 'rojo'])
  expect(color(fotograma(destino, 2.05)(540, 960))).toBe('azul')
  // Sin voz se conserva el sonido del clip, y solo mientras dura.
  expect(pico(destino, 0.1, 0.35)).toBeGreaterThan(1000)
  expect(pico(destino, 0.5, 2.8)).toBeLessThan(50)
})

test('los clips HDR salen con los colores de un vídeo normal', async () => {
  await crear(['sdr.mp4', 'hlg.mov', 'pq.mov'].map((medio) => ({ texto: '', segundos: 0.5, medio })))
  const franja = (t: number) => {
    const pixel = fotograma(destino, t)
    return Array.from({ length: 6 }, (_, i) => pixel(540, 160 + 320 * i))
  }
  const normal = franja(0.25)
  expect(Math.min(...normal[3])).toBeGreaterThan(245)
  for (const t of [0.75, 1.25]) {
    const hdr = franja(t)
    const lejos = normal.flatMap((c, i) => c.map((v, j) => Math.abs(v - hdr[i][j])))
    expect(Math.max(...lejos), JSON.stringify({ normal, hdr })).toBeLessThan(35)
    expect(Math.min(...hdr[3])).toBeGreaterThan(235) // el blanco sigue siendo blanco
  }
})

test('un logo transparente se ve, sea negro o blanco', async () => {
  await crear(['black', 'white'].map((tinta) => ({ texto: '', segundos: 0.5, medio: `logo-${tinta}.png` })))
  for (const [t, tinta] of [[0.25, 0], [0.75, 255]]) {
    const pixel = fotograma(destino, t)
    expect(Math.abs(pixel(540, 960)[1] - tinta)).toBeLessThan(10)
    expect(Math.abs(pixel(20, 20)[1] - 120)).toBeLessThan(15)
  }
})

test('un clip cortado da un error que lo nombra; los sanos poco corrientes valen', async () => {
  for (const medio of ['cortado.mp4', 'cortado.webm']) {
    await expect(crear([{ texto: 'Hola', segundos: 2, medio }]), medio).rejects.toThrow(`"${medio}"`)
  }
  expect(readdirSync(salida)).toEqual([])
  await crear(['irregular.mp4', 'hevc.mov', '_entero.webm'].map((medio) => ({ texto: '', segundos: 2.5, medio })))
  expect(Math.abs(duracion(destino) - 7.5)).toBeLessThan(0.2)
})

test('la voz deja solo un respiro al final, sin comerse la última sílaba', async () => {
  let segundos: number[] = []
  const texto = 'Mira el reloj y enciende la luz'
  await crear([{ texto, segundos: 0.5 }, { texto, segundos: 6 }], { voz: 'windows', alMontar: (s) => { segundos = s } })
  /** El último momento con sonido, contado desde el principio de la escena. */
  const ultimo = (desde: number, hasta: number) => {
    const b = ffmpeg('-i', destino, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-')
    let i = Math.min(Math.round(hasta * 8000), b.length / 2) - 1
    while (i > desde * 8000 && Math.abs(b.readInt16LE(i * 2)) < 60) i--
    return i / 8000 - desde
  }
  const corta = ultimo(0, segundos[0])
  expect(segundos[0] - corta).toBeGreaterThan(0.1)
  expect(segundos[0] - corta).toBeLessThan(0.35)
  expect(Math.abs(corta - ultimo(segundos[0], segundos[0] + 6))).toBeLessThan(0.05) // la segunda no se recorta
})

test('voz de Windows: la escena se alarga hasta que acaba de leer, y los clips se callan', async () => {
  let segundos: number[] = []
  await crear([
    { texto: 'Uno, dos y tres: "ñandú" & <speak>.', segundos: 0.5 },
    { texto: '🎉', segundos: 0.5 },
    { texto: '', segundos: 0.5, medio: "con 100% 'audio'.mp4" },
  ], { voz: 'windows', alMontar: (s) => { segundos = s } })
  expect(segundos[0]).toBeGreaterThan(1.5)
  const total = segundos.reduce((a, b) => a + b)
  expect(Math.abs(duracion(destino) - total)).toBeLessThan(0.2)
  expect(pico(destino, 0, segundos[0])).toBeGreaterThan(1000)
  expect(pico(destino, total - 0.45, total)).toBeLessThan(50)
  // El texto no va en la línea de órdenes de ningún programa.
  expect(procesos.lanzados.some((l) => /powershell/i.test(l.programa))).toBe(true)
  expect(JSON.stringify(procesos.lanzados.map((l) => l.args))).not.toContain('Uno')
})

test('sin una voz en español, lo dice', async () => {
  procesos.cambiar = (p, a) => (/powershell/i.test(p) ? [process.execPath, ['-e', 'process.exit(3)']] : [p, a])
  await expect(crear([{ texto: 'Hola', segundos: 1 }], { voz: 'windows' })).rejects.toThrow(/voz en español/)
})

test('una grabación suena de principio a fin, alarga la última escena y calla los clips', async () => {
  await crear([{ texto: 'Hola', segundos: 0.5 }, { texto: '', segundos: 0.5, medio: "con 100% 'audio'.mp4" }], { voz: 'material/grabacion.mp3' })
  expect(Math.abs(duracion(destino) - 1.5)).toBeLessThan(0.2)
  expect(pico(destino, 0, 0.4)).toBeGreaterThan(1000)
  expect(pico(destino, 0.65, 1.5)).toBeLessThan(50)

  await expect(crear([{ texto: 'Hola', segundos: 1 }], { voz: 'larga.wav' })).rejects.toThrow(/180 s/)
})

test('los datos que no valen se rechazan sin abrir ningún programa', async () => {
  vi.spyOn(chromium, 'launch')
  symlinkSync(raiz, en('enlace'), 'junction')
  const bien = { texto: 'Hola', segundos: 1 }
  const casos: [Escena[], string, RegExp][] = [
    [[], 'ninguna', /entre 1 y 30 escenas/],
    [Array(31).fill(bien), 'ninguna', /entre 1 y 30 escenas/],
    ...[0.4, 61, NaN, Infinity].map((segundos) => [[bien, { ...bien, segundos }], 'ninguna', /La escena 2 .*entre 0,5 y 60/] as [Escena[], string, RegExp]),
    [Array(4).fill({ ...bien, segundos: 50 }), 'ninguna', /180 s/],
    [[{ texto: ' \u200b', segundos: 1 }], 'ninguna', /La escena 1 .*texto.*medio/],
    [[bien, { texto: 'palabra '.repeat(60), segundos: 1 }], 'ninguna', /^La escena 2 tiene demasiado texto$/],
    [[{ texto: 'a' + '\u0301'.repeat(5), segundos: 1 }], 'ninguna', /La escena 1 .*signos/],
    [[{ ...bien, medio: 'no-existe.mp4' }], 'ninguna', /"no-existe\.mp4"/],
    ...['../secreto.mp4', '..\\secreto.mp4', join(raiz, 'secreto.mp4'), 'enlace/secreto.mp4', 'file:secreto.mp4', 'http://127.0.0.1/secreto.mp4']
      .map((medio) => [[{ ...bien, medio }], 'ninguna', /secreto\.mp4"/] as [Escena[], string, RegExp]),
    [[{ ...bien, medio: 'enlace' }], 'ninguna', /"enlace"/],
    [[{ ...bien, medio: 'nota.txt' }], 'ninguna', /"nota\.txt".*jpg/],
    [[{ ...bien, medio: 'foto.heic' }], 'ninguna', /"foto\.HEIC".*exporta.*JPG/i],
    [[{ ...bien, medio: 'grabacion.mp3' }], 'ninguna', /"grabacion\.mp3".*jpg/],
    [[bien], 'clip.mp4', /"clip\.mp4".*mp3/],
    [[bien], 'otra.mp3', /"otra\.mp3"/],
    [[bien], '../secreto.mp4', /secreto\.mp4"/],
    [[bien], '', /voz/],
  ]
  for (const [escenas, voz, error] of casos) {
    const e: Error = await crear(escenas, { voz }).then(() => { throw new Error(`no ha fallado: ${error}`) }, (e) => e)
    expect(e.message).toMatch(error)
    expect(e.message).not.toContain(raiz)
  }
  expect(chromium.launch).not.toHaveBeenCalled()
  expect(procesos.lanzados).toEqual([])
  expect(readdirSync(salida)).toEqual([])
})

test('un archivo que no es lo que dice su extensión se rechaza y no abre nada más', async () => {
  const visitas: string[] = []
  const servidor = createServer((q, r) => { visitas.push(q.url!); r.end('x') })
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
  const lista = (otro: string) => `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n${otro}\n#EXT-X-ENDLIST\n`
  writeFileSync(en('red.mp4'), lista(`${url}/a.ts`))
  writeFileSync(en('local.mp4'), lista('horizontal.mp4'))
  writeFileSync(en('concat.webm'), "ffconcat version 1.0\nfile 'horizontal.mp4'\n")
  writeFileSync(en('red.mp3'), lista(`${url}/a.mp3`))
  try {
    for (const medio of ['red.mp4', 'local.mp4', 'concat.webm', 'rota.png']) {
      const e: Error = await crear([{ texto: 'Hola', segundos: 1, medio }]).then(() => { throw new Error('no ha fallado') }, (e) => e)
      expect(e.message).toContain(`"${medio}"`)
      expect(e.message).not.toContain(raiz)
    }
    await expect(crear([{ texto: 'Hola', segundos: 1 }], { voz: 'red.mp3' })).rejects.toThrow('"red.mp3"')
    expect(visitas).toEqual([])
    expect(readdirSync(salida)).toEqual([])
  } finally {
    servidor.close()
  }
})

test('si el texto no cabe, dice en qué escena y conserva el vídeo anterior', async () => {
  writeFileSync(destino, 'anterior')
  const larga = 'W'.repeat(60)
  await expect(crear([{ texto: 'Hola', segundos: 1 }, { texto: larga, segundos: 1 }])).rejects.toThrow(/^La escena 2 tiene demasiado texto$/)
  await expect(crear([{ texto: larga, segundos: 1, medio: 'foto%03d.jpg' }])).rejects.toThrow(/^La escena 1 tiene demasiado texto$/)
  await expect(crear([{ texto: 'a\n'.repeat(60), segundos: 1 }])).rejects.toThrow(/^La escena 1 tiene demasiado texto$/)
  expect(readFileSync(destino, 'utf8')).toBe('anterior')
  expect(readdirSync(salida)).toEqual(['video.mp4'])
})

test.each([
  ['la voz', (l: Lanzado) => /powershell/i.test(l.programa)],
  ['el montaje', (l: Lanzado) => l.programa === 'ffmpeg'],
])('al parar durante %s no quedan procesos ni restos, y el vídeo anterior sigue', async (_, es) => {
  writeFileSync(destino, 'anterior')
  const control = new AbortController()
  let parado = 0
  procesos.alLanzar = (l) => {
    if (es(l)) setTimeout(() => { parado = l.hijo.pid && viva(l.hijo.pid) ? performance.now() : -1; control.abort() }, 150)
  }
  const texto = 'Una frase bastante larga para que la voz tarde un rato en leerla entera. '.repeat(2)
  await expect(crear([{ texto, segundos: 60 }, { texto, segundos: 60 }], { voz: es({ programa: 'ffmpeg' } as Lanzado) ? 'ninguna' : 'windows', senal: control.signal }))
    .rejects.toThrow('El trabajo se ha cancelado')
  expect(parado).toBeGreaterThan(0) // estaba en marcha
  expect(performance.now() - parado).toBeLessThan(5000)
  expect(readFileSync(destino, 'utf8')).toBe('anterior')
  expect(readdirSync(salida)).toEqual(['video.mp4'])
})

test('al parar mientras se guarda, el vídeo anterior sigue y no queda el provisional', async () => {
  writeFileSync(destino, 'anterior')
  const control = new AbortController()
  const ruta = (n: string) => {
    if (n.endsWith('.tmp')) control.abort()
    return join(salida, n)
  }
  await expect(crear([{ texto: 'Hola', segundos: 0.5 }], { senal: control.signal, ruta })).rejects.toThrow('El trabajo se ha cancelado')
  expect(readFileSync(destino, 'utf8')).toBe('anterior')
  expect(readdirSync(salida)).toEqual(['video.mp4'])
})

test('un programa parado muere con sus hijos, y uno demasiado lento también se corta', async () => {
  const pid = join(salida, 'pid')
  // Con PowerShell y no con Node: los hijos de Node ya mueren solos con él.
  const padre = `$h = Start-Process ping.exe '-n 60 127.0.0.1' -NoNewWindow -PassThru; [IO.File]::WriteAllText('${pid}', $h.Id); Start-Sleep 60`
  const control = new AbortController()
  const mirar = setInterval(() => existsSync(pid) && readFileSync(pid, 'utf8') && control.abort(), 50)
  await expect(ejecutar('powershell.exe', ['-NoProfile', '-Command', padre], { limite: 20_000, senal: control.signal })).rejects.toThrow('El trabajo se ha cancelado')
  clearInterval(mirar)
  expect(viva(Number(readFileSync(pid, 'utf8')))).toBe(false)
  await expect(ejecutar(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { limite: 300 })).rejects.toThrow(/ha tardado demasiado/)
})

test('si falta ffmpeg, lo dice en español', async () => {
  procesos.cambiar = (_, a) => ['no-existe-este-programa', a]
  await expect(crear([{ texto: 'Hola', segundos: 0.5 }])).rejects.toThrow(/No se encuentra ffmpeg/)
})
