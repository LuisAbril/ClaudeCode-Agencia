"""Tres funciones por accesorio: cómo es, cómo se maneja y dónde gira cada pieza.

La segunda devuelve quién lleva cada pieza, qué hacen las manos con ella al trabajar y, si se puede dar, cómo se sostiene al entregar.
"""
import math

import comun as c
from comun import giro, marco, mezcla
from figura import contorno, pesos_cuerpo, radio, sobre_cuerpo
from mathutils import Matrix, Vector


def eje_lupa(ficha):
    """Del enganche al centro de la lente: el mango cae junto al pecho y la lente descansa en la barriga."""
    l, z = ficha['accesorio'], ficha['medidas']['colgante'][2]
    enganche = Vector(ficha['medidas']['colgante'])
    baja = z - l['mango'] - l['radio'] - 0.012
    # El borde inferior es lo que toca, donde el cuerpo es más ancho.
    lente = Vector((0, -ficha['fondo'] * max(radio(ficha, baja + d) for d in (-l['radio'], 0, l['radio'])) - l['grosor'], baja))
    return enganche, lente, (lente - enganche).normalized()


def lupa(ficha):
    m, col, l = ficha['medidas'], ficha['colores'], ficha['accesorio']
    enganche, lente, baja = eje_lupa(ficha)
    normal = baja.cross(Vector((1, 0, 0))).normalized()
    ancho = Vector((1, 0, 0))
    piezas = [
        c.tubo([enganche + baja * 0.012, enganche + baja * 0.04, enganche + baja * (0.012 + l['mango'])], [0.012, 0.016, 0.012], col['mango'], 'colgante', lados=10, n=5),
        c.aro(lente, normal, l['radio'], l['grosor'], col['acento'], 'colgante', lados=26, seccion=5),
        c.aro(enganche, normal, 0.009, 0.004, col['acento'], 'colgante', lados=12, linea=0.6),
        c.bola(lente, (1, 1, 1), col['cristal'], 'colgante', 24, 4, 'cristal', forma=lambda v: (ancho * v.x - baja * v.z) * l['radio'] + normal * v.y * 0.004),
        # Dos trazos de brillo que asoman por las dos caras del cristal.
        *[c.tubo([lente + ancho * (a - 0.014) + baja * (b + 0.018), lente + ancho * (a + 0.014) + baja * (b - 0.018)], [g, g], col['blanco'], 'colgante', lados=6, n=2, redondeo=1, linea=0)
          for a, b, g in ((-0.022, -0.008, 0.006), (-0.003, -0.004, 0.005))],
    ]
    return piezas + cordon(ficha, enganche)


def cordon(ficha, enganche):
    """Un lazo sobre los hombros que no se mueve del pecho y, desde el nudo, un solo cabo hasta lo que cuelga."""
    m, col, l, piezas = ficha['medidas'], ficha['colores'], ficha['accesorio'], []
    g, nudo, cuello = l['cordon'], l['nudo'], m['cuello'] + 0.03

    def sobre(angulo, z):
        r, x = max(radio(ficha, z), radio(ficha, ficha['huso'][-1][0]) + 0.014) + g, math.radians(angulo)
        return Vector((r * math.sin(x), -(r if z > m['cuello'] else r * ficha['fondo']) * math.cos(x), z))

    for s in (1, -1):
        piezas.append(c.tubo([sobre(180, cuello + 0.006), sobre(130 * s, cuello + 0.004), sobre(80 * s, cuello - 0.01), sobre(40 * s, (cuello + nudo) / 2), sobre(4 * s, nudo)],
                             [g] * 5, col['cordon'], 'pecho', lados=5, n=12, redondeo=1, linea=0.6))
    inicio = sobre(0, nudo)
    largo = inicio.z - enganche.z

    def pesos(v):
        f = c.suave((inicio.z - v.z) / largo)
        return {'pecho': 1 - f, 'colgante': f}
    return piezas + [
        c.bola(inicio, (g * 1.8, g * 1.5, g * 1.8), col['cordon'], 'pecho', 8, 5, linea=0.6),
        # Con la lupa en alto este cabo se vuelve del revés y solo se ve su contorno: por eso el cordón es de color tinta.
        c.tubo([inicio, inicio.lerp(enganche, 0.5), enganche], [g] * 3, col['cordon'], pesos, lados=5, n=12, redondeo=1, linea=0.4),
    ]


