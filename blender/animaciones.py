"""Los seis clips. Todos empiezan y acaban en la misma pose, así que cualquiera puede repetirse.

Cada gesto tiene anticipación, golpe rápido y parada: dos claves seguidas con el mismo valor.
Lo que distingue a cada personaje (postura, zancada, ritmo, guiones de claves) sale de su ficha.
"""
import math
from functools import partial

import comun as c
from comun import clave, giro, mezcla, mezcla_mano, onda, parpadeo
from accesorios import apoyar
from figura import esquivar_cuerpo
from mathutils import Vector

APOYO = 0.6  # parte del ciclo con el pie en el suelo
CUADROS = {'reposo': 150, 'trabajar': 150, 'entregar': 84, 'esperar': 144, 'error': 120}
# `paso`: metros que avanza el pie por delante y por detrás del cuerpo. Los giros, en grados.
ANDAR = {'paso': 0.165, 'cuadros': 32, 'inclina': 12, 'rebote': 0.014, 'contoneo': 5, 'vuelo': 0.075, 'braceo': 1, 'agacha': 0.026}
CASA = (0.36, -0.06, -0.9)
RECOGE = (0.12, -0.5, -0.32, -0.5, -0.8, 0.3, -0.2, 0.05, 1, 42)  # las manos contra el pecho, antes de dar
JARRA = (0.45, 0.02, -0.62, -0.1, -0.55, -0.85, -1, 0.1, 0, 26)
# Cómo acaba cada uno al entregar y al llevarse un disgusto. `L` y `R` son manos completas o gestos con nombre; sin ellas, el gesto común.
ENTREGA = {'casa': 'casa', 'L': None, 'R': None, 'cadera': (0, 0, 0), 'torso': (0, 0, 0), 'cabeza': (0, 0, 0), 'asiente': 1, 'salto': 0}
ERROR = {'L': None, 'R': None, 'fuerza': 1, 'manos': (0.62, -0.42, 0.22), 'torso': (14, 0, 0), 'cabeza': (1, 9, 0), 'niega': 1, 'susto': (0.08, 0.12)}


def gesto(ficha, v):
    """Un texto en la ficha es un gesto con nombre; una lista, los números tal cual."""
    if not isinstance(v, str):
        return tuple(v)
    return ficha.elegir({'casa': (*ficha.get('casa', CASA), 0.12, -0.12, -1, -1, 0.1, 0, 12), 'jarra': JARRA}, 'gesto', v)


def crear_clips(ficha, manejar, dar):
    """Cada clip con su duración en cuadros. Un guion en la ficha sustituye al gesto común."""
    suela = medidas_suela(ficha)
    comunes = {'reposo': reposo, 'andar': andar, 'entregar': partial(entregar, dar=dar), 'esperar': esperar, 'error': error}
    clips = {n: partial(f, ficha=ficha, suela=suela) for n, f in comunes.items()}
    for n, guion in ficha.get('guiones', {}).items():
        ficha.elegir(CUADROS, 'clip', n)
        clips[n] = partial(actuar, ficha=ficha, suela=suela, guion=guion)
    clips['trabajar'] = partial(actuar, ficha=ficha, suela=suela, guion=ficha['trabajo'], manejar=manejar)
    cuadros = {**ficha.completar('cuadros', CUADROS), 'andar': ficha.completar('andar', ANDAR)['cuadros']}

    def con_holgura(p, t, posar):
        posar(p, t)
        esquivar_cuerpo(p, ficha)
    return {n: (partial(con_holgura, posar=f) if 'holgura' in ficha else f, cuadros[n]) for n, f in clips.items()}


def de_pie(p, t, ficha, respira=2):
    casa = ficha.get('casa', CASA)
    p.mover['cadera'] = Vector((0, 0, -0.005 + 0.003 * onda(t, 0, respira)))
    p.giros['pecho'] = giro(-1.4 * onda(t, 0.1, respira))
    for l in c.LADOS:
        p.pie(l, vuelta=ficha.get('pies', 12))
        p.mano(l, (*casa[:2], casa[2] + 0.012 * onda(t, 0.15, respira)), (0.12, -0.12, -1), (-1, 0.1, 0), cierre=ficha.get('cierre', {}).get(l, 12))


