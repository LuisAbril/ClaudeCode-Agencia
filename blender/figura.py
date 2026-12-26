"""Cuerpo, extremidades y cara de cualquier ficha."""
import math

import comun as c
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def radio(ficha, z):
    """Media anchura del cuerpo a esa altura."""
    return float(np.interp(z, *list(zip(*ficha['huso']))[:2]))


def fondo(ficha, z):
    """Medio grosor de delante a atrás: tercera columna del huso o proporción `fondo` de la anchura."""
    zs, _, *hondos = zip(*ficha['huso'])
    return float(np.interp(z, zs, hondos[0])) if hondos else radio(ficha, z) * ficha['fondo']


def canto(ficha, angulo):
    """Cuánto sale la sección a ese ángulo (0 al frente): 1 si es redonda, un polígono de cantos blandos si no."""
    s = ficha.get('seccion')
    if not s:
        return 1
    caras = (math.radians(s['giro'] + 360 * i / s['caras']) for i in range(s['caras']))
    return sum(max(0, math.cos(angulo - x)) ** s['filo'] for x in caras) ** (-1 / s['filo'])


def bajo(ficha, x):
    """Altura del bajo: cae en diagonal, porque ninguna forma es simétrica, y puede arquearse entre las piernas."""
    z, r, *_ = ficha['huso'][0]
    return z + ficha['bajo'] * x + ficha.get('arco', 0) * max(0, 1 - (x / r) ** 2)


def sobre_cuerpo(ficha, grados, z, sale=0.0):
    """Punto de la superficie del cuerpo: 0 grados al frente, 90 a su izquierda."""
    a, r, f = math.radians(grados), radio(ficha, z), fondo(ficha, z)
    k = canto(ficha, a)
    fuera = Vector((math.sin(a) / r, -math.cos(a) / f, 0)).normalized() * sale
    return Vector((r * math.sin(a) * k, -f * math.cos(a) * k, z)) + fuera


def pesos_cuerpo(ficha):
    hz, pz = ficha['medidas']['cadera'], ficha['medidas']['hombro'][2]
    return c.por_tramos(lambda v: v.z, [('cadera', None), ('torso', hz + (pz - hz) * 0.3), ('pecho', hz + (pz - hz) * 0.65)], 0.16)


def contorno(ficha, z, sale, n=32):
    """Vuelta completa al cuerpo; `z` es una altura o una función de x."""
    puntos = []
    for i in range(n):
        p = sobre_cuerpo(ficha, 360 * i / n, z if isinstance(z, float) else z(0), sale)
        puntos.append(p if isinstance(z, float) else Vector((p.x, p.y, z(p.x))))
    return puntos


def esquivar_cuerpo(p, ficha):
    """Aparta las muñecas lo justo para que brazos y manos no se metan en un cuerpo ancho."""
    zs = [fila[0] for fila in ficha['huso']]
    cortes = [('cadera', None), ('torso', p.origen['torso'].z), ('pecho', p.origen['pecho'].z)]
    reparto = c.por_tramos(lambda v: v.z, cortes, 0.16)
    for _ in range(5):
        d = p.resolver()
        inversas = {h: d[h].inverted() for h in ('cadera', 'torso', 'pecho')}
        for l, s in c.LADOS.items():
            codo, muneca, dedos = (d[f'{h}.{l}'] @ p.origen[f'{h}.{l}'] for h in ('antebrazo', 'mano', 'dedos'))
            punta = dedos + (d[f'dedos.{l}'].to_3x3() @ (p.origen[f'dedos.{l}'] - p.origen[f'mano.{l}']))
            largo = (p.origen[f'dedos.{l}'] - p.origen[f'mano.{l}']).length * 2
            puntos = [(codo.lerp(muneca, f), ficha['manga'], max(f, 0.5)) for f in (0.2, 0.5, 0.8, 1)]
            fin_pulgar = p.origen[f'pulgar.{l}'] + (p.origen[f'dedos.{l}'] - p.origen[f'mano.{l}']) * 0.56 + Vector((0, -0.045, 0))
            puntos += [(d[f'pulgar.{l}'] @ fin_pulgar, largo * 0.11, 1)]
            puntos += [(muneca.lerp(dedos, 0.6), largo * 0.2, 1), (dedos, largo * 0.2, 1), (dedos.lerp(punta, 0.7), largo * 0.15, 1)]
            peor = Vector()
            for q, grueso, palanca in puntos:
                q = inversas['torso'] @ q
                pesos = reparto(q)
                q = d['torso'] @ q
                q = sum((inversas[h] @ q * w for h, w in pesos.items()), Vector())
                r, f = radio(ficha, q.z) + grueso + ficha['holgura'], fondo(ficha, q.z) + grueso + ficha['holgura']
                k = math.hypot(q.x / r, q.y / f) / canto(ficha, math.atan2(q.x / r, -q.y / f))
                # Justo por encima o por debajo del cuerpo el empuje se desvanece, para que no dé saltos.
                cerca = c.suave((q.z - zs[0]) / 0.06 + 1) * c.suave((zs[-1] - q.z) / 0.06 + 1)
                if k < 1:
                    empuje = Vector((q.x, q.y, 0)) * min(1 / max(k, 0.3) - 1, 1.5) * cerca / palanca
                    if empuje.length > peor.length:
                        peor = d['torso'].to_3x3() @ empuje
            if peor.length > 0.001:
                pos, *resto = p.manos[l]
                e = d['pecho'].to_3x3().inverted() @ peor / p.brazo
                p.manos[l] = ((pos[0] + e.x * s, pos[1] + e.y, pos[2] + e.z), *resto)