def agarre_lupa(rig, ficha):
    """Transformación que lleva la lupa colgada a la palma derecha, con la lente hacia el pulgar."""
    m = ficha['medidas']
    h = {b.name: b.matrix_local.translation for b in rig.data.bones}
    d = (h['dedos.R'] - h['mano.R']).normalized()
    palma = Vector((1, 0, 0))
    palma = (palma - d * palma.dot(d)).normalized()
    canto = Vector((0, -1, 0))
    canto = (canto - d * canto.dot(d)).normalized()
    enganche, _, baja = eje_lupa(ficha)
    normal = baja.cross(Vector((1, 0, 0))).normalized()
    centro = h['mano.R'] + (d * 0.42 + palma * 0.2) * m['mano']
    destino = Matrix((canto, palma, canto.cross(palma))).transposed()
    origen = Matrix((baja, normal, baja.cross(normal))).transposed()
    return Matrix.Translation(centro) @ (destino @ origen.transposed()).to_4x4() @ Matrix.Translation(-(enganche + baja * 0.018))


def ante_cara(p, punto):
    """Un punto medido con la cabeza en reposo, visto desde el pecho en la pose actual."""
    d = p.resolver()
    return d['pecho'].inverted() @ d['cabeza'] @ punto


def apoyar(p, l, punto, dedos, mira, cierre, codo):
    """Pone la palma sobre un punto de un mueble. Todo en ejes del personaje y en metros desde sus pies, se mueva como se mueva el cuerpo."""
    o, s, pecho = p.origen, c.LADOS[l], p.resolver()['pecho']
    vuelta = pecho.to_3x3().inverted()
    dedos, mira = ((v.x * s, v.y, v.z) for v in (vuelta @ Vector(dedos), vuelta @ Vector(mira)))
    largo = o[f'dedos.{l}'] - o[f'mano.{l}']
    # El centro de la palma: a la altura de los nudillos y por su cara de dentro.
    fuera = Vector((-s, 0, 0))
    fuera = (fuera - largo * fuera.dot(largo) / largo.length_squared).normalized()
    muneca = pecho.inverted() @ Vector(punto) - c.orientar(largo, l, dedos, mira) @ (largo + fuera * largo.length * 0.24)
    x, y, z = (muneca - o[f'brazo.{l}']) / p.brazo
    p.mano(l, (x * s, y, z), dedos, mira, cierre=cierre, pulgar=10, codo=codo)


def llevar(p, l, agarre, punto, meta, dedos, palma):
    """Posición de la muñeca que deja ese punto del accesorio en `meta`, los dos medidos con el personaje en reposo."""
    o = p.origen
    muneca = meta - c.orientar(o[f'dedos.{l}'] - o[f'mano.{l}'], l, dedos, palma) @ (agarre @ punto - o[f'mano.{l}'])
    x, y, z = (muneca - o[f'brazo.{l}']) / p.brazo
    return x * c.LADOS[l], y, z


def preparar_lupa(rig, ficha):
    agarre = agarre_lupa(rig, ficha)

    def manejar(p, canal, guion):
        """La lente va y viene de delante del ojo. La mano queda junto a la mejilla, con la palma al frente, para no tapar la boca."""
        a = guion['agarre']
        ante_ojo = llevar(p, 'R', agarre, eje_lupa(ficha)[1], ante_cara(p, p.origen['ojo.R'] + Vector((0, -0.075, 0))), a['dedos'], a['palma'])
        p.sujeta['colgante'] = ('mano.R', agarre)
        p.mano('R', mezcla(a['aparta'], ante_ojo, canal('lupa')), a['dedos'], a['palma'], cierre=a['cierre'], pulgar=a['pulgar'], codo=a['codo'])
    return {}, manejar, None


def sin_pivotes(ficha):
    """Lo que cuelga de un cordón gira en su enganche, que ya está en las medidas."""
    return {}


# --- Piezas que se modelan en su propio marco y las manos cogen por el origen ---

def palma(rig, ficha, l, eje, a=0.42, b=0.2):
    """Marco de la mano: el accesorio sigue el `canto` (hacia el pulgar), los `dedos` o la `palma`. a y b, a lo largo y fuera de la palma."""
    h = {n: rig.data.bones[f'{n}.{l}'].matrix_local.translation for n in ('mano', 'dedos')}
    d = (h['dedos'] - h['mano']).normalized()
    fuera = Vector((-c.LADOS[l], 0, 0))
    fuera = (fuera - d * fuera.dot(d)).normalized()
    pulgar = Vector((0, -1, 0))
    pulgar = (pulgar - d * pulgar.dot(d)).normalized()
    y, z = {'canto': (fuera, pulgar), 'dedos': (fuera, d), 'palma': (-pulgar, fuera)}[eje]
    return marco(h['mano'] + (d * a + fuera * b) * ficha['medidas']['mano'], y, z)


def coger(p, l, lugares):
    """La mano se queda con cada pieza donde esté: así la sigue también entre claves y al cambiar de clip."""
    d = p.resolver()
    for hueso, lugar in lugares(d).items():
        p.sujeta[hueso] = (f'mano.{l}', d[f'mano.{l}'].inverted() @ lugar)


