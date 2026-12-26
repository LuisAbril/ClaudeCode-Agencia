"""Una función por peinado. Todas reciben la ficha y devuelven piezas; `casco` da la masa común."""
import math

import comun as c
from mathutils import Vector


def casco(ficha):
    """Pelo como masa propia: casco y mechones en `[x, y, z, radio]`."""
    col, p, craneo = ficha['colores'], ficha['peinado'], ficha['cara']['craneo']
    forma = p.get('casco')

    def nuca(v):
        return v - Vector((0, 0, forma['nuca'] / forma['radios'][2] * max(0, v.y) * (v.z < 0) * -v.z * 2))

    piezas = []
    if forma:
        piezas = [c.bola(forma['centro'], forma['radios'], col[forma.get('color', 'pelo')], 'cabeza', *forma.get('detalle', (46, 24)), forma=nuca)]
        c.recortar(piezas[0], (0, 0, ficha['medidas']['cabeza']), craneo)
    for mechon, color in [(q, 'pelo') for q in p.get('mechones', [])] + [(q, 'mecha') for q in p.get('mechas', [])]:
        piezas.append(c.tubo([q[:3] for q in mechon], [(q[3] * 0.62, q[3]) for q in mechon], col[color], 'cabeza', lados=12, n=14, ref=(0, -1, 0.9)))
    return piezas


def trenza(ficha):
    """Gajos alternos, uno a cada lado, que menguan hasta el lazo."""
    m, col, t = ficha['medidas'], ficha['colores'], ficha['peinado']['trenza']
    puntos = [Vector(p) for p in m['pelo']]
    n, ancho = t['tramos'] * 2, t['ancho']
    eje = [Vector(p) for p in c.curva(puntos, n)]
    piezas = []
    for i in range(n):
        u = (i + 0.5) / n
        centro = eje[i].lerp(eje[i + 1], 0.5)
        d = (eje[i + 1] - eje[i]).normalized()
        a = (Vector((1, 0, 0)) - d * d.x).normalized()
        s = 1 if i % 2 else -1
        r = ancho * (1.05 - 0.22 * u)
        largo = (d * 0.8 + a * s * -0.6).normalized()
        k = u * 4 - 0.5
        j = min(3, max(0, int(k)))
        f = min(1, max(0, k - j)) if j < 3 else 0
        pesos = {f'pelo{j + 1}': 1 - f, **({f'pelo{j + 2}': f} if f else {})}
        q = centro + a * s * r * 0.42
        piezas.append(c.tubo([q - largo * r * 0.85, q, q + largo * r * 0.7], [r * 0.52, r * 0.88, r * 0.46], col['pelo'], lambda v, w=pesos: w, lados=9, n=4, redondeo=2, linea=0.8))
    fin = puntos[-1]
    d = (puntos[-1] - puntos[-2]).normalized()
    return piezas + [
        c.aro(eje[3], eje[4] - eje[2], ancho * 0.8, 0.014, col['acento'], 'pelo1', lados=16, seccion=5),
        c.aro(fin, d, ancho * 0.55, 0.013, col['acento'], 'pelo4', lados=14, seccion=5),
        c.tubo([fin, fin + d * 0.045, fin + d * 0.085 + Vector((0.012, 0, 0)), fin + d * 0.12 + Vector((0.036, 0, 0))], [0.018, 0.034, 0.024, 0.004], col['pelo'], 'pelo4', lados=10, n=8),
    ]