def cuerpo(ficha):
    huso, m, col, pesos = ficha['huso'], ficha['medidas'], ficha['colores'], pesos_cuerpo(ficha)
    abajo, arriba, redondo = huso[0], huso[-1], not ficha.get('seccion') and len(huso[0]) == 2
    tronco = c.tubo([(0, 0, fila[0]) for fila in huso], [(fondo(ficha, fila[0]), fila[1]) for fila in huso], col['cuerpo'], pesos,
                    lados=24 if redondo else 32, n=18 if redondo else 24, redondeo=1)
    for v in tronco.data.vertices:
        if ficha.get('seccion'):
            k = canto(ficha, math.atan2(v.co.x / radio(ficha, v.co.z), -v.co.y / fondo(ficha, v.co.z)))
            v.co.x, v.co.y = v.co.x * k, v.co.y * k
        v.co.z = min(arriba[0] + 0.004, max(v.co.z, bajo(ficha, v.co.x)))
    parches = [parche(ficha, a) for a in ficha.get('parches', [])]
    if redondo:
        ribetes = [
            c.aro((0, 0, abajo[0] + 0.012), (-ficha['bajo'], 0, 1), abajo[1] + 0.006, 0.017, col['ribete'], 'cadera', achatado=ficha['fondo']),
            c.aro((0, 0, arriba[0]), (0.1, 0, 1), arriba[1] + 0.002, 0.019, col['ribete'], 'pecho', achatado=ficha['fondo']),
        ]
    else:
        ribetes = [
            c.anillo(contorno(ficha, lambda x: bajo(ficha, x) + 0.012, 0.004), 0.013, 0.02, col['ribete'], 'cadera'),
            c.anillo(contorno(ficha, float(arriba[0]), 0.004, 20), 0.017, 0.019, col['ribete'], 'pecho'),
        ]
    return [
        tronco, *ribetes, *parches,
        c.tubo([(0, 0, m['cuello'] - 0.02), (0, 0, m['cuello'] + 0.14)], ficha.get('cuello', [0.03, 0.032]), col['piel'],
               c.por_tramos(lambda v: v.z, [('pecho', None), ('cuello', m['cuello'] + 0.02), ('cabeza', m['cuello'] + 0.08)], 0.05), lados=12, n=5),
    ]


def extremidades(ficha):
    return [p for l, s in c.LADOS.items() for p in extremidad(l, s, ficha)]