def cinturon(ficha, z, color, alto=0.02):
    return c.anillo(contorno(ficha, float(z), 0.006), 0.008, alto, color, pesos_cuerpo(ficha))


def marcos_enchufe(ficha):
    a = ficha['accesorio']
    return [marco(sobre_cuerpo(ficha, g, a['cinturon'] - 0.03, 0.055 * a['talla']), sobre_cuerpo(ficha, g, a['cinturon'], -1) - sobre_cuerpo(ficha, g, a['cinturon']), (0, 0, -1))
            for g in a['cuelgan']]


def enchufe(ficha):
    """Clavija y toma, cada una con su rabo de cable, y el rollo de cable en el cinturón."""
    col, a = ficha['colores'], ficha['accesorio']
    # Se agranda aquí y no en el marco, para que la mano no cambie de escala.
    macho, hembra = (m @ Matrix.Scale(a['talla'], 4) for m in marcos_enchufe(ficha))

    def rabo(m, s):
        return [m @ Vector(p) for p in ((0, 0, -0.03), (0, 0, -0.06), (0.014 * s, 0.008, -0.085), (0.036 * s, 0.02, -0.08), (0.042 * s, 0.026, -0.05))]
    piezas = [
        cinturon(ficha, a['cinturon'], col['cuero']),
        c.bola(sobre_cuerpo(ficha, 0, a['cinturon'], 0.012), (0.034, 0.012, 0.028), col['acento'], pesos_cuerpo(ficha), 12, 6),
        c.torno(macho, [(-0.04, 0.012), (-0.036, 0.018), (-0.012, 0.02), (-0.006, 0.04), (0.0, 0.044), (0.036, 0.044), (0.042, 0.04)], col['acento'], 'colgante', 14),
        *[c.torno(macho @ Matrix.Translation((x, 0, 0)), [(0.04, 0.009), (0.08, 0.009), (0.086, 0.005)], col['metal'], 'colgante', 8, 0.7) for x in (-0.02, 0.02)],
        c.tubo(rabo(macho, 1), [0.0095] * 5, col['tinta'], 'colgante', lados=7, n=10, redondeo=1, linea=0.6),
        c.torno(hembra, [(-0.04, 0.014), (-0.036, 0.02), (-0.012, 0.022), (-0.006, 0.05), (0.0, 0.054), (0.03, 0.054), (0.036, 0.05)], col['blanco'], 'pelo1', 16),
        c.torno(hembra, [(0.034, 0.04), (0.04, 0.036)], col['metal'], 'pelo1', 14, 0.5),
        *[c.torno(hembra @ Matrix.Translation((x, 0, 0)), [(0.036, 0.01), (0.043, 0.009)], col['tinta'], 'pelo1', 8, 0) for x in (-0.02, 0.02)],
        c.tubo(rabo(hembra, -1), [0.0095] * 5, col['cable'], 'pelo1', lados=7, n=10, redondeo=1, linea=0.6),
    ]
    for g, color in a['rollos']:
        centro, fuera = sobre_cuerpo(ficha, g, a['cinturon'] - 0.055, 0.022), sobre_cuerpo(ficha, g, a['cinturon'], 1) - sobre_cuerpo(ficha, g, a['cinturon'])
        piezas += [c.aro(centro + fuera * 0.012 * i + Vector((0, 0, 0.004 * i)), fuera + Vector((0, 0, 0.1 * i)), 0.05 - 0.004 * i, 0.0105, col[color], pesos_cuerpo(ficha), lados=14, seccion=4, linea=0.7)
                   for i in range(-1, 2)]
    return piezas


def preparar_enchufe(rig, ficha):
    piezas = dict(zip('LR', zip(('colgante', 'pelo1'), marcos_enchufe(ficha))))
    agarres = {l: palma(rig, ficha, l, 'palma', 0.5, 0.36) @ m.inverted() for l, (_, m) in piezas.items()}

    tope = 0.042 * ficha['accesorio']['talla']

    def manejar(p, canal, guion):
        """`union`: separación entre las manos, adelanto, altura e inclinación de la pareja."""
        sep, y, z, inclina = canal('union')
        for l, s in c.LADOS.items():
            hueso, m = piezas[l]
            p.sujeta[hueso] = (f'mano.{l}', agarres[l])
            # Las puntas se tocan cuando `sep` es 0.
            meta = Vector(((sep + tope) * s, y, z + (sep + tope) * s * inclina))
            dedos, mira = (0, -0.9, 0.42), (-1, 0, -inclina * s)
            p.mano(l, llevar(p, l, agarres[l], m.translation, meta, dedos, mira), dedos, mira, cierre=48, pulgar=30, codo=(1, 0.2, -0.5))

    def dar(p):
        p.sujeta.update({hueso: (f'mano.{l}', agarres[l]) for l, (hueso, _) in piezas.items()})
    return {'colgante': ('cadera', Matrix()), 'pelo1': ('cadera', Matrix())}, manejar, dar