def mover_cabeza(p, cabeceo, ladeo, vuelta):
    p.giros['cuello'] = giro(cabeceo * 0.4, ladeo * 0.3, vuelta * 0.4)
    p.giros['cabeza'] = giro(cabeceo * 0.6, ladeo * 0.7, vuelta * 0.6)


def reposo(p, t, ficha, suela):
    de_pie(p, t, ficha)
    peso = clave(t, (0.0, 1), (0.4, 1), (0.5, -0.8), (0.86, -0.8))
    p.mover['cadera'] += Vector((0.026 * peso, 0, -0.006 * abs(peso)))
    p.giros['cadera'] = giro(0, -4 * peso, 4 * peso)
    p.giros['torso'] = giro(1, 5 * peso, -3 * peso)
    # Primero se van los ojos, luego la cabeza, y al final la ceja da su opinión.
    ojos = clave(t, (0.04, 0), (0.07, 26), (0.18, 26), (0.24, 4), (0.42, 4), (0.5, -24), (0.62, -24), (0.68, 0))
    mover_cabeza(p, *clave(t, (0.02, (2, 0, 0)), (0.13, (4, -3, -5)), (0.2, (-2, 11, 26)), (0.42, (-1, 12, 25)), (0.5, (5, 3, 8)), (0.58, (1, -8, -20)), (0.84, (1, -9, -19))))
    ceja = clave(t, (0.22, 0), (0.26, 1), (0.42, 1), (0.48, 0), (0.62, 0), (0.66, 0.8), (0.84, 0.8), (0.92, 0))
    p.cara(cejas=(-0.004 - 0.004 * ceja, 0.012 + 0.018 * ceja), angulo=(4 + 8 * ceja, -6 * ceja), sonrisa=0.002, torcida=-0.004 - 0.005 * ceja,
           ojos=[parpadeo(t, 0.1, 0.46, 0.6, duracion=0.018)] * 2, mirada=(ojos, 0))


def actuar(p, t, ficha, suela, guion, manejar=None):
    """Sigue un guion de claves de la ficha. Cada clave nombra solo los canales que cambia."""
    de_pie(p, t, ficha, guion.get('respira', 2))

    def canal(nombre, defecto=None):
        puntos = [(k['t'], gesto(ficha, v) if isinstance(v, (str, list)) else v) for k in guion['claves'] if (v := k.get(nombre)) is not None]
        # Inés, sin `holgura`, conserva la mezcla con la que se aprobó.
        es_mano = nombre[-1] in 'LR' and 'holgura' in ficha
        return clave(t, *puntos, mezclar=mezcla_mano if es_mano else None) if puntos else defecto

    x, y, z, *cadera = canal('cadera', (0,) * 6)
    p.mover['cadera'] += Vector((x, y, z))
    p.giros['cadera'], p.giros['torso'] = giro(*cadera), giro(*canal('torso', (0, 0, 0)))
    mover_cabeza(p, *canal('cabeza', (0, 0, 0)))
    for l in c.LADOS:
        v, codo = canal(l), guion.get(f'codo.{l}', (1, 0, -0.2))
        if v:
            p.mano(l, v[:3], v[3:6], v[6:9], cierre=v[9], codo=codo)
        v = canal(f'mesa.{l}')
        if v:
            # Las teclas se pulsan de una en una: las dos manos nunca van a la par.
            pulsa = max(0, onda(t, 0.5 * (l == 'R'), guion['teclea'])) * canal(f'pulsa.{l}', 0) if 'teclea' in guion else 0
            apoyar(p, l, (*v[:2], v[2] + 0.022 * pulsa), v[3:6], v[6:9], v[9], codo)
    if 'golpes' in guion:
        zapatear(p, 'R', max(0, onda(t, 0, guion['golpes'])) * canal('pie', 1), suela, ficha.get('pies', 12))
    salto = canal('salto', 0)
    if salto > 0:
        saltar(p, salto, guion['alto'], ficha.get('pies', 12))
        p.mover['cadera'].z += guion['alto'] * salto
    if manejar:
        manejar(p, canal, guion)
    f, abre = canal('cara'), parpadeo(t, *guion['parpadeos'], duracion=0.018)
    p.cara(f[:2], f[2:4], f[4], f[5], f[6], (f[7] * abre, f[8] * abre), f[9:])