def extremidad(l, s, ficha):
    m, col, z = ficha['medidas'], ficha['colores'], ficha['zapato']

    def lado(p):
        return Vector((p[0] * s, p[1], p[2]))
    hombro, codo, muneca = (lado(m[k]) for k in ('hombro', 'codo', 'muneca'))
    eje = (muneca - hombro).normalized()
    corte = (codo - hombro).dot(eje)
    d = (muneca - codo).normalized()
    fuera = Vector((s, 0, 0))
    fuera = (fuera - d * fuera.dot(d)).normalized()
    frente = Vector((0, -1, 0))
    frente = (frente - d * frente.dot(d)).normalized()
    largo = m['mano']

    def en_mano(a, b, e=0):
        return muneca + (d * a + frente * b + fuera * e) * largo

    def pesos_mano(v):
        a, b = (v - muneca).dot(d) / largo, (v - muneca).dot(frente) / largo
        pulgar = c.suave((b - 0.22 - 0.15 * max(0, a - 0.45)) / 0.1) if a < 0.72 else 0
        dedos = c.suave((a - 0.38) / 0.28) * (1 - pulgar)
        return {f'pulgar.{l}': pulgar, f'dedos.{l}': dedos, f'mano.{l}': 1 - pulgar - dedos}

    def grueso(*radios):
        return [tuple(x * largo for x in r) if isinstance(r, tuple) else r * largo for r in radios]

    mano = c.fundir([
        c.tubo([en_mano(-0.04, 0), en_mano(0.25, 0), en_mano(0.55, 0.01), en_mano(0.8, 0), en_mano(0.9, -0.01)],
               grueso((0.12, 0.12), (0.27, 0.17), (0.33, 0.19), (0.28, 0.16), (0.18, 0.11)), col['piel'], f'mano.{l}', ref=frente),
        c.tubo([en_mano(0.16, 0.12), en_mano(0.3, 0.34, -0.03), en_mano(0.46, 0.5, -0.05)], grueso(0.12, 0.125, 0.105), col['piel'], f'mano.{l}', ref=fuera),
    ], 0.0065, 440, col['piel'], pesos_mano)
    manga = c.por_tramos(lambda v: (v - hombro).dot(eje), [(f'brazo.{l}', None), (f'antebrazo.{l}', corte)], 0.09)

    tobillo, ingle, rodilla = (lado(m[k]) for k in ('tobillo', 'ingle', 'rodilla'))
    pierna = c.por_tramos(lambda v: -v.z, [(f'muslo.{l}', None), (f'pierna.{l}', -rodilla.z)], 0.08)
    x, ancho, alto = tobillo.x, z['ancho'], z['alto']
    zapato = c.fundir([
        c.tubo([(x, z['talon'] - alto * 0.7, alto * 0.75), (x, -0.03, alto * 0.75), (x + 0.008 * s, alto - z['punta'], alto * 0.95)],
               [(alto * 0.75, ancho * 0.72), (alto * 0.7, ancho * 0.8), (alto * 0.95, ancho)], col['zapatos'], f'pie.{l}', ref=(0, 0, 1)),
        c.tubo([(x, tobillo.y, alto * 0.9), (x, tobillo.y, tobillo.z + 0.015)], z['cana'], col['zapatos'], f'pie.{l}'),
    ], 0.008, 320, col['zapatos'], f'pie.{l}')
    for v in zapato.data.vertices:
        v.co.z = max(v.co.z, 0.012)
    # Suela: una losa con la planta en forma de huevo, más ancha en la puntera.
    centro_y, medio = (z['talon'] - z['punta']) / 2, (z['talon'] + z['punta']) / 2
    suela = c.bola((x + 0.004 * s, centro_y, 0.011), (ancho * 1.04, medio, 0.011), col['suela'], f'pie.{l}', 20, 6,
                   forma=lambda v: Vector((v.x * (1 - 0.16 * v.y), v.y, max(-1, min(1, v.z * 2)))), linea=0.8)
    return [
        c.tubo([hombro - eje * 0.01, hombro.lerp(codo, 0.5) + Vector((0.006 * s, 0, 0)), codo, codo.lerp(muneca, 0.5), muneca - d * 0.022],
               [ficha['manga'] * k for k in (1, 0.88, 0.75, 0.75, 0.88)], col['cuerpo'], manga, n=12, lados=10, redondeo=1),
        c.aro(muneca - d * 0.008, d, 0.025, 0.013, col['ribete'], f'antebrazo.{l}', lados=14, seccion=5),
        c.tubo([ingle, rodilla, tobillo], ficha.get('piernas', [0.024, 0.022, 0.022]), col['piernas'], pierna, n=9, lados=9, redondeo=1),
        c.aro((x, tobillo.y, tobillo.z + 0.021), (0, 0, 1), *z['calcetin'], col['suela'], f'pie.{l}', lados=14, seccion=5),
        mano, zapato, suela, *media(l, tobillo, rodilla, pierna, ficha),
    ]


def parche(ficha, a):
    """Trozo de tela cosido al cuerpo: `grados` de lado a lado y `z` de abajo arriba; `redondo` recoge las esquinas de abajo."""
    (g0, g1), (z0, z1) = a['grados'], a['z']

    def punto(u, v):
        x = 2 * u - 1
        z = z0 + (z1 - z0) * v + a.get('redondo', 0) * abs(x) ** 3 * (1 - v)
        return sobre_cuerpo(ficha, (g0 + g1) / 2 + (g1 - g0) / 2 * x * (1 + a.get('abre', 0) * (1 - v)), z, a.get('sale', 0.006))
    return c.lamina(punto, a.get('columnas', 5), a.get('filas', 4), 0.007, ficha['colores'][a['color']], pesos_cuerpo(ficha), linea=a.get('linea', 0.7))