def pivotes_enchufe(ficha):
    return {h: m.translation for h, m in zip(('colgante', 'pelo1'), marcos_enchufe(ficha))}


def tomar(p, l, agarre, m, punto, dedos, mira, cierre=50, pulgar=20, codo=(1, 0.2, -0.5)):
    """Lleva la mano a donde el origen del accesorio queda en `punto`, visto desde el pecho en reposo."""
    p.mano(l, llevar(p, l, agarre, m.translation, Vector(punto), dedos, mira), dedos, mira, cierre=cierre, pulgar=pulgar, codo=codo)


def junto_al_cuerpo(ficha, grados, z, sale, hacia=(0, 0, 1)):
    """Marco de algo que se lleva pegado al cuerpo, con la cara hacia fuera."""
    dentro = sobre_cuerpo(ficha, grados, z) - sobre_cuerpo(ficha, grados, z, 1)
    return marco(sobre_cuerpo(ficha, grados, z, sale), dentro, hacia)


# Tomás: silbato de latón al cuello

def marco_silbato(ficha):
    return marco(ficha['medidas']['colgante'], (1, 0, 0), (0, 0, -1))


def silbato(ficha):
    col, m, t = ficha['colores'], marco_silbato(ficha), ficha['accesorio']['talla']
    caja = m @ marco((0, 0, 0.062 * t), (0, 0, 1), (1, 0, 0))
    return [
        c.torno(caja, [(-0.024 * t, 0.034 * t), (-0.019 * t, 0.04 * t), (0.019 * t, 0.04 * t), (0.024 * t, 0.034 * t)], col['acento'], 'colgante', 18),
        c.tubo([m @ Vector((0, y * t, z * t)) for y, z in ((-0.01, 0.034), (-0.05, 0.034), (-0.09, 0.034))], [(0.012 * t, 0.019 * t)] * 3, col['acento'], 'colgante', lados=10, n=4, redondeo=1),
        c.torno(caja, [(-0.026 * t, 0.017 * t), (0.026 * t, 0.017 * t)], col['tinta'], 'colgante', 12, 0),
        c.aro(m @ Vector((0, 0, 0.012)), (0, 1, 0), 0.012, 0.004, col['acento'], 'colgante', lados=12, linea=0.6),
    ] + cordon(ficha, m.translation)


def preparar_silbato(rig, ficha):
    m, t = marco_silbato(ficha), ficha['accesorio']['talla']
    agarre = palma(rig, ficha, 'R', 'dedos', 0.86, 0.12) @ m.inverted()
    boquilla = m @ Vector((0, -0.092 * t, 0.034 * t))

    def manejar(p, canal, guion):
        a = guion['agarre']
        en_boca = llevar(p, 'R', agarre, boquilla, ante_cara(p, p.origen['boca'] + Vector((0, -0.004, 0))), a['dedos'], a['palma'])
        p.sujeta['colgante'] = ('mano.R', agarre)
        p.mano('R', mezcla(a['aparta'], en_boca, canal('silbato')), a['dedos'], a['palma'], cierre=30, pulgar=30, codo=(1, 0.1, -0.6))
    return {}, manejar, None


# Vera: cinturón de fichas

def ficha_de_papel(m, a, col, banda, pesos):
    w, h = a['ancho'], a['alto']
    return [c.lamina(lambda u, v: m @ Vector(((u - 0.5) * w, 0, v * h)), 2, 2, 0.006, col['blanco'], pesos, linea=0.7),
            c.caja(m, (0, 0, h * 0.8), (w * 0.38, 0.0045, h * 0.07), col[banda], pesos),
            *[c.caja(m, (-w * 0.08, 0, h * f), (w * 0.3, 0.004, h * 0.022), col['tinta'], pesos) for f in (0.56, 0.4)]]


def marcos_fichas(ficha):
    a = ficha['accesorio']
    return [junto_al_cuerpo(ficha, g, a['cinturon'] - 0.02, 0.02) for g in a['cuelgan']]


def fichas(ficha):
    col, a, pesos = ficha['colores'], ficha['accesorio'], pesos_cuerpo(ficha)
    suelta, abanico = marcos_fichas(ficha)
    piezas = [cinturon(ficha, a['cinturon'], col['cuero'], 0.03), *ficha_de_papel(suelta, a, col, 'acento', 'colgante')]
    for i, banda in enumerate(('ribete', 'coral', 'acento')):
        giro = Matrix.Rotation(math.radians(26 * (i - 1)), 4, 'Y')
        piezas += ficha_de_papel(abanico @ Matrix.Translation((0, 0.009 * i, 0)) @ giro, a, col, banda, 'pelo1')
    for g, banda in a['puestas']:
        piezas += ficha_de_papel(junto_al_cuerpo(ficha, g, a['cinturon'] - 0.03, 0.012), {'ancho': 0.07, 'alto': 0.085}, col, banda, pesos)
    return piezas