def calva(ficha):
    """Coronilla despejada: barba en masa y mechones a los lados, con gafas de taller sobre la frente."""
    m, col, p, craneo = ficha['medidas'], ficha['colores'], ficha['peinado'], ficha['cara']['craneo']
    piezas = [c.bola(b[:3], b[3:], col['pelo'], 'cabeza', 20, 12) for b in p['masas']]
    for b in piezas:
        c.recortar(b, (0, 0, m['cabeza']), craneo)
    g = p['gafas']
    z, r = g['z'], g['radio']
    frente = Vector((0, -math.cos(math.radians(g['alza'])), math.sin(math.radians(g['alza']))))
    # La goma rodea el cráneo inclinada: sube por delante y baja hacia la nuca.
    q, goma = ficha['cara'].get('cuadra', 2), []
    for i in range(28):
        x, y = math.sin(2 * math.pi * i / 28), -math.cos(2 * math.pi * i / 28)
        k = (g['goma'] + 0.025 * (1 + y)) / (abs(x) ** q + abs(y) ** q) ** (1 / q)
        goma.append(Vector((x * craneo[0] * k, y * craneo[1] * k, z - 0.035 * (1 + y))))
    piezas.append(c.anillo(goma, 0.009, 0.016, col['cuero'], 'cabeza', seccion=5))
    piezas.append(c.tubo([Vector((x, -craneo[1] * g['sale'] - 0.022, z + 0.02)) for x in (-0.03, 0.03)], [0.009] * 2, col['cuero'], 'cabeza', lados=7, n=2, redondeo=1))
    for s in (1, -1):
        hacia = (frente + Vector((s * 0.2, 0, 0))).normalized()
        lente = c.marco(Vector((s * g['separa'], -craneo[1] * g['sale'], z + 0.012)), hacia.orthogonal(), hacia)
        piezas += [c.torno(lente, [(-0.05, r * 0.86), (0.0, r * 0.92), (0.004, r), (0.02, r), (0.025, r * 0.93)], col['cuero'], 'cabeza', 18),
                   c.torno(lente, [(0.024, r * 0.76), (0.03, r * 0.7)], col['cristal'], 'cabeza', 18, 0.6)]
        brillo = lente @ Vector((0, 0, 0.034))
        lado = Vector((1, 0, 0))
        arriba = hacia.cross(lado)
        piezas += [c.tubo([brillo + (lado * (dx - 0.25) - arriba * 0.3) * r, brillo + (lado * (dx + 0.15) + arriba * 0.3) * r], [g2] * 2, col['blanco'], 'cabeza', lados=5, n=1, redondeo=1, linea=0)
                   for dx, g2 in ((-0.08, 0.006), (0.22, 0.004))]
    return piezas


def mechones(ficha):
    """Todo el peinado está en el casco y los mechones."""
    return []


def rizos(ficha):
    """Bolas repartidas sobre el casco, sin tapar la cara, y caracoles sueltos en la frente."""
    col, p = ficha['colores'], ficha['peinado']
    casco, r, piezas = p['casco'], p['rizos'], []
    for i in range(r['cuantos']):
        # Espiral de Fibonacci: reparte sin huecos ni filas. El tamaño varía para que no parezca un molde.
        z = 1 - 2 * (i + 0.5) / r['cuantos']
        x = i * 2.39996
        v = Vector((math.cos(x) * math.sqrt(1 - z * z), math.sin(x) * math.sqrt(1 - z * z), z))
        if v.z < r['desde'] or (v.y < -0.35 and v.z < r['frente']):
            continue
        g = r['radio'] * (1 + 0.22 * math.sin(i * 7.3))
        piezas.append(c.bola(Vector(casco['centro']) + v * Vector(casco['radios']) * 0.97, (g, g, g * 0.92), col['pelo'], 'cabeza', 9, 6, linea=0.8))
    for x, y, z, g in r['caracoles']:
        vuelta = [Vector((x, y, z)) + Vector((math.cos(a) * g * k, -0.012 * k, math.sin(a) * g * k)) for a, k in ((0.8 * j, 1 - 0.085 * j) for j in range(11))]
        piezas.append(c.tubo(vuelta, [g * 0.42] * 8 + [g * 0.36, g * 0.3, g * 0.2], col['pelo'], 'cabeza', lados=6, n=18, redondeo=1, linea=0.7))
    return piezas