def zapatear(p, l, golpe, suela, vuelta, lugar=(0, 0, 0)):
    """Levanta la puntera sin que el talón se mueva del sitio."""
    dy, dz = pivote(-22 * golpe, suela)
    abierto = giro(0, 0, vuelta * c.LADOS[l])
    p.pies[l] = (Vector(lugar) + abierto @ Vector((0, dy, dz)), abierto @ giro(-22 * golpe))


def saltar(p, salto, alto, vuelta):
    for l in c.LADOS:
        p.pie(l, 0.02 * salto, 0, alto * salto, 14 * salto, vuelta)


def andar(p, t, ficha, suela):
    a = ficha.completar('andar', ANDAR)
    paso, vuelo, contoneo = a['paso'], a['vuelo'], a['contoneo']
    sube, vaiven = onda(t, 0.02, 2), math.cos(2 * math.pi * t)
    p.mover['cadera'] = Vector((0.014 * onda(t, 0.05), 0, -a['agacha'] + a['rebote'] * sube))
    p.giros['cadera'] = giro(-3, contoneo * onda(t, 0.05), -10 * vaiven)
    p.giros['torso'] = giro(a['inclina'], -contoneo * 0.8 * onda(t, 0.05), 9 * vaiven)
    p.giros['pecho'] = giro(1 + 2 * onda(t, 0.1, 2), -3 * onda(t, 0.1), 9 * vaiven)
    # La nariz va por delante: sigue una pista.
    p.giros['cabeza'] = giro(-3 - 3 * onda(t, 0.18, 2), 4 * onda(t, 0.15), -8 * vaiven)
    for l, desfase in (('L', 0), ('R', 0.5)):
        f = (t + desfase) % 1
        if f < APOYO:  # apoyado: retrocede a velocidad constante, como el suelo
            y = -paso + 2 * paso * f / APOYO
            talon = c.suave((f / APOYO - 0.62) / 0.38)
            punta = 1 - c.suave(f / APOYO / 0.16)
            # El tobillo gira alrededor de la puntera (o del talón) para que el zapato no se hunda.
            angulo = 34 * talon - 20 * punta
            alto = 0
        else:
            u = (f - APOYO) / (1 - APOYO)
            y = paso - 2 * paso * c.suave(u)
            angulo = 34 * (1 - c.suave(u / 0.55)) - 20 * c.suave((u - 0.45) / 0.55)
            alto = vuelo * math.sin(math.pi * u)
        dy, dz = pivote(angulo, suela)
        p.pie(l, -0.014, y + dy, alto + dz, angulo, 3)
        braceo = -math.cos(2 * math.pi * (f - 0.04)) * a['braceo']
        p.mano(l, (ficha.get('casa', CASA)[0] + 0.06, -0.12 + (0.5 if braceo < 0 else 0.2) * braceo, -0.82 + 0.12 * braceo * braceo - 0.08 * min(0, braceo)), (0.05, -0.35 + 0.7 * braceo, -1), (-1, 0.15, 0), cierre=30, codo=(0.7, 0.7, -0.3))
    p.giros['colgante'] = giro(7 * onda(t, 0.3, 2), 9 * onda(t, 0.2))
    for i in range(1, 5):
        p.giros[f'pelo{i}'] = giro(5 * onda(t, 0.1 * i, 2), (3 + 3.5 * i) * onda(t, 0.08 * i))
    p.cara(cejas=(-0.004, 0.018), angulo=(10, -4), sonrisa=0.006, torcida=-0.006, ojos=[parpadeo(t, 0.7, duracion=0.06)] * 2, mirada=(6 * vaiven, 0))


def medidas_suela(ficha):
    """Del tobillo al canto delantero, al trasero y al suelo."""
    y, z = ficha['medidas']['tobillo'][1:]
    return ficha['zapato']['punta'] + y, ficha['zapato']['talon'] - y, z


def pivote(angulo, suela):
    """Desplazamiento del tobillo al girar el zapato sobre su puntera (+) o su talón (-)."""
    x, (punta, talon, alto) = math.radians(angulo), suela
    y0 = punta if angulo > 0 else -talon
    return y0 * math.cos(x) - alto * math.sin(x) - y0, alto * math.cos(x) + y0 * math.sin(x) - alto