def preparar_fichas(rig, ficha):
    suelta, abanico = marcos_fichas(ficha)
    agarres = {'R': palma(rig, ficha, 'R', 'dedos', 0.72, 0.16) @ suelta.inverted(), 'L': palma(rig, ficha, 'L', 'dedos', 0.62, 0.2) @ abanico.inverted()}

    def manejar(p, canal, guion):
        for l, hueso, m in (('R', 'colgante', suelta), ('L', 'pelo1', abanico)):
            v = canal(f'ficha.{l}')
            p.sujeta[hueso] = (f'mano.{l}', agarres[l])
            tomar(p, l, agarres[l], m, v[:3], v[3:6], v[6:9], 42)

    def dar(p):
        p.sujeta.update({'colgante': ('mano.R', agarres['R']), 'pelo1': ('mano.L', agarres['L'])})
    return {'colgante': ('torso', Matrix()), 'pelo1': ('torso', Matrix())}, manejar, dar


def pivotes_fichas(ficha):
    return {h: m.translation for h, m in zip(('colgante', 'pelo1'), marcos_fichas(ficha))}


# Nico: tira de película al hombro y tijeras

def tira(camino, ancho, col, pesos, cada=0.05):
    """Película: banda oscura con fotogramas y perforaciones, a lo largo de unos puntos."""
    largo = sum((Vector(b) - Vector(a)).length for a, b in zip(camino, camino[1:]))
    n = 24
    eje = [Vector(p) for p in c.curva(camino, n)]

    def en(v):
        i = min(max(int(v * n), 0), n - 1)
        return eje[i] + (eje[i + 1] - eje[i]) * (v * n - i)
    piezas = [c.lamina(lambda u, v: en(v) + Vector(((u - 0.5) * ancho, 0, 0)), 1, max(2, round(largo / 0.05)), 0.007, col['tira'], pesos)]
    cuantos = round(largo / cada)
    for i in range(cuantos):
        v = (i + 0.5) / cuantos
        d = (en(v + 0.02) - en(v - 0.02)).normalized()
        m = c.marco(en(v), Vector((1, 0, 0)).cross(d) * -1, d)
        piezas.append(c.caja(m, (0, 0, 0), (ancho * 0.27, 0.0055, cada * 0.36), col['fotograma' if i % 3 else 'acento'], pesos))
        piezas += [c.caja(m, (x * ancho * 0.4, 0, z * cada * 0.25), (ancho * 0.045, 0.005, cada * 0.1), col['blanco'], pesos) for x in (1, -1) for z in (1, -1)]
    return piezas


def marcos_pelicula(ficha):
    a = ficha['accesorio']
    return Vector(a['hombro'][-1]), junto_al_cuerpo(ficha, *a['tijeras'], 0.02, (0, 0, -1))


def pelicula(ficha):
    col, a = ficha['colores'], ficha['accesorio']
    punta, tijera = marcos_pelicula(ficha)
    corte, fin = punta - Vector((0, 0, a['largo'] * 0.6)), punta - Vector((0, 0, a['largo']))
    piezas = tira(a['hombro'], a['ancho'], col, 'pecho') + tira([punta, punta.lerp(corte, 0.5), corte], a['ancho'], col, 'colgante') + tira([corte, corte.lerp(fin, 0.5), fin], a['ancho'], col, 'pelo2')
    for hueso, s in (('pelo1', 1), ('pelo3', -1)):
        def en(x, z, s=s):
            return tijera @ Vector((x * s, 0.004 * s, z))
        piezas += [c.tubo([en(-0.004, 0.05), en(0.006, 0.1), en(0.002, 0.155)], [(0.004, 0.013), (0.004, 0.012), (0.003, 0.003)], col['metal'], hueso, lados=8, n=5, redondeo=1, linea=0.7),
                   c.tubo([en(-0.004, 0.055), en(0.01, 0.03), en(0.018, 0.02)], [0.008] * 3, col['mango'], hueso, lados=7, n=3, redondeo=1, linea=0.7),
                   c.aro(en(0.026, 0.0), tijera.to_3x3() @ Vector((0, 1, 0)), 0.021, 0.0075, col['mango'], hueso, lados=14, seccion=5, linea=0.7)]
    return piezas