def media(l, tobillo, rodilla, pesos, ficha):
    """Calcetín alto, distinto en cada pierna, con las rayas que pida la ficha."""
    if 'medias' not in ficha:
        return []
    alto, rayas = ficha['medias'][l]
    col, eje = ficha['colores'], rodilla - tobillo
    r = ficha.get('piernas', [0.024, 0.022, 0.022])[1] + 0.007
    piezas = [c.tubo([tobillo + eje * 0.05, tobillo + eje * alto], [r, r], col[f'media.{l}'], pesos, lados=10, n=4, redondeo=1)]
    return piezas + [c.aro(tobillo + eje * f, eje, r, 0.0065, col['raya'], pesos, lados=12, seccion=4, linea=0) for f in rayas]


def cabeza(ficha):
    m, col, cara = ficha['medidas'], ficha['colores'], ficha['cara']
    afila, ladea = cara['menton']

    def pera(v):
        if 'cuadra' in cara:
            v = v / sum(abs(x) ** cara['cuadra'] for x in v) ** (1 / cara['cuadra'])
        abajo = max(0, -v.z)
        return Vector((v.x * (1 - afila * abajo**2) + ladea / cara['craneo'][0] * abajo, v.y * (1 - 0.16 * abajo**2), v.z))

    craneo = c.bola((0, 0, m['cabeza']), cara['craneo'], col['piel'], 'cabeza', 32, 20, forma=pera)
    arbol = BVHTree.FromPolygons([v.co for v in craneo.data.vertices], [p.vertices for p in craneo.data.polygons])

    if 'casco' in ficha['peinado']:
        casco = ficha['peinado']['casco']
        c.recortar(craneo, casco['centro'], casco['radios'])

    def en_cara(x, z, sale=0.0):
        return arbol.ray_cast(Vector((x, -1, z)), Vector((0, 1, 0)))[0] + Vector((0, -sale, 0))

    oreja = cara['oreja']
    piezas = [craneo, nariz(ficha)]
    piezas += [c.bola((oreja['centro'][0] * s, *oreja['centro'][1:]), oreja['radios'], col['piel'], 'cabeza', 12, 7) for s in (1, -1)]
    for l, s in c.LADOS.items():
        piezas += ojo(l, s, m, col, cara)
    for p in piezas[1:]:
        c.recortar(p, (0, 0, m['cabeza']), cara['craneo'])
    piezas += boca(m, col, en_cara, cara.get('boca_sale', 0))
    for l, s in c.LADOS.items():
        kx, _, kz = m['ceja']
        piezas.append(c.tubo([en_cara((kx + dx) * s, kz + dz, 0.016) for dx, dz, _ in cara['ceja']], [r for *_, r in cara['ceja']],
                             col.get('ceja', col['pelo']), f'ceja.{l}', lados=8, n=9, ref=(0, 0, 1), redondeo=1, linea=0.7))
    return piezas + adornos(ficha, en_cara)


def cara_y(ficha, x, z):
    """Profundidad de la cara en ese punto, antes de tener la malla: deshace la forma de pera."""
    (rx, ry, rz), (afila, ladea) = ficha['cara']['craneo'], ficha['cara']['menton']
    p, z = ficha['cara'].get('cuadra', 2), (z - ficha['medidas']['cabeza']) / rz
    abajo = max(0, -z)
    x = (x / rx - ladea / rx * abajo) / (1 - afila * abajo**2)
    return -ry * (1 - 0.16 * abajo**2) * max(0, 1 - abs(x) ** p - abs(z) ** p) ** (1 / p)


def situar(ficha):
    """Las medidas de la cara dadas como [x, z] se apoyan solas en la superficie."""
    m = ficha['medidas']
    for hueso, sale in (('ojo', -0.022), ('ceja', 0.012), ('boca', 0.003)):
        if len(m[hueso]) == 2:
            x, z = m[hueso]
            m[hueso] = [x, cara_y(ficha, x, z) - sale, z]


def nariz(ficha):
    n, col = ficha['cara']['nariz'], ficha['colores']

    def cuna(v):
        baja = (1 - v.z) / 2
        return Vector((v.x * (0.22 + 0.78 * baja), v.y * (0.3 + 0.7 * baja), max(-0.8, v.z)))

    def en_cuna():
        return c.bola(n['centro'], n['radios'], col['piel'], 'cabeza', 16, 10, forma=cuna, linea=1.3)

    def en_curva():  # [x, cuánto sale, z, radio] a lo largo del puente
        puntos = [(x, cara_y(ficha, 0, z) - sale, z) for x, sale, z, _ in n['puntos']]
        return c.tubo(puntos, [r for *_, r in n['puntos']], col['piel'], 'cabeza', lados=12, n=12, linea=1.3)

    def en_bola():
        x, sale, z = n['centro']
        return c.bola((x, cara_y(ficha, x, z) - sale, z), n['radios'], col['piel'], 'cabeza', 16, 10, linea=1.3)
    return n.elegir({'cuna': en_cuna, 'curva': en_curva, 'bola': en_bola}, 'nariz', n.get('tipo', 'cuna'))()