def entregar(p, t, ficha, suela, dar):
    de_pie(p, t, ficha, 1)
    casa, meta, e = ficha.get('casa', CASA), (0.38, -0.84, -0.12), ficha.completar('entrega', ENTREGA)
    toma = clave(t, (0.0, 0), (0.14, 1), (0.24, 1.1), (0.31, 0))
    da = clave(t, (0.24, 0), (0.33, 1.12), (0.39, 1), (0.76, 1), (0.94, 0))
    f, g = min(1, toma + da), da
    p.mover['cadera'] += Vector((0, 0.03 * toma - 0.04 * da, -0.025 * toma + 0.004 * da))
    p.giros['cadera'] = giro(-4 * toma + (6 + e['cadera'][0]) * da, *(x * da for x in e['cadera'][1:]))
    p.giros['torso'] = giro(12 * toma + (5 + e['torso'][0]) * da, e['torso'][1] * da, -14 * toma + e['torso'][2] * da)
    asiente = e['asiente'] * clave(t, (0.5, 0), (0.55, 1), (0.6, 0), (0.65, 0.8), (0.7, 0))
    mover_cabeza(p, 10 * toma + (e['cabeza'][0] - 14) * da + 14 * asiente, (9 + e['cabeza'][1]) * da - 4 * toma, 12 * toma + e['cabeza'][2] * da)
    # Esconde las manos contra el pecho y las lanza con las palmas hacia arriba: "aquí lo tienes".
    pos = mezcla(mezcla(casa, (0.12, -0.5, -0.32), f), meta, g)
    for l in c.LADOS:
        p.mano(l, pos, mezcla((0.12, -0.12, -1), mezcla((-0.5, -0.8, 0.3), (0.35, -1, 0.15), min(1, g)), f), mezcla((-1, 0.1, 0), (-0.2, 0.05, 1), f), cierre=12 + 30 * toma)
        if e[l]:
            v = mezcla_mano(mezcla_mano(gesto(ficha, e['casa']), RECOGE, f), gesto(ficha, e[l]), g)
            p.mano(l, v[:3], v[3:6], v[6:9], cierre=v[9], codo=(1, 0.3, -0.4))
    if dar:
        dar(p)
    salto = max(0, 1 - ((t - 0.35) / 0.06) ** 2) ** 2
    if e['salto'] and salto:
        saltar(p, salto, e['salto'], ficha.get('pies', 12))
        p.mover['cadera'].z += e['salto'] * salto
    p.cara(cejas=(0.026 * da - 0.008 * toma, 0.03 * da - 0.002 * toma), angulo=(14 * toma - 4 * da, 10 * toma - 4 * da), sonrisa=0.004 + 0.01 * da, abre=0.7 * max(0, da) * (1 - 0.3 * asiente),
           ojos=[parpadeo(t, 0.28, 0.57, duracion=0.03) * (1 - 0.35 * toma + 0.12 * da)] * 2, mirada=(-14 * toma, 0))


def esperar(p, t, ficha, suela):
    de_pie(p, t, ficha)
    p.mover['cadera'] += Vector((0.034, 0, -0.01))
    p.giros['cadera'] = giro(0, -6, 6)
    p.giros['torso'] = giro(-2, 8, -4)
    suspira = clave(t, (0.34, 0), (0.44, 1), (0.48, 1), (0.56, -1), (0.66, 0))
    p.giros['pecho'] = giro(-7 * suspira, 2, 0)
    # Brazo en jarra, el otro colgando, y el pie derecho marca el ritmo.
    p.mano('L', (0.3, 0.0, -0.66), (-0.75, -0.45, -0.55), (-0.5, 0.2, 0.3), cierre=20, codo=(1, 0.5, 0))
    p.mano('R', (0.38, -0.1, -0.88 + 0.05 * suspira), (0.12, -0.12, -1), (-1, 0.1, 0))
    golpe = max(0, onda(t, 0, 10)) * clave(t, (0.0, 1), (0.3, 1), (0.36, 0), (0.94, 0))
    zapatear(p, 'R', golpe, suela, 26, (-0.03, -0.04, 0))
    # Pone los ojos en blanco siguiendo el techo y acaba mirando de reojo.
    mover_cabeza(p, *clave(t, (0.0, (0, 4, 0)), (0.1, (-6, 6, 14)), (0.28, (-6, 6, 14)), (0.44, (-20, 0, 0)), (0.5, (-20, -4, -8)), (0.6, (8, -10, -16)), (0.86, (6, -11, -16))))
    mx, mz = clave(t, (0.0, (0, 0)), (0.06, (24, 4)), (0.28, (24, 4)), (0.36, (16, 24)), (0.43, (0, 30)), (0.5, (-20, 22)), (0.6, (18, -4)), (0.86, (18, -4)))
    harta = clave(t, (0.54, 0), (0.62, 1), (0.86, 1), (0.96, 0))
    p.cara(cejas=(0.004 - 0.012 * harta, 0.014 + 0.01 * harta), angulo=(3 + 12 * harta, 0), sonrisa=-0.004 - 0.004 * harta, torcida=0.008 * harta, abre=0.22 * max(0, -suspira),
           ojos=[parpadeo(t, 0.33, 0.57, duracion=0.02) * (1.1 - 0.35 * harta), parpadeo(t, 0.33, 0.57, duracion=0.02) * (1.1 - 0.15 * harta)], mirada=(mx, mz))