def preparar_pelicula(rig, ficha):
    punta, _ = marcos_pelicula(ficha)
    cuelga = Matrix.Translation(punta)
    agarre_tira = palma(rig, ficha, 'L', 'dedos', 0.8, 0.14) @ cuelga.inverted()

    def cuelga_tira(p):
        """La tira cuelga a plomo de la mano aunque el cuerpo se incline."""
        def lugares(d):
            lugar = Matrix.Translation(d['mano.L'] @ agarre_tira @ punta - punta)
            return {'colgante': lugar, 'pelo2': lugar}
        coger(p, 'L', lugares)

    return {'pelo1': ('torso', Matrix()), 'pelo3': ('torso', Matrix()), 'pelo2': ('pecho', Matrix()), 'colgante': ('pecho', Matrix())}, None, cuelga_tira


def pivotes_pelicula(ficha):
    punta, tijera = marcos_pelicula(ficha)
    eje = tijera @ Vector((0, 0, 0.055))
    return {'colgante': punta, 'pelo2': punta - Vector((0, 0, ficha['accesorio']['largo'] * 0.6)), 'pelo1': eje, 'pelo3': eje}


# Leo: lámina que asoma del bolsillo del delantal

def marco_lamina(ficha):
    a = ficha['accesorio']
    return junto_al_cuerpo(ficha, a['grados'], a['z'], a['sale'], a['hacia'])


def lamina(ficha):
    col, a, m = ficha['colores'], ficha['accesorio'], marco_lamina(ficha)
    w, h = a['ancho'] / 2, a['alto'] / 2
    dibujo = [((0, h * 0.28), (w * 0.8, h * 0.52), 'coral'), ((-w * 0.2, -h * 0.5), (w * 0.6, h * 0.07), 'tinta'), ((-w * 0.35, -h * 0.72), (w * 0.45, h * 0.05), 'tinta')]
    luna = m @ marco((w * 0.25, 0, h * 0.35), (0, 0, 1), (0, 1, 0))
    return [
        c.lamina(lambda u, v: m @ Vector(((2 * u - 1) * w, 0, (2 * v - 1) * h)), 3, 3, 0.007, col['blanco'], 'colgante'),
        *[c.caja(m, (x, 0, z), (dx, 0.005, dz), col[color], 'colgante') for (x, z), (dx, dz), color in dibujo],
        c.torno(luna, [(-0.0062, w * 0.36), (0.0062, w * 0.36)], col['acento'], 'colgante', 16, 0),
    ]


def preparar_lamina(rig, ficha):
    m = marco_lamina(ficha)

    def manejar(p, canal, guion):
        """`hoja`: dónde está la lámina sobre la mesa, en metros desde los pies, y cuánto gira. Va tumbada, a derechas para él."""
        x, y, z, vuelta = canal('hoja')
        lamina_a_la_mesa = Matrix.Translation((x, y, z)) @ giro(0, 0, vuelta).to_matrix().to_4x4() @ marco((0, 0, 0), (0, 0, -1), (0, -1, 0)) @ m.inverted()
        coger(p, 'R', lambda _: {'colgante': lamina_a_la_mesa})

    pie = m @ Matrix.Translation((0, 0, -ficha['accesorio']['alto'] / 2))

    def dar(p):
        p.sujeta['colgante'] = ('mano.L', palma(rig, ficha, 'L', 'dedos', 0.66, 0.16) @ pie.inverted())
    return {'colgante': ('torso', Matrix())}, manejar, dar


def pivotes_lamina(ficha):
    return {'colgante': marco_lamina(ficha).translation}


# Cala: una chispa prendida en el pecho que salta cuando llega la idea

def estrella(m, radio, grueso, color, pesos, puntas=5, linea=1):
    """Estrella blanda: un disco cuyo borde ondula."""
    n = puntas * 6
    anillos = [(-1, 0.35), (-0.75, 0.72), (0, 1), (0.75, 0.72), (1, 0.35)]
    verts = [m @ Vector((math.sin(x) * radio * r * k, y * grueso, math.cos(x) * radio * r * k))
             for y, r in anillos for x in (2 * math.pi * i / n for i in range(n)) for k in [0.72 + 0.28 * math.cos(puntas * x)]]
    fin = len(verts)
    caras = c.rejilla(len(anillos), n) + [(fin, (k + 1) % n, k) for k in range(n)] + [(fin + 1, fin - n + k, fin - n + (k + 1) % n) for k in range(n)]
    return c.cerrar(c.pieza(verts + [m @ Vector((0, -grueso * 1.1, 0)), m @ Vector((0, grueso * 1.1, 0))], caras, color, pesos, linea=linea))


def marco_chispa(ficha):
    a = ficha['accesorio']
    return junto_al_cuerpo(ficha, a['grados'], a['z'], 0.016)