def adornos(ficha, en_cara):
    """Detalles pequeños: botones sobre el cuerpo, pecas y lunares en la cara, y piezas sueltas en la cabeza."""
    col, piezas = ficha['colores'], []
    for a in ficha.get('adornos', []):
        color = col[a['color']]
        if 'cuerpo' in a:
            grados, z = a['cuerpo']
            piezas.append(c.bola(sobre_cuerpo(ficha, grados, z, 0.002), a['radios'], color, pesos_cuerpo(ficha), 12, 6, linea=a.get('linea', 0.7)))
        elif 'cara' in a:
            piezas.append(c.bola(en_cara(*a['cara']), a['radios'], color, 'cabeza', 8, 5, linea=0))
        elif 'aro' in a:
            piezas.append(c.aro(a['aro'], a['normal'], *a['radios'], color, 'cabeza', lados=16, seccion=5, linea=0.8))
        else:
            piezas.append(c.bola(a['bola'], a['radios'], color, 'cabeza', 14, 8))
    return piezas


def ojo(l, s, m, col, cara):
    centro, radios = Vector((m['ojo'][0] * s, *m['ojo'][1:])), cara['ojo']
    abre, inclina = cara['parpados'][l]
    iris, pupila = cara['iris']
    hacia = Vector((inclina * s, 0, 1)).normalized()
    # El párpado sigue un poco a la ceja: sube con la sorpresa y pesa con la duda.
    pesos = {f'ojo.{l}': 0.75, f'ceja.{l}': 0.25}
    a = hacia.cross(Vector((0, 1, 0))).normalized()
    b = hacia.cross(a)
    f = math.radians(abre)
    borde = [centro + (hacia * math.cos(f) + (a * math.cos(x) + b * math.sin(x)) * math.sin(f)) * Vector(radios) * 1.1
             for x in (math.pi * k / 12 for k in range(13))]
    if borde[6].y > centro.y:
        borde = [centro + (hacia * math.cos(f) + (a * math.cos(x) - b * math.sin(x)) * math.sin(f)) * Vector(radios) * 1.1
                 for x in (math.pi * k / 12 for k in range(13))]
    return [
        c.bola(centro, radios, col['blanco'], f'ojo.{l}', 18, 10, linea=0.75),
        c.casquete(centro, radios, (0, -1, -0.08), iris, col['iris'], f'ojo.{l}', 1.03),
        c.casquete(centro, radios, (0, -1, -0.08), pupila, col['tinta'], f'ojo.{l}', 1.055, 12, 2),
        c.casquete(centro, radios, hacia, abre, col['parpado'], lambda v: pesos, 1.1, 18, 5, linea=0.75),
        c.tubo(borde, [0.0035] * 13, col['tinta'], lambda v: pesos, lados=4, n=12, ref=(0, 0, 1), redondeo=1, linea=0),
    ]


def boca(m, col, en_cara, sobre):
    """Una línea dibujada que se abre hacia abajo al escalar el hueso `boca`."""
    ancho, z = m['ancho_boca'], m['boca'][2]
    grupos = c.por_tramos(lambda v: v.x, [('boca.R', None), ('boca', -ancho / 2), ('boca.L', ancho / 2)], ancho * 0.6)

    def parche(medio, alto, z, sale, color, pesos, n=16, filas=4):
        verts = []
        for j in range(filas + 1):
            for i in range(n + 1):
                x = -1 + 2 * i / n
                caida = alto * math.sqrt(max(0.002, 1 - x * x))
                verts.append(en_cara(x * medio, m['boca'][2], sale) + Vector((0, 0, z - m['boca'][2] - caida * j / filas)))
        w = n + 1
        caras = [(j * w + i, (j + 1) * w + i, (j + 1) * w + i + 1, j * w + i + 1) for j in range(filas) for i in range(n)]
        return c.pieza(verts, caras, color, pesos, linea=0)

    return [
        parche(ancho, 0.0085, z, 0.004 + sobre, col['tinta'], grupos),
        parche(ancho * 0.48, 0.0036, z - 0.0042, -0.007 + sobre * 0.4, col['lengua'], lambda v: {'boca.L': 0.5, 'boca.R': 0.5}, 10, 3),
    ]
