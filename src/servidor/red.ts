import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

export type Resolver = (host: string) => Promise<{ address: string }[]>

const PLAZO_MS = 3000

const NO_PUBLICAS = new BlockList()
for (const [red, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) NO_PUBLICAS.addSubnet(red, bits)

// En IPv6 solo es pública 2000::/3. Fuera quedan ya la IPv4 mapeada, compatible y NAT64.
const IPV6_GLOBAL = new BlockList()
IPV6_GLOBAL.addSubnet('2000::', 3, 'ipv6')
for (const [red, bits] of [
  ['2001::', 23], // reservada; incluye Teredo, que lleva dentro una IPv4
  ['2001:db8::', 32],
  ['2002::', 16], // 6to4: lleva dentro una IPv4
  ['3fff::', 20],
] as const) NO_PUBLICAS.addSubnet(red, bits, 'ipv6')

function esPublica(ip: string): boolean {
  if (isIP(ip) === 4) return !NO_PUBLICAS.check(ip)
  return isIP(ip) === 6 && IPV6_GLOBAL.check(ip, 'ipv6') && !NO_PUBLICAS.check(ip, 'ipv6')
}

const resolverDns: Resolver = (host) => lookup(host, { all: true })

/** Por qué no se puede abrir esa dirección, o undefined si todas sus IP son públicas. Ante la duda, bloquea. */
export async function motivoDeBloqueo(direccion: unknown, resolver: Resolver = resolverDns): Promise<string | undefined> {
  let reloj: NodeJS.Timeout | undefined
  try {
    if (typeof direccion !== 'string' || !URL.canParse(direccion)) return 'La dirección no es válida'
    const url = new URL(direccion) // deja 127.1, 0x7f000001 o 2130706433 como 127.0.0.1
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Solo se pueden abrir direcciones http o https'
    if (url.username || url.password) return 'La dirección no puede llevar usuario ni contraseña'
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '')
    let ips = [host]
    if (!isIP(host)) {
      if (!host.includes('.') || /(^|\.)(localhost|local|internal|home\.arpa)$/.test(host)) return 'Es un nombre de la red local'
      const tarde = new Promise<never>((_, fallar) => {
        reloj = setTimeout(() => fallar(new Error('El DNS no contesta')), PLAZO_MS)
      })
      // WebFetch sigue la redirección que solo pone o quita "www.": esa variante, si existe, también debe ser pública.
      const variante = resolver(host.startsWith('www.') ? host.slice(4) : `www.${host}`).catch((e) => {
        if (e?.code === 'ENOTFOUND' || e?.code === 'ENODATA') return undefined
        throw e
      })
      const [propias, otras] = await Promise.race([Promise.all([resolver(host), variante]), tarde])
      if (!propias.length || otras?.length === 0) return 'No se ha podido comprobar la dirección'
      ips = [...propias, ...(otras ?? [])].map((r) => r.address)
    }
    return ips.every(esPublica) ? undefined : 'La dirección lleva a una red privada o reservada'
  } catch {
    return 'No se ha podido comprobar la dirección'
  } finally {
    clearTimeout(reloj)
  }
}