def error(p, t, ficha, suela):
    de_pie(p, t, ficha)
    casa, e = ficha.get('casa', CASA), ficha.completar('error', ERROR)
    fuerza, (salta, llega) = e['fuerza'], e['susto']
    encoge = fuerza * clave(t, (0.0, 0), (0.05, 1), (0.085, 1), (llega - 0.005, 0))
    susto = fuerza * clave(t, (salta, 0), (llega, 1.1), (llega + 0.04, 1), (0.34, 1), (0.42, 0))
    salto = fuerza * max(0, 1 - ((t - llega - 0.015) / 0.035) ** 2)
    tiembla = onda(t, 0, 40) * clave(t, (0.18, 0), (0.2, 1), (0.31, 1), (0.34, 0))
    pena = clave(t, (0.35, 0), (0.46, 1.1), (0.52, 1), (0.84, 1), (0.98, 0))
    niega = clave(t, (0.58, 0), (0.62, 1), (0.67, -1), (0.72, 0.8), (0.77, 0)) * e['niega']
    p.mover['cadera'] += Vector((0.003 * tiembla, 0.02 * susto + 0.015 * pena, -0.03 * encoge + 0.07 * salto - 0.012 * pena))
    p.giros['cadera'] = giro(4 * encoge - 4 * susto + 3 * pena)
    p.giros['torso'] = giro(8 * encoge - 8 * susto + e['torso'][0] * pena, e['torso'][1] * pena, e['torso'][2] * pena)
    p.giros['pecho'] = giro(4 * encoge - 4 * susto + 7 * pena)
    mover_cabeza(p, 8 * encoge - 12 * susto + e['cabeza'][0] * pena, e['cabeza'][1] * pena, 20 * niega + 1.5 * tiembla + e['cabeza'][2] * pena)
    for i in range(1, 5):
        p.giros[f'pelo{i}'] = giro(8 * salto, -7 * i * salto)
    if salto:
        saltar(p, salto, 0.07, ficha.get('pies', 12))
    for l in c.LADOS:
        pos = mezcla(mezcla(casa, e['manos'], susto), (0.34, -0.3, -0.9), pena)
        dedos = mezcla(mezcla((0.12, -0.12, -1), (0.35, -0.15, 1), min(1, susto)), (0, -0.1, -1), min(1, pena))
        palma = mezcla(mezcla((-1, 0.1, 0), (-0.2, -1, 0), min(1, susto)), (-0.4, 1, 0), min(1, pena))
        p.mano(l, pos, dedos, palma, cierre=6 + 22 * pena, codo=(1, 0.2, -0.5))
        if e[l]:
            v = mezcla_mano(mezcla_mano(gesto(ficha, 'casa'), (*e['manos'], 0.35, -0.15, 1, -0.2, -1, 0, 6), susto), gesto(ficha, e[l]), pena)
            p.mano(l, v[:3], v[3:6], v[6:9], cierre=v[9], codo=(1, 0.2, -0.5))
    p.cara(cejas=[0.028 * susto - 0.012 * encoge + 0.004 * pena] * 2, angulo=[14 * encoge - 12 * susto - 26 * pena] * 2, sonrisa=-0.004 * susto - 0.018 * pena, abre=max(0, susto),
           ojos=[parpadeo(t, 0.05, 0.4, 0.55, duracion=0.025) * (1 + 0.42 * susto - 0.2 * pena)] * 2, mirada=(0, 10 * susto - 10 * pena))
