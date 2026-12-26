import { afterEach, describe, expect, it, vi } from 'vitest'
import { motivoDeBloqueo } from '../src/servidor/red'

const dns = (...ips: string[]) => vi.fn(async () => ips.map((address) => ({ address })))
const sinDns = () => vi.fn(async (): Promise<{ address: string }[]> => { throw new Error('no debía resolver') })

afterEach(() => vi.useRealTimers())

describe('motivoDeBloqueo', () => {
  it.each(['https://example.com/a?b=1', 'http://example.com', 'https://EXAMPLE.com./', 'https://example.com:8443/'])('deja pasar %s', async (url) => {
    const resolver = dns('93.184.215.14', '2606:2800:21f:cb07:6820:80da:af6b:8b2c')
    expect(await motivoDeBloqueo(url, resolver)).toBeUndefined()
  })

  it.each(['http://8.8.8.8/', 'http://[2001:4860:4860::8888]/', 'http://172.32.0.1/', 'http://100.128.0.1/'])('deja pasar la IP pública %s sin DNS', async (url) => {
    expect(await motivoDeBloqueo(url, sinDns())).toBeUndefined()
  })

  const IPV4 = [
    '0.0.0.0', '0.1.2.3', '10.0.0.1', '100.64.0.1', '100.127.255.255', '127.0.0.1', '127.255.255.254', '169.254.169.254',
    '172.16.0.1', '172.31.255.255', '192.0.0.1', '192.0.2.1', '192.88.99.1', '192.168.1.1', '198.18.0.1', '198.19.255.255',
    '198.51.100.1', '203.0.113.1', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255',
  ]
  const IPV6 = [
    '::', '::1', 'fe80::1', 'fec0::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '100::1', '5f00::1', '2001:db8::1', '3fff::1',
    // Llevan dentro una IPv4: mapeada, compatible, NAT64, NAT64 local, 6to4 y Teredo.
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:0:127.0.0.1', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b:1::a00:1', '2002:7f00:1::1', '2001:0:7f00:1::1',
  ]
  it.each([...IPV4, ...IPV6])('bloquea %s, escrita en la URL o devuelta por el DNS', async (ip) => {
    const url = ip.includes(':') ? `http://[${ip}]/` : `http://${ip}/`
    expect(await motivoDeBloqueo(url, sinDns())).toContain('red privada')
    expect(await motivoDeBloqueo('https://example.com', dns(ip))).toContain('red privada')
  })

  it.each(['127.1', '0x7f000001', '2130706433', '0177.0.0.1', '127.0.0.1.', '１２７.0.0.1', '0', '0xa9fea9fe'])('bloquea la forma numérica %s', async (host) => {
    expect(await motivoDeBloqueo(`http://${host}/`, sinDns())).toContain('red privada')
  })

  it.each(['localhost', 'LOCALHOST.', 'intranet', 'a.localhost', 'impresora.local', 'Impresora.LOCAL.', 'metadata.google.internal', 'nas.home.arpa', 'home.arpa', 'nas.local..'])(
    'bloquea el nombre local %s sin preguntar al DNS',
    async (host) => {
      const resolver = dns('8.8.8.8')
      expect(await motivoDeBloqueo(`http://${host}/`, resolver)).toBeTruthy()
      expect(resolver).not.toHaveBeenCalled()
    },
  )

  it.each(['file:///C:/Windows/win.ini', 'ftp://example.com', 'data:text/plain,x', 'https://luis@example.com', 'https://:clave@example.com', 'example.com', 'http://', '', undefined, 7, {}])(
    'bloquea la dirección no válida %s',
    async (url) => {
      const resolver = dns('8.8.8.8')
      expect(await motivoDeBloqueo(url, resolver)).toBeTruthy()
      expect(resolver).not.toHaveBeenCalled()
    },
  )

  it('bloquea un nombre con una dirección pública y otra privada', async () => {
    expect(await motivoDeBloqueo('https://example.com', dns('8.8.8.8', '10.0.0.1'))).toContain('red privada')
  })

  const falloDns = (code: string) => Object.assign(new Error(code), { code })
  /** Un DNS que solo conoce estos nombres; un Error es lo que falla al preguntar por él. */
  const zona = (nombres: Record<string, string | Error>) => vi.fn(async (host: string) => {
    const valor = nombres[host] ?? falloDns('ENOTFOUND')
    if (valor instanceof Error) throw valor
    return [{ address: valor }]
  })

  it.each([
    ['example.com', 'www.example.com'],
    ['www.example.com', 'example.com'],
  ])('al abrir %s comprueba también %s, a donde puede redirigir', async (host, variante) => {
    const abrir = (valor?: string | Error) => motivoDeBloqueo(`https://${host}`, zona({ [host]: '8.8.8.8', ...(valor && { [variante]: valor }) }))
    expect(await abrir('8.8.4.4')).toBeUndefined()
    expect(await abrir()).toBeUndefined() // ENOTFOUND: no existe
    expect(await abrir(falloDns('ENODATA'))).toBeUndefined()
    expect(await abrir('10.0.0.1')).toContain('red privada')
    expect(await abrir(falloDns('ETIMEOUT'))).toContain('No se ha podido comprobar')
  })

  it('bloquea si el nombre pedido no existe aunque exista su variante', async () => {
    expect(await motivoDeBloqueo('https://example.com', zona({ 'www.example.com': '8.8.8.8' }))).toContain('No se ha podido comprobar')
  })

  it('pregunta por los dos nombres a la vez y con un solo plazo', async () => {
    vi.useFakeTimers()
    const resolver = vi.fn((host: string) => host === 'example.com' ? Promise.resolve([{ address: '8.8.8.8' }]) : new Promise<never>(() => {}))
    const motivo = motivoDeBloqueo('https://example.com', resolver)
    expect(resolver.mock.calls.flat().sort()).toEqual(['example.com', 'www.example.com'])
    await vi.advanceTimersByTimeAsync(3000)
    expect(await motivo).toContain('No se ha podido comprobar')
  })

  it.each([
    ['falla', async () => { throw new Error('ENOTFOUND') }],
    ['no devuelve nada', async () => []],
    ['devuelve algo que no es una IP', async () => [{ address: 'x' }]],
    ['devuelve una IP con zona', async () => [{ address: 'fe80::1%eth0' }]],
    ['devuelve basura', async () => undefined as never],
  ])('bloquea si el DNS %s', async (_, resolver) => {
    expect(await motivoDeBloqueo('https://example.com', resolver)).toBeTruthy()
  })

  it('bloquea si el DNS no contesta en 3 segundos', async () => {
    vi.useFakeTimers()
    const motivo = motivoDeBloqueo('https://example.com', () => new Promise(() => {}))
    await vi.advanceTimersByTimeAsync(3000)
    expect(await motivo).toContain('No se ha podido comprobar')
  })
})