def chispa(ficha):
    a, m, col = ficha['accesorio'], marco_chispa(ficha), ficha['colores']
    return [estrella(m, a['radio'], 0.014, col['acento'], 'colgante'), estrella(m, a['radio'] * 0.45, 0.018, col['blanco'], 'colgante', linea=0)]


def preparar_chispa(rig, ficha):
    m = marco_chispa(ficha)

    def manejar(p, canal, guion):
        """`chispa`: cuánto se separa del pecho, tamaño y giro."""
        x, y, z, talla, vuelta = canal('chispa')
        p.sujeta['colgante'] = ('pecho', Matrix.Translation(Vector((x, y, z))) @ m @ Matrix.Rotation(math.radians(vuelta), 4, 'Y') @ Matrix.Scale(talla, 4) @ m.inverted())

    def dar(p):
        p.sujeta['colgante'] = ('mano.R', palma(rig, ficha, 'R', 'dedos', 1.3, 0.1) @ Matrix.Scale(1.8, 4) @ m.inverted())
    return {'colgante': ('pecho', Matrix())}, manejar, dar


def pivotes_chispa(ficha):
    return {'colgante': marco_chispa(ficha).translation}


# Marta: regla plegable de cinco tramos

TRAMOS = ('colgante', 'pelo1', 'pelo2', 'pelo3', 'pelo4')


def marcos_regla(ficha):
    a = ficha['accesorio']
    m = junto_al_cuerpo(ficha, a['grados'], a['z'], 0.03, (0, 0, -1))
    return [m @ Matrix.Translation((0, -0.009 * i, 0)) for i in range(len(TRAMOS))]


def regla(ficha):
    col, a = ficha['colores'], ficha['accesorio']
    l, w, piezas = a['largo'], a['ancho'] / 2, []
    for i, (hueso, m) in enumerate(zip(TRAMOS, marcos_regla(ficha))):
        piezas.append(c.lamina(lambda u, v: m @ Vector(((2 * u - 1) * w, 0, l * v)), 1, 2, 0.008, col['acento' if i % 2 else 'regla'], hueso, linea=0.8))
        piezas += [c.caja(m, (w * (0.55 if k % 2 else 0.35), 0, l * (k + 1) / 8), (w * (0.4 if k % 2 else 0.6), 0.0052, 0.0022), col['tinta'], hueso) for k in range(7)]
        piezas.append(c.torno(m @ marco((0, 0, 0.006), (0, 0, 1), (0, 1, 0)), [(-0.007, w * 0.5), (0.007, w * 0.5)], col['metal'], hueso, 8, 0.4))
    return piezas


def preparar_regla(rig, ficha):
    reposo, l = marcos_regla(ficha), ficha['accesorio']['largo'] - 0.012
    n = len(TRAMOS)
    yemas = {s: palma(rig, ficha, s, 'dedos', 0.82, 0.16).translation for s in c.LADOS}

    def manejar(p, canal, guion):
        """La regla va de una mano a la otra: al separarlas, el zigzag se estira hasta quedar recto."""
        def lugares(d):
            a, b = d['mano.R'] @ yemas['R'], d['mano.L'] @ yemas['L']
            paso = (b - a) / n
            fondo, arriba = (d['pecho'].to_3x3() @ Vector(v) for v in ((0, 1, 0), (0, 0, 1)))
            # Medido desde el pecho y no desde las manos: si estas se juntan, el zigzag no se da la vuelta.
            arriba = (arriba - paso * arriba.dot(paso) / max(paso.length_squared, 1e-6)).normalized()
            alto = math.sqrt(max(0, l**2 - paso.length_squared))
            puntos = [a + paso * i + arriba * alto * (i % 2 - 0.5) for i in range(n + 1)]
            return {hueso: marco(puntos[i] + fondo * (0.009 * (i % 2)), fondo, puntos[i + 1] - puntos[i]) @ reposo[i].inverted() for i, hueso in enumerate(TRAMOS)}
        coger(p, 'R', lugares)

    def dar(p):
        plegada = palma(rig, ficha, 'R', 'dedos', 0.6, 0.22) @ reposo[0].inverted()
        p.sujeta.update({h: ('mano.R', plegada) for h in TRAMOS})
    return {h: ('torso', Matrix()) for h in TRAMOS}, manejar, dar


def pivotes_regla(ficha):
    return {h: m.translation for h, m in zip(TRAMOS, marcos_regla(ficha))}


# Olga: maletín redondo, siempre en la mano izquierda

def marco_maletin(ficha):
    """El mismo que tendrá la mano: el maletín se modela ya agarrado."""
    m = ficha['medidas']
    d = (Vector(m['muneca']) - Vector(m['codo'])).normalized()
    fuera = Vector((-1, 0, 0))
    fuera = (fuera - d * fuera.dot(d)).normalized()
    return marco(Vector(m['muneca']) + (d * 0.5 + fuera * 0.2) * m['mano'], fuera, d)