def monos(ficha):
    """Moños enroscados: vueltas de mecha que menguan, con una goma en la base."""
    col, piezas = ficha['colores'], []
    for x, y, z, r, dx, dy in ficha['peinado']['monos']:
        eje = Vector((dx, dy, 1)).normalized()
        base = Vector((x, y, z))
        piezas.append(c.aro(base - eje * r * 0.25, eje, r * 0.62, r * 0.2, col['acento'], 'cabeza', lados=16, seccion=5, linea=0.7))
        for alto, ancho, g in ((0.2, 0.62, 0.46), (0.72, 0.42, 0.42)):
            piezas.append(c.aro(base + eje * r * alto + Vector((0.06, 0, 0)) * r, eje + Vector((0.16, 0.1, 0)), r * ancho, r * g, col['pelo'], 'cabeza', lados=20, seccion=8))
        piezas.append(c.bola(base + eje * r * 1.1, (r * 0.36,) * 3, col['pelo'], 'cabeza', 12, 8))
    return piezas


def melena(ficha):
    """Media melena de corte recto: una pared de pelo, con ondas de mechón, que rodea la nuca y cierra hacia las mejillas."""
    col, m = ficha['colores'], ficha['peinado']['melena']
    (cx, cy, arriba), (rx, ry), abajo = m['centro'], m['radios'], m['corte']

    def pared(u, v):
        x = 2 * u - 1
        a, baja = math.radians(m['abre']) * x, max(0, 1 - v)
        k = 1 + m['vuelo'] * math.sin(baja * 2.2) + 0.03 * abs(math.cos(a * 4)) * baja
        return Vector((cx + rx * k * math.sin(a), cy + ry * k * math.cos(a), abajo + (arriba - abajo) * v + m['diagonal'] * math.sin(a) * baja))
    return [c.lamina(pared, 36, 6, m['grueso'], col['pelo'], 'cabeza')]


def gorro(ficha):
    """Gorro de papel plegado: dos hojas que se juntan arriba y en los picos, con el doblez vuelto hacia fuera."""
    col, g = ficha['colores'], ficha['peinado']['gorro']
    (x0, y0, z0), w, fondo = g['centro'], g['medio'], g['fondo']
    ladeo = c.giro(g['cabeceo'], g['ladeo'], 0).to_matrix()

    def hoja(s, alto, sale):
        def punto(u, v):
            x = 2 * u - 1
            perfil = alto(abs(x))
            y = s * (fondo * math.sqrt(max(0, 1 - x * x)) * (1 - 0.97 * v * perfil / g['alto']) + sale)
            return Vector((x0, y0, z0)) + ladeo @ Vector((x * w * (1 + 0.1 * v), y, perfil * v))
        return punto

    def pico(x):
        return g['alto'] * (0.42 + 0.58 * max(0, 1 - x / 0.62)) + 0.05 * x**3

    def doblez(x):
        return g['alto'] * 0.36 + 0.05 * x**3
    return [c.lamina(hoja(s, pico, 0), 14, 4, 0.01, col['papel'], 'cabeza') for s in (1, -1)] + \
           [c.lamina(hoja(s, doblez, 0.012), 14, 2, 0.01, col['papel'], 'cabeza') for s in (1, -1)]


def turbante(ficha):
    """Pañuelo en espiral: vueltas de tela que se vencen hacia un lado, sobre un casco del mismo color, con un broche."""
    col, t = ficha['colores'], ficha['peinado']['turbante']
    x, y, z, r = t['broche']
    return [c.aro((x0, t['y'], z0), (ladeo, cabeceo, 1), radio, grosor, col['tela'], 'cabeza', lados=30, seccion=8, achatado=t['achatado'])
            for x0, z0, radio, grosor, ladeo, cabeceo in t['vueltas']] + [
        c.bola((x, y, z), (r, r * 0.5, r * 1.25), col['cuero'], 'cabeza', 14, 8, linea=0.8),
        c.bola((x, y - r * 0.35, z), (r * 0.4, r * 0.3, r * 0.55), col['acento'], 'cabeza', 10, 6, linea=0),
    ]


PEINADOS = {'trenza': trenza, 'mechones': mechones, 'rizos': rizos, 'monos': monos, 'melena': melena, 'gorro': gorro, 'turbante': turbante, 'calva': calva}