def maletin(ficha):
    col, a, m = ficha['colores'], ficha['accesorio'], marco_maletin(ficha)
    r, g = a['radio'], a['grueso'] / 2
    centro = m @ marco((0, 0, r + 0.035), (0, 0, -1), (0, 1, 0))  # eje Z del torno hacia la palma
    papel = m @ marco((0, 0.003, r + 0.035), (0, -1, 0), (0, 0, 1))
    return [
        cinturon(ficha, a['cinturon'], col['acento'], 0.013),
        c.torno(centro, [(-g, r * 0.9), (-g * 0.75, r), (-0.003, r), (-0.002, r * 0.9)], col['cuero'], 'colgante', 28),
        c.torno(centro, [(-0.006, r * 0.88), (0.001, r * 0.88)], col['blanco'], 'colgante', 24, 0.4),
        c.torno(centro, [(0.0045, r * 0.9), (0.0055, r), (g * 0.75, r), (g, r * 0.9)], col['cuero'], 'pelo1', 28),
        c.torno(centro, [(0.0025, r * 0.88), (0.006, r * 0.88)], col['acento'], 'pelo1', 24, 0),
        c.aro(centro @ Vector((0, 0, g)), centro.to_3x3() @ Vector((0, 0, 1)), r * 0.62, 0.006, col['acento'], 'pelo1', lados=22, seccion=4, linea=0.5),
        c.aro(centro @ Vector((0, 0, -g)), centro.to_3x3() @ Vector((0, 0, 1)), r * 0.62, 0.006, col['acento'], 'colgante', lados=22, seccion=4, linea=0.5),
        c.tubo([m @ Vector(p) for p in ((-0.045, 0, 0.045), (-0.042, 0, 0.005), (0, 0, -0.008), (0.042, 0, 0.005), (0.045, 0, 0.045))], [0.0095] * 5, col['acento'], 'colgante', lados=7, n=10, redondeo=1, linea=0.7),
        *[c.caja(papel, (x, 0, z), (dx, 0.004, 0.004), col['tinta'], 'colgante') for x, z, dx in ((0, 0.045, 0.045), (0, 0.02, 0.055), (-0.015, -0.005, 0.04))],
        c.torno(papel @ marco((0.03, 0, -0.045), (0, 0, 1), (0, 1, 0)), [(-0.005, 0.02), (0.005, 0.02)], col['sello'], 'colgante', 12, 0.3),
    ]


def bisagra_maletin(ficha):
    return marco_maletin(ficha) @ Matrix.Translation((0, 0.004, 0.035))


def preparar_maletin(rig, ficha):
    bisagra = bisagra_maletin(ficha)
    fijos = {'colgante': ('mano.L', Matrix()), 'pelo1': ('mano.L', Matrix())}

    def manejar(p, canal, guion):
        """El maletín, tumbado en la mesa por donde dice `maletin` (asa y rumbo, en metros desde los pies); la izquierda abre la `tapa`, en grados."""
        *asa, rumbo = guion['maletin']
        mesa = marco(asa, (0, 0, 1), giro(0, 0, rumbo) @ Vector((0, -1, 0)))
        reposo = marco_maletin(ficha).inverted()
        abre = bisagra @ Matrix.Rotation(math.radians(-canal('tapa')), 4, 'X') @ bisagra.inverted()
        tapa = mesa @ reposo @ abre @ reposo.inverted()
        x, z = guion['agarre']
        gira = tapa.to_3x3()
        apoyar(p, 'L', tapa @ Vector((x, ficha['accesorio']['grueso'] / 2, z)), gira @ Vector(guion['dedos']), gira @ Vector((0, -1, 0)), 8, guion['codo.L'])
        coger(p, 'L', lambda _: {'colgante': mesa @ reposo, 'pelo1': mesa @ reposo @ abre})
    return fijos, manejar, None


def pivotes_maletin(ficha):
    return {'colgante': marco_maletin(ficha).translation, 'pelo1': bisagra_maletin(ficha).translation}


ACCESORIOS = {
    'lupa': (lupa, preparar_lupa, sin_pivotes), 'silbato': (silbato, preparar_silbato, sin_pivotes),
    'fichas': (fichas, preparar_fichas, pivotes_fichas), 'pelicula': (pelicula, preparar_pelicula, pivotes_pelicula),
    'lamina': (lamina, preparar_lamina, pivotes_lamina), 'chispa': (chispa, preparar_chispa, pivotes_chispa),
    'regla': (regla, preparar_regla, pivotes_regla), 'maletin': (maletin, preparar_maletin, pivotes_maletin),
    'enchufe': (enchufe, preparar_enchufe, pivotes_enchufe),
}
