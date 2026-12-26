"""La oficina: un antiguo taller de cerámica con nueve puestos. Se genera con `npm run modelo -- oficina`.

Convenio: el de comun.py. Metros, Z arriba y el suelo en z = 0; una pared al fondo (+Y) y otra a la izquierda (-X).
Todo mueble se dibuja mirando hacia -Y en su propio marco `m`, igual que los personajes.

En el navegador, `puesto_<id>`, `salida_<id>` y `entrega_<id>` miran hacia su +Z, como los GLB de los personajes: basta con
copiar posición y giro del nodo. En el puesto solo se trabaja, pegado al mueble; lo demás, y todo camino, empieza en la salida. Los datos de la escena (`userData`) ya van en ejes de Three.js: x igual y z = -y de aquí.
"""
import json
import math
import random
from pathlib import Path

import bmesh
import bpy
import comun as c
from mathutils import Euler, Matrix, Vector
from mathutils.geometry import convex_hull_2d

AQUI = Path(__file__).resolve().parent
X0, X1, Y0, Y1 = -4.1, 4.1, -4.0, 3.9  # suelo libre entre paredes y bordes
ALTO = 2.6
GROSOR = 0.011  # metros de tinta alrededor de cada pieza
VISTA = {'acimut': 45, 'alza': 36, 'giro': 25}  # grados: desde dónde se mira y cuánto se puede girar a cada lado
ASIENTO = 0.18  # altura de las butacas: la de Olga con las rodillas dobladas
SUELTO = 'oficina'  # las piezas de comun.py piden un hueso; aquí nadie lo usa

TINTA, CREMA, BLANCO = '#2b1233', '#f6e6cd', '#fffaf0'
SUELO, JUNTA, PARED, LADRILLO, REMATE = '#ecd6b6', '#d8ba94', '#efd3bf', '#c79a89', '#6d4659'
MADERA, TABLA, OSCURA, METAL, BARRO = '#a8745a', '#dcb085', '#6f4a50', '#8d8798', '#c4785a'
HOJA, HOJA2, NOCHE = '#4d7d63', '#76a06b', '#3a2b4d'

# (x, y, hacia dónde mira en grados), dónde queda suelo libre al dejar el trabajo y desde dónde se le entrega, lo último respecto a esa salida.
PUESTOS = {
    'jefe': (0.15, -0.15, 45, (0, 0), (1.0, 0.41)),
    'manager': (2.85, 2.65, 35, (0, 0), (-0.98, -0.17)),
    'video': (2.75, 0.2, 90, (-0.3, -0.05), (-0.8, -0.55)),
    'carruseles': (-0.1, -2.45, 20, (0, 0.42), (-1.16, -0.2)),
    'tendencias': (-2.7, 0.35, 55, (0, 0), (0.25, 0.94)),
    'ideas': (-2.5, -2.45, 55, (0, 0), (0.72, 0.75)),
    'estrategia': (0.45, 2.7, 40, (0, 0), (-1.15, -0.08)),
    'marcas': (2.55, -1.95, 65, (0.82, -0.36), (0.31, 0.91)),
    'tecnico': (-2.12, 2.62, 45, (0, 0), (0.99, 0.36)),
}
FICHAS = json.loads((AQUI / 'personajes.json').read_text(encoding='utf-8'))
EQUIPO = {id: f['colores']['cuerpo'] for id, f in FICHAS.items()}

azar = random.Random(7)
piezas, cristales, obstaculos = [], [], []


# --- Piezas ----------------------------------------------------------------

def lugar(x, y, vuelta=0, z=0):
    return Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(vuelta), 4, 'Z')


def poner(ob):
    piezas.append(ob)
    return ob


def bloque(m, x, y, z, ancho, fondo, alto, color, linea=1, abre=1.0, material='plano'):
    """Caja apoyada en (x, y, z). Las de contorno salen un poco torcidas por arriba, como dibujadas a mano; `abre` ensancha la tapa."""
    tuerce = min(0.012, 0.04 * min(ancho, fondo)) if linea else 0
    verts = []
    for sz in (0, 1):
        for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            f = abre if sz else 1
            dx, dy = (azar.uniform(-tuerce, tuerce) if sz else 0 for _ in range(2))
            verts.append(m @ Vector((x + sx * ancho / 2 * f + dx, y + sy * fondo / 2 * f + dy, z + sz * alto)))
    caras = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    ob = c.pieza(verts, caras, color, SUELTO, material, linea)
    (piezas if material == 'plano' else cristales).append(ob)
    return ob


def placa(m, puntos, y, grueso, color, linea=1, material='plano'):
    """Silueta plana (x, z) de cara a -Y, desde `y` hacia fuera."""
    n = len(puntos)
    verts = [m @ Vector((x, y - s * grueso, z)) for s in (0, 1) for x, z in puntos]
    caras = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    ob = c.cerrar(c.pieza(verts, caras, color, SUELTO, material, linea))
    (piezas if material == 'plano' else cristales).append(ob)
    return ob


def torno(m, x, y, z, perfil, color, lados=14, linea=1):
    return poner(c.torno(m @ Matrix.Translation((x, y, z)), perfil, color, SUELTO, lados, linea))


def bola(m, centro, radios, color, giro=(0, 0, 0), lados=10, anillos=7, linea=1):
    r = m.to_3x3() @ Euler([math.radians(g) for g in giro]).to_matrix()
    return poner(c.bola(m @ Vector(centro), (1, 1, 1), color, SUELTO, lados, anillos, forma=lambda v: r @ (v * Vector(radios)), linea=linea))


def palo(m, puntos, radio, color, lados=6, n=None, linea=1):
    return poner(c.tubo([m @ Vector(p) for p in puntos], [radio] * len(puntos), color, SUELTO, lados, n or (1 if len(puntos) == 2 else 5 * len(puntos)),
                        ref=(0.3, 0.9, 0.2), redondeo=0, linea=linea))


def disco(m, x, y, z, radio, grueso, color, linea=1, lados=16):
    """Disco de cara a -Y."""
    return placa(m, [(x + radio * math.cos(a), z + radio * math.sin(a)) for a in (2 * math.pi * k / lados for k in range(lados))], y, grueso, color, linea)


def capa(m, puntos, z, color):
    """Silueta pintada en el suelo. Hasta 7 mm: más alta enterraría los zapatos."""
    poner(c.pieza([m @ Vector((x, y, z)) for x, y in puntos], [tuple(range(len(puntos)))], color, SUELTO, linea=0))


def apagar(color, f=0.42):
    """El color de cada uno, gastado por el uso."""
    return mezclar(color, '#c4b09a', f)


def rectangulo(ancho, fondo, esquina=0.0, x=0.0, y=0.0):
    a, b, e = ancho / 2, fondo / 2, esquina
    if not e:
        return [(x - a, y - b), (x + a, y - b), (x + a, y + b), (x - a, y + b)]
    return [(x + sx * (a - e) + e * math.cos(t), y + sy * (b - e) + e * math.sin(t))
            for sx, sy, t0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)) for t in (math.radians(t0 + k * 30) for k in range(4))]


def redonda(radio, onda=0.0, veces=3, lados=36):
    return [(r * math.cos(a), r * math.sin(a)) for a in (2 * math.pi * k / lados for k in range(lados)) for r in [radio * (1 + onda * math.sin(veces * a))]]


def tapete(m, ancho, fondo, color, franjas=(), flecos=True, esquina=0.0):
    """Alfombra tejida: cenefa, campo, franjas a lo ancho [(centro, grueso, color)] y flecos en los dos extremos."""
    if flecos:
        n = round(fondo / 0.07)
        for s in (-1, 1):
            for i in range(n):
                capa(m, rectangulo(0.07, 0.022, 0, s * (ancho / 2 + 0.03), -fondo / 2 + (i + 0.5) * fondo / n), 0.002, CREMA)
    capa(m, rectangulo(ancho, fondo, esquina), 0.003, mezclar(color, OSCURA, 0.35))
    capa(m, rectangulo(ancho - 0.1, fondo - 0.1, max(0, esquina - 0.05)), 0.0045, color)
    for x, grueso, tono in franjas:
        capa(m, rectangulo(grueso, fondo - 0.1, 0, x), 0.006, tono)


def mezclar(a, b, f):
    return '#' + ''.join(f'{round(int(a[i:i + 2], 16) * (1 - f) + int(b[i:i + 2], 16) * f):02x}' for i in (1, 3, 5))


class mueble:
    """Lo que se modela dentro es un obstáculo: su planta y su altura salen de la propia geometría."""

    def __init__(self, nombre):
        self.nombre = nombre

    def __enter__(self):
        self.inicio = len(piezas)

    def __exit__(self, *_):
        v = [ob.matrix_world @ w.co for ob in piezas[self.inicio:] for w in ob.data.vertices]
        xs, ys = [p.x for p in v], [p.y for p in v]
        obstaculos.append({'id': self.nombre, **{k: round(n, 3) for k, n in {
            'x0': min(xs), 'z0': -max(ys), 'x1': max(xs), 'z1': -min(ys), 'alto': max(p.z for p in v)}.items()}})


# --- Objetos que se repiten ------------------------------------------------

def mesa(m, x, y, ancho, fondo, alto, color=TABLA, patas=MADERA):
    bloque(m, x, y, alto - 0.05, ancho, fondo, 0.05, color)
    for sx in (-1, 1):
        for sy in (-1, 1):
            bloque(m, x + sx * (ancho / 2 - 0.07), y + sy * (fondo / 2 - 0.07), 0, 0.055, 0.055, alto - 0.05, patas, abre=1.25)


def cajonera(m, x, y, ancho, fondo, alto, columnas, filas, color, frentes):
    bloque(m, x, y, 0.06, ancho, fondo, alto - 0.06, color)
    bloque(m, x, y, 0, ancho - 0.1, fondo - 0.08, 0.07, OSCURA, linea=0)
    bloque(m, x, y, alto, ancho + 0.05, fondo + 0.04, 0.035, TABLA)
    w, h = (ancho - 0.06) / columnas, (alto - 0.12) / filas
    for i in range(columnas):
        for j in range(filas):
            px, pz = x - ancho / 2 + 0.03 + w * (i + 0.5), 0.09 + h * j
            bloque(m, px, y - fondo / 2 - 0.006, pz + 0.012, w - 0.03, 0.02, h - 0.028, frentes[(i * 2 + j) % len(frentes)], linea=0.5)
            bloque(m, px, y - fondo / 2 - 0.022, pz + h * 0.45, 0.06, 0.02, 0.022, OSCURA, linea=0)


VASIJAS = [
    [(0, 0.05), (0.06, 0.1), (0.14, 0.11), (0.2, 0.06), (0.23, 0.045), (0.26, 0.06)],
    [(0, 0.06), (0.08, 0.075), (0.2, 0.05), (0.27, 0.035), (0.31, 0.05)],
    [(0, 0.05), (0.05, 0.1), (0.11, 0.12), (0.13, 0.115)],
    [(0, 0.045), (0.1, 0.085), (0.17, 0.08), (0.2, 0.09)],
]


def vasija(m, x, y, z, cual, color, talla=1.0, banda=None):
    perfil = [(h * talla, r * talla) for h, r in VASIJAS[cual]]
    torno(m, x, y, z, perfil, color, 10)
    if banda:
        a, b = perfil[1], perfil[2]
        torno(m, x, y, z, [(a[0], a[1] + 0.003), (b[0], b[1] + 0.003)], banda, 10, linea=0)


def planta(m, x, y, z, talla, hojas=7, maceta=BARRO, forma=(0.07, 0.022, 0.24), fase=0.0):
    t = talla
    torno(m, x, y, z, [(0, 0.11 * t), (0.2 * t, 0.155 * t), (0.2 * t, 0.175 * t), (0.26 * t, 0.18 * t)], maceta, 12)
    torno(m, x, y, z + 0.255 * t, [(0, 0.15 * t), (0.012 * t, 0.15 * t)], OSCURA, 12, linea=0)
    for i in range(hojas):
        a = 2 * math.pi * i / hojas * 1.02 + fase
        cae = 18 + 34 * ((i * 5) % hojas) / hojas
        largo = forma[2] * t * (1.25 - cae / 90)
        r = Euler((math.radians(cae), 0, a)).to_matrix()
        base = Vector((x, y, z + 0.24 * t))
        centro = base + r @ Vector((0, 0, largo * 1.15))
        bola(m, centro, (forma[0] * t, forma[1] * t, largo), HOJA2 if i % 3 == 1 else HOJA, (cae, 0, math.degrees(a)), 6, 6)


def papel(m, x, y, z, ancho, alto, color=BLANCO, linea=0.6):
    bloque(m, x, y, z, ancho, 0.012, alto, color, linea=linea)


def montones(m, x, y, z, ancho, fondo, colores):
    for i, color in enumerate(colores):
        giro = m @ lugar(x, y, azar.uniform(-9, 9))
        bloque(giro, 0, 0, z + i * 0.034, ancho, fondo, 0.034, color, linea=0.6)


# --- El taller -------------------------------------------------------------

def edificio():
    suelo = lugar(0, 0)
    ancho, fondo = X1 - X0, Y1 - Y0
    bloque(suelo, (X0 + X1) / 2 - 0.1, (Y0 + Y1) / 2 + 0.1, -0.22, ancho + 0.2, fondo + 0.2, 0.22, SUELO, linea=0)
    bloque(suelo, (X0 + X1) / 2 - 0.1, (Y0 + Y1) / 2 + 0.1, -0.34, ancho + 0.32, fondo + 0.32, 0.13, REMATE)
    # Tablones: juntas a distancias desiguales.
    y, fila = Y0 + 0.62, 0
    while y < Y1:
        raya(X0, y, X1, y)
        for k in range(3):
            x = X0 + 1.1 + k * 2.7 + (fila * 1.07) % 2.3
            if x < X1:
                raya(x, y - 0.62, x, y)
        y, fila = y + 0.62, fila + 1

    fin, izq = lugar(0, Y1), lugar(X0, 0, 90)
    muro(fin, X0 - 0.2, X1, [(1.3, 2.0, 1.0, 1.75)])
    muro(izq, Y0, Y1, [(-3.55, -1.35, 0.85, 1.75), (0.5, 2.15, 0.85, 1.75)])
    # Donde ha saltado el yeso asoma el ladrillo del taller.
    for m, x, z, filas in ((fin, -1.15, 2.05, (3, 4, 2)), (fin, 3.65, 0.85, (1, 2, 1)), (izq, -0.55, 2.2, (2, 3, 2)), (izq, -3.8, 1.0, (1, 2, 2, 1))):
        for j, n in enumerate(filas):
            for i in range(n):
                bloque(m, x + (i - n / 2) * 0.2 + (j % 2) * 0.07, -0.006, z + j * 0.095, 0.18, 0.02, 0.08, (LADRILLO, BARRO)[(i + j) % 3 == 0], linea=0)


def raya(xa, ya, xb, yb, g=0.009):
    h = [(xa - g, ya - g), (xb + g, ya - g), (xb + g, yb + g), (xa - g, yb + g)]
    poner(c.pieza([(min(x, X1), max(y, Y0), 0.001) for x, y in h], [(0, 1, 2, 3)], JUNTA, SUELTO, linea=0))


def muro(m, desde, hasta, ventanas):
    """Pared de 20 cm con ventanales de medio punto rebajado: (x0, x1, alféizar, arranque del arco)."""
    x = desde
    for a, b, bajo, alto in ventanas:
        bloque(m, (x + a) / 2, 0.1, 0, a - x, 0.2, ALTO, PARED, linea=0)
        bloque(m, (a + b) / 2, 0.1, 0, b - a, 0.2, bajo, PARED, linea=0)
        r, medio = (b - a) / 2, (a + b) / 2
        flecha = min(0.5, r * 0.75)
        arco = [(medio + r * math.cos(t), alto + flecha * math.sin(t)) for t in (math.pi * k / 12 for k in range(13))]
        placa(m, [(a, ALTO), *reversed(arco), (b, ALTO)], 0.2, 0.2, PARED, linea=0)
        # Marco, travesaños y cristal; alféizar que sobresale.
        ventana(m, a, b, bajo, alto, arco)
        x = b
    bloque(m, (x + hasta) / 2, 0.1, 0, hasta - x, 0.2, ALTO, PARED, linea=0)
    largo, centro = hasta - desde, (desde + hasta) / 2
    bloque(m, centro, 0.1, ALTO, largo + 0.03, 0.24, 0.07, REMATE)
    bloque(m, centro, -0.012, 0, largo, 0.03, 0.62, LADRILLO, linea=0)
    bloque(m, centro, -0.02, 0.62, largo, 0.05, 0.045, REMATE, linea=0)


def ventana(m, a, b, bajo, alto, arco):
    placa(m, [(a, bajo), (b, bajo), *arco], 0.13, 0.012, '#a5d8e0', linea=0, material='cristal')
    # Dos reflejos en diagonal.
    for x, w in ((0.3, 0.16), (0.52, 0.07)):
        placa(m, [(a + (b - a) * (x - 0.12), bajo), (a + (b - a) * (x - 0.12 + w), bajo), (a + (b - a) * (x + 0.12 + w), alto), (a + (b - a) * (x + 0.12), alto)],
              0.115, 0.002, '#e6f6f3', linea=0, material='cristal')
    medio, cumbre = (a + b) / 2, max(z for _, z in arco)
    fuera = [Vector((x, 0.1, z)) for x, z in [(a, bajo), *reversed(arco), (b, bajo)]]
    palo(m, [tuple(p) for p in fuera], 0.035, OSCURA, 4, 28, linea=0.6)
    hojas = 3 if b - a > 1 else 2
    for i in range(1, hojas):
        x = a + (b - a) * i / hojas
        t = math.acos(max(-1, min(1, (x - medio) / ((b - a) / 2))))
        bloque(m, x, 0.11, bajo, 0.035, 0.05, alto + (cumbre - alto) * math.sin(t) - bajo, OSCURA, linea=0)
    for z in (bajo + (alto - bajo) * 0.5, alto):
        bloque(m, medio, 0.11, z - 0.017, b - a, 0.05, 0.035, OSCURA, linea=0)
    bloque(m, medio, -0.02, bajo - 0.05, b - a + 0.16, 0.18, 0.055, TABLA)


def horno():
    """El viejo horno de ladrillo es ahora el armario de conexiones de Hugo."""
    m = lugar(-3.38, 3.18, 42)
    with mueble('horno'):
        torno(m, 0, 0, 0, [(0, 0.64), (0.12, 0.64), (0.12, 0.6), (1.2, 0.58), (1.45, 0.5), (1.62, 0.36), (1.72, 0.2)], '#b86f58', 20)
        for z, r in ((0.42, 0.598), (0.72, 0.594), (1.02, 0.588)):
            torno(m, 0, 0, z, [(0, r + 0.004), (0.022, r + 0.004)], '#93503f', 20, linea=0)
        torno(m, 0, 0, 1.2, [(0, 0.6), (0.07, 0.59)], OSCURA, 20)
        torno(m, 0, 0, 1.68, [(0, 0.2), (0.1, 0.15), (1.05, 0.13), (1.05, 0.18), (1.13, 0.18)], '#93503f', 12)
        arco = lambda r, z: [(-r, 0.2), (r, 0.2), *((r * math.cos(t), z + r * math.sin(t)) for t in (math.pi * k / 10 for k in range(11)))]
        placa(m, arco(0.36, 0.82), -0.45, 0.2, OSCURA)
        placa(m, arco(0.29, 0.82), -0.62, 0.035, NOCHE, linea=0)
        for j, (color, luces) in enumerate((('#5d6b7d', '#a3c644'), ('#73808f', '#f0c64a'), ('#5d6b7d', '#58b79c'), ('#73808f', '#f0862b'))):
            bloque(m, 0, -0.665, 0.25 + j * 0.17, 0.5, 0.03, 0.135, color, linea=0.5)
            for i in range(3):
                bloque(m, -0.19 + i * 0.07, -0.684, 0.3 + j * 0.17, 0.035, 0.012, 0.035, luces if i != j % 3 else BLANCO, linea=0)
            bloque(m, 0.13, -0.684, 0.295 + j * 0.17, 0.17, 0.012, 0.045, NOCHE, linea=0)
        # Cables que salen de la boca y caen hasta el suelo.
        for i, (color, x) in enumerate((('#d8434e', 0.2), ('#f0862b', 0.06), ('#3f8fa0', -0.1))):
            palo(m, [(x, -0.69, 0.52 - i * 0.04), (x + 0.02, -0.76, 0.3), (x + 0.05, -0.73, 0.05)], 0.018, color, 6, 8, linea=0.6)


def alacena():
    """Estantería con las piezas que dejó el taller."""
    m = lugar(-0.74, Y1 - 0.2)
    with mueble('alacena'):
        for s in (-1, 1):
            bloque(m, s * 0.33, 0, 0, 0.05, 0.36, 1.9, MADERA)
        bloque(m, 0, 0.16, 0.05, 0.62, 0.03, 1.82, OSCURA, linea=0)
        for z in (0.12, 0.56, 1.0, 1.44, 1.87):
            bloque(m, 0, 0, z, 0.68, 0.38, 0.04, TABLA)
        for x, z, cual, color, talla, banda in (
            (-0.17, 0.16, 2, BARRO, 1.15, None), (0.15, 0.16, 0, '#d9a878', 1.1, REMATE),
            (-0.16, 0.6, 1, '#7fa6a3', 1.05, None), (0.13, 0.6, 3, CREMA, 1.25, BARRO),
            (-0.14, 1.04, 0, CREMA, 1.2, '#5f8f92'), (0.17, 1.04, 1, BARRO, 1, None),
            (-0.17, 1.48, 3, '#c98f9c', 1.2, None), (0.14, 1.48, 2, '#7fa6a3', 1.05, CREMA)):
            vasija(m, x, -0.03, z, cual, color, talla, banda)


# --- Los puestos -----------------------------------------------------------

def puesto_jefe():
    """El torno de alfarero, que mueve todo lo que pasa por el taller, y nueve bandejas: una por persona."""
    # Alfombra ovalada de trenza, la más grande: el centro del taller.
    m, color = lugar(-0.05, 0.25, 38), apagar(EQUIPO['jefe'])
    for k, tono in enumerate((mezclar(color, OSCURA, 0.3), color, mezclar(color, CREMA, 0.35), color, mezclar(color, CREMA, 0.2), color)):
        capa(m, [(x * 1.3, y) for x, y in redonda(1.06 - k * 0.15)], 0.002 + k * 0.0009, tono)
    m = lugar(-0.85, 0.72, 20)
    with mueble('torno'):
        torno(m, 0, 0, 0, [(0, 0.4), (0.07, 0.42), (0.07, 0.12), (0.12, 0.09)], MADERA, 20)
        torno(m, 0, 0, 0.1, [(0, 0.07), (0.62, 0.06)], METAL, 10)
        torno(m, 0, 0, 0.7, [(0, 0.5), (0.06, 0.53)], TABLA, 24)
        torno(m, 0, 0, 0.76, [(0, 0.44), (0.004, 0.44)], '#c99a70', 24, linea=0)
        torno(m, 0, 0, 0.764, [(0, 0.41), (0.004, 0.41)], TABLA, 24, linea=0)
        montones(m, 0.34, 0.1, 0.768, 0.2, 0.26, ['#35508a', BLANCO, '#e0a93a', BLANCO])
        # Una pieza a medio tornear sobre su plato, con las marcas de los dedos: sin ella parece una mesa.
        torno(m, -0.08, 0.13, 0.768, [(0, 0.23), (0.03, 0.23)], METAL, 18)
        torno(m, -0.08, 0.13, 0.798, [(0, 0.165), (0.03, 0.175), (0.05, 0.155), (0.09, 0.165), (0.11, 0.14), (0.15, 0.145), (0.17, 0.12), (0.25, 0.1), (0.31, 0.125), (0.33, 0.13)], BARRO, 16)
        torno(m, -0.08, 0.13, 1.128, [(0, 0.1), (0.004, 0.1)], OSCURA, 14, linea=0)
        # Timbre de latón.
        torno(m, -0.3, -0.22, 0.768, [(0, 0.1), (0.025, 0.1)], OSCURA, 14)
        torno(m, -0.3, -0.22, 0.793, [(0, 0.085), (0.04, 0.075), (0.075, 0.04), (0.085, 0.015), (0.11, 0.015)], '#e0a93a', 14)
        vasija(m, 0.38, -0.08, 0.76, 3, '#35508a', 0.8)
        for x, inclina, color in ((0.36, -0.03, '#b5302f'), (0.4, 0.04, '#e0a93a'), (0.38, 0.01, BLANCO)):
            palo(m, [(x, -0.08, 0.86), (x + inclina, -0.07, 1.08)], 0.012, color, 5, linea=0.5)
    m = lugar(0.72, 1.12, 8)
    with mueble('bandejas'):
        bloque(m, 0, 0, 0.05, 1.15, 0.34, 0.98, MADERA)
        bloque(m, 0, 0, 0, 1.0, 0.26, 0.06, OSCURA, linea=0)
        bloque(m, 0, 0, 1.03, 1.22, 0.4, 0.045, TABLA)
        for k, id in enumerate(['manager', 'video', 'carruseles', 'tendencias', 'ideas', 'estrategia', 'marcas', 'tecnico', 'jefe']):
            x, z = (k % 3 - 1) * 0.365, 0.71 - (k // 3) * 0.31
            bloque(m, x, -0.168, z, 0.325, 0.012, 0.265, NOCHE, linea=0)
            bloque(m, x, -0.19, z, 0.3, 0.04, 0.09, EQUIPO[id] if id != 'jefe' else '#e0a93a', linea=0.6)
            for i in range((k * 2 + 1) % 3 + 1):
                bloque(m, x + 0.02 * i - 0.02, -0.178, z + 0.09 + i * 0.022, 0.24, 0.02, 0.022, (BLANCO, CREMA)[i % 2], linea=0.4)
        vasija(m, -0.4, 0, 1.075, 2, '#e0a93a', 1.0)
        torno(m, 0.36, 0, 1.075, [(0, 0.08), (0.03, 0.08), (0.05, 0.02), (0.1, 0.02), (0.13, 0.07), (0.23, 0.1)], '#e0a93a', 12)


def puesto_manager():
    """El calendario de todo el equipo y el fichero de tarjetas."""
    color = apagar(EQUIPO['manager'])
    tapete(lugar(2.9, 2.85, 2), 1.9, 1.3, color, [(x, 0.05, mezclar(color, CREMA, 0.5)) for x in (-0.75, -0.65, 0.65, 0.75)])
    m = lugar(3.05, Y1)
    bloque(m, 0, -0.03, 0.98, 1.78, 0.05, 1.32, OSCURA)
    bloque(m, 0, -0.06, 1.02, 1.7, 0.012, 1.24, BLANCO, linea=0)
    bloque(m, 0, -0.068, 2.06, 1.7, 0.012, 0.2, '#6f9a7c', linea=0)
    for x in (-0.6, -0.2, 0.2, 0.6):
        torno(m, x, -0.075, 2.19, [(0, 0.02), (0.12, 0.02)], METAL, 6, linea=0.5)
    colores = list(EQUIPO.values())
    for j in range(4):
        for i in range(6):
            x, z = -0.7 + i * 0.28, 1.06 + j * 0.245
            bloque(m, x, -0.066, z, 0.245, 0.008, 0.21, '#eadfcd', linea=0)
            if (i * 5 + j * 3) % 7 not in (1, 4):
                bloque(m, x + 0.01, -0.074, z + 0.035, 0.19, 0.014, 0.12, colores[(i * 4 + j * 7) % 9], linea=0.4)
    with mueble('fichero'):
        m = lugar(3.05, Y1 - 0.24)
        cajonera(m, 0, 0, 1.6, 0.36, 0.66, 4, 3, '#4b6d59', [CREMA, '#d8674f', CREMA, CREMA, '#ecaa35'])
        # Tarjetero abierto con sus separadores.
        bloque(m, -0.35, -0.02, 0.695, 0.42, 0.26, 0.09, MADERA)
        for i in range(5):
            bloque(m, -0.35, -0.11 + i * 0.045, 0.76, 0.36, 0.012, 0.1 + 0.012 * i, (BLANCO, '#ecaa35', BLANCO, '#d8674f', BLANCO)[i], linea=0.4)
        montones(m, 0.25, 0, 0.695, 0.26, 0.2, ['#d8674f', BLANCO, '#ecaa35'])
        planta(m, 0.62, 0.02, 0.695, 0.62, 6, CREMA, fase=0.5)


def puesto_video():
    """Mesa de montaje en L: las pantallas en la esquina y, delante de Nico, el teclado, la rueda y la película extendida."""
    color = apagar(EQUIPO['video'])
    tapete(lugar(2.75, 0.3, 3), 2.1, 1.5, color, [(0, 1.7, mezclar(color, CREMA, 0.18)), ], flecos=False, esquina=0.3)
    m = lugar(3.12, 0.92)
    with mueble('montaje'):
        mesa(m, 0, 0, 1.7, 0.6, 0.7, '#a98bb0', OSCURA)
        p = m @ lugar(0.33, 0.05, -14)
        bloque(p, 0, 0.1, 0.7, 0.26, 0.18, 0.025, OSCURA)
        bloque(p, 0, 0.12, 0.72, 0.07, 0.05, 0.12, OSCURA, linea=0)
        bloque(p, 0, 0.1, 0.8, 0.9, 0.07, 0.56, NOCHE)
        bloque(p, 0, 0.06, 0.835, 0.83, 0.016, 0.49, '#4b3a63', linea=0)
        bloque(p, -0.17, 0.05, 1.06, 0.4, 0.016, 0.23, '#f4e3c4', linea=0)
        placa(p, [(-0.21, 1.11), (-0.11, 1.175), (-0.21, 1.24)], 0.042, 0.01, '#e4584a', linea=0)
        for x, z, w, tono in ((0.21, 1.2, 0.24, '#80508f'), (0.21, 1.1, 0.24, '#80508f'), (-0.25, 0.97, 0.28, '#f0c64a'), (0.08, 0.97, 0.32, '#58b79c'), (0.32, 0.97, 0.12, '#f0c64a'),
                              (-0.3, 0.88, 0.18, '#e4584a'), (-0.02, 0.88, 0.32, '#efa9c0'), (0.28, 0.88, 0.2, '#e4584a')):
            bloque(p, x, 0.05, z, w, 0.016, 0.065, tono, linea=0)
        bloque(p, -0.08, 0.04, 0.86, 0.012, 0.016, 0.2, BLANCO, linea=0)
        # El vídeo vertical, en la otra pantalla.
        p = m @ lugar(-0.52, 0.06, 8)
        bloque(p, 0, 0.1, 0.7, 0.24, 0.18, 0.025, OSCURA)
        bloque(p, 0, 0.12, 0.72, 0.07, 0.05, 0.12, OSCURA, linea=0)
        bloque(p, 0, 0.1, 0.8, 0.4, 0.07, 0.66, NOCHE)
        bloque(p, 0, 0.06, 0.835, 0.335, 0.016, 0.59, '#58b79c', linea=0)
        placa(p, [(-0.16, 0.84), (0.16, 0.84), (0.16, 1.02), (0.05, 1.14), (-0.05, 1.0), (-0.1, 1.06), (-0.16, 0.98)], 0.05, 0.01, '#80508f', linea=0)
        disco(p, 0.08, 0.05, 1.28, 0.055, 0.01, '#f0c64a', linea=0)
    # En ejes de Nico: x a su izquierda, -y hacia delante.
    m = lugar(*PUESTOS['video'][:3])
    with mueble('teclado'):
        mesa(m, -0.09, -0.55, 0.98, 0.5, 0.7, '#a98bb0', OSCURA)
        bloque(m, 0.03, -0.45, 0.7, 0.46, 0.17, 0.02, CREMA, linea=0.6)
        for j in range(3):
            for i in range(9):
                bloque(m, 0.03 + (i - 4) * 0.047, -0.395 - j * 0.05, 0.72, 0.036, 0.036, 0.006, '#e4584a' if (i, j) == (0, 0) else BLANCO, linea=0)
        torno(m, -0.31, -0.44, 0.7, [(0, 0.075), (0.03, 0.07)], NOCHE, 16)
        torno(m, -0.31, -0.44, 0.73, [(0, 0.052), (0.012, 0.05)], '#f0c64a', 16, linea=0.4)
        # Película extendida al fondo, con su lata.
        tira = m @ lugar(-0.12, -0.68, 5)
        bloque(tira, 0, 0, 0.7, 0.72, 0.1, 0.007, NOCHE, linea=0.5)
        for i in range(9):
            bloque(tira, -0.32 + i * 0.08, 0, 0.707, 0.062, 0.06, 0.003, ('#efa9c0', '#f0c64a', '#8fd0ca')[i % 3], linea=0)
        torno(m, 0.29, -0.67, 0.7, [(0, 0.09), (0.035, 0.09)], METAL, 16)
    # Cámara en su trípode, apuntando al set.
    m = lugar(3.84, -0.72, -75)
    with mueble('camara'):
        for a in (90, 210, 330):
            x, y = 0.2 * math.cos(math.radians(a)), 0.2 * math.sin(math.radians(a))
            palo(m, [(x, y, 0.01), (0, 0, 0.72)], 0.018, OSCURA, 5)
        bloque(m, 0, 0, 0.72, 0.17, 0.26, 0.17, '#80508f')
        torno(m @ Matrix.Translation((0, -0.12, 0.8)) @ Matrix.Rotation(math.pi / 2, 4, 'X'), 0, 0, 0, [(0, 0.055), (0.1, 0.055), (0.1, 0.075), (0.15, 0.08)], NOCHE, 12)
        for y in (-0.06, 0.09):
            disco(m @ Matrix.Rotation(math.pi / 2, 4, 'Z'), y, 0.03, 0.98, 0.09, 0.05, '#f0c64a', lados=12)


def lamina(m, x, y, z, ancho, dibujo):
    """Una lámina de carrusel, vertical, como las que Leo lleva en la mano."""
    alto = ancho * 1.25
    papel(m, x, y, z, ancho, alto)
    d = y - 0.012
    fondo, forma = (('#ea6f58', '#2f8f97'), ('#2f8f97', '#f0c64a'), ('#e3aa2d', '#8a4038'), ('#8fc0b5', '#ea6f58'))[dibujo % 4]
    bloque(m, x, d, z + alto * 0.36, ancho * 0.82, 0.01, alto * 0.55, fondo, linea=0)
    if dibujo % 2:
        placa(m, [(x - ancho * 0.25, z + alto * 0.42), (x + ancho * 0.25, z + alto * 0.42), (x + ancho * 0.05, z + alto * 0.8)], d - 0.004, 0.008, forma, linea=0)
    else:
        disco(m, x + ancho * 0.1, d - 0.004, z + alto * 0.62, ancho * 0.19, 0.008, forma, linea=0, lados=12)
    for i, w in enumerate((0.7, 0.45)):
        bloque(m, x - ancho * (0.41 - w / 2), d, z + alto * (0.2 - i * 0.11), ancho * w, 0.01, alto * 0.05, TINTA, linea=0)


def puesto_carruseles():
    """Mesa de composición con el cartel en marcha y, detrás, las láminas tendidas a secar, como antes las piezas esmaltadas."""
    # Lona de pintor, con lo que ha ido cayendo.
    m, color = lugar(-0.2, -2.6, 5), apagar(EQUIPO['carruseles'], 0.4)
    lona = [(-1.12, -0.72), (-0.35, -0.8), (0.5, -0.74), (1.1, -0.82), (1.16, -0.1), (1.06, 0.66), (0.3, 0.72), (-0.5, 0.66), (-1.06, 0.74), (-1.18, 0.05)]
    capa(m, lona, 0.002, mezclar(color, OSCURA, 0.3))
    capa(m, [(x * 0.965, y * 0.95) for x, y in lona], 0.0035, mezclar(color, CREMA, 0.3))
    for x, y, r, tono in ((-0.85, 0.42, 0.11, '#ea6f58'), (-0.68, 0.5, 0.045, '#ea6f58'), (0.82, 0.3, 0.13, '#2f8f97'), (0.98, 0.12, 0.05, '#2f8f97'), (0.6, 0.5, 0.06, '#8a4038'),
                          (-0.95, -0.1, 0.07, '#2f8f97'), (0.92, -0.5, 0.09, '#ea6f58'), (-0.6, -0.68, 0.07, '#8a4038')):
        capa(m @ lugar(x, y), redonda(r, 0.18, 5, 20), 0.005, mezclar(tono, color, 0.3))
    m = lugar(-0.3, -1.5)
    with mueble('tendedero'):
        for s in (-1, 1):
            palo(m, [(s * 0.78, 0, 0.03), (s * 0.79, 0, 1.42)], 0.02, MADERA, 6)
            bloque(m, s * 0.78, 0, 0, 0.06, 0.24, 0.04, MADERA)
        bloque(m, 0, 0, 0.14, 1.54, 0.03, 0.04, MADERA, linea=0.7)
        palo(m, [(-0.79, 0, 1.4), (0, 0, 1.345), (0.79, 0, 1.4)], 0.008, TINTA, 4, 8, linea=0)
        for i, x in enumerate((-0.57, -0.19, 0.19, 0.57)):
            alto = 1.355 + 0.03 * abs(x)
            lamina(m, x, -0.01, alto - 0.365, 0.29, i)
            bloque(m, x, -0.02, alto - 0.03, 0.03, 0.04, 0.07, '#e3aa2d', linea=0.4)
    m = lugar(-0.2, -2.96)
    with mueble('tablero'):
        mesa(m, 0, 0, 1.5, 0.52, 0.6)
        for x, y, tono in ((-0.46, -0.06, '#ea6f58'), (-0.55, 0.08, '#2f8f97'), (-0.63, -0.08, '#f0c64a')):
            torno(m, x, y, 0.6, [(0, 0.05), (0.09, 0.05)], CREMA, 10, linea=0.7)
            torno(m, x, y, 0.69, [(0, 0.044), (0.008, 0.044)], tono, 10, linea=0)
        vasija(m, -0.3, 0.16, 0.6, 3, '#7fa6a3', 0.75)
        # Cinco pinceles de alturas y colores distintos: con tres del color del bote parecía una mano.
        for dx, dy, alto, tono in ((-0.05, 0.0, 0.2, '#ea6f58'), (-0.02, 0.03, 0.27, '#f0c64a'), (0.01, -0.02, 0.17, '#2f8f97'), (0.035, 0.02, 0.24, BLANCO), (0.06, -0.01, 0.19, '#8a4038')):
            palo(m, [(-0.3 + dx * 0.5, 0.16 + dy * 0.5, 0.68), (-0.3 + dx * 1.5, 0.16 + dy * 1.5, 0.68 + alto)], 0.007, MADERA, 5, linea=0.4)
            bola(m, (-0.3 + dx * 1.55, 0.16 + dy * 1.55, 0.69 + alto), (0.013, 0.013, 0.028), tono, lados=6, anillos=5, linea=0.5)
        # El cartel, girado hacia Leo: título, hueco para la lámina y texto.
        p = lugar(*PUESTOS['carruseles'][:3])
        bloque(p, 0, -0.5, 0.6, 0.6, 0.36, 0.008, BLANCO, linea=0.5)
        bloque(p, 0.21, -0.5, 0.608, 0.13, 0.3, 0.004, '#2f8f97', linea=0)
        bloque(p, -0.23, -0.5, 0.608, 0.09, 0.3, 0.004, '#e3aa2d', linea=0)
    # Cesto con rollos de papel.
    m = lugar(-1.12, -3.3)
    with mueble('rollos'):
        torno(m, 0, 0, 0, [(0, 0.15), (0.32, 0.19), (0.32, 0.2), (0.36, 0.2)], MADERA, 12)
        for x, y, h, color in ((-0.07, 0.03, 0.75, BLANCO), (0.07, 0.06, 0.66, '#e3aa2d'), (0.01, -0.08, 0.58, '#8fc0b5')):
            palo(m, [(x, y, 0.1), (x * 1.8, y * 1.6, h)], 0.045, color, 8)


def puesto_tendencias():
    """Telescopio a la ventana, antena que escucha y el tablón donde todo se relaciona con hilo."""
    # Redonda, de cuerda en espiral, como un radar.
    m, color = lugar(-2.85, 0.3), apagar(EQUIPO['tendencias'])
    for k in range(5):
        capa(m, redonda(0.92 - k * 0.18), 0.002 + k * 0.001, mezclar(color, OSCURA, 0.25) if k == 0 else mezclar(color, CREMA, 0.4 * (k % 2)))
    m = lugar(X0, -0.4, 90)
    bloque(m, 0, -0.03, 1.0, 1.35, 0.05, 1.02, MADERA)
    bloque(m, 0, -0.06, 1.05, 1.25, 0.012, 0.92, '#e0b98d', linea=0)
    puntos = [(-0.44, 1.72), (0.02, 1.8), (0.43, 1.66), (-0.33, 1.24), (0.13, 1.33), (0.45, 1.17)]
    for i, (x, z) in enumerate(puntos):
        papel(m, x, -0.07, z - 0.12, 0.27, 0.23, (BLANCO, '#f3d06a', '#a9dcd6', '#f2a08e')[i % 4], linea=0.4)
        bloque(m, x, -0.084, z - 0.07, 0.17, 0.008, 0.02, TINTA, linea=0)
        bloque(m, x - 0.02, -0.084, z - 0.025, 0.13, 0.008, 0.02, TINTA, linea=0)
        disco(m, x, -0.08, z + 0.065, 0.022, 0.02, '#c4453f', linea=0, lados=8)
    for a, b in ((0, 1), (1, 2), (1, 4), (3, 4), (0, 3), (4, 5)):
        palo(m, [(puntos[i][0], -0.095, puntos[i][1] + 0.065) for i in (a, b)], 0.006, '#c4453f', 4, linea=0)
    m = lugar(X0 + 0.24, -0.4, 90)
    with mueble('escucha'):
        cajonera(m, 0, 0, 1.3, 0.38, 0.6, 3, 2, '#2b7f86', [CREMA, '#8fd0ca'])
        # Antena parabólica.
        palo(m, [(-0.42, 0, 0.63), (-0.42, 0, 0.8)], 0.025, METAL, 6)
        plato = m @ Matrix.Translation((-0.42, 0.02, 0.88)) @ Matrix.Rotation(math.radians(62), 4, 'X') @ Matrix.Rotation(math.radians(-18), 4, 'Y')
        torno(plato, 0, 0, 0, [(-0.02, 0.04), (0.02, 0.14), (0.08, 0.21), (0.09, 0.21), (0.035, 0.12), (0.02, 0.03)], CREMA, 16)
        palo(plato, [(0, 0, 0.02), (0, 0, 0.19)], 0.01, OSCURA, 5, linea=0.5)
        bola(plato, (0, 0, 0.2), (0.028, 0.028, 0.028), '#eba531', lados=8, anillos=5, linea=0.6)
        # Radio con su dial y la curva que sube.
        bloque(m, 0.2, 0, 0.635, 0.5, 0.22, 0.3, '#eba531')
        bloque(m, 0.12, -0.112, 0.69, 0.28, 0.014, 0.19, NOCHE, linea=0)
        palo(m, [(0.0, -0.13, 0.73), (0.07, -0.13, 0.76), (0.13, -0.13, 0.74), (0.24, -0.13, 0.85)], 0.009, '#7fe0d4', 4, 10, linea=0)
        for z in (0.73, 0.84):
            disco(m, 0.37, -0.11, z, 0.035, 0.025, CREMA, linea=0.5, lados=10)
        palo(m, [(0.4, 0.05, 0.93), (0.52, 0.05, 1.22)], 0.009, METAL, 5, linea=0.5)
    m = lugar(-3.55, 1.45, 118)
    with mueble('telescopio'):
        for a in (30, 150, 270):
            x, y = 0.24 * math.cos(math.radians(a)), 0.24 * math.sin(math.radians(a))
            palo(m, [(x, y, 0.01), (0, 0, 0.86)], 0.02, MADERA, 5)
        bola(m, (0, 0, 0.88), (0.05, 0.05, 0.05), OSCURA, lados=8, anillos=5)
        # Mira hacia arriba y afuera; el ocular queda del lado de Inés.
        tubo = m @ Matrix.Translation((0, 0, 0.96)) @ Matrix.Rotation(math.radians(-62), 4, 'X')
        torno(tubo, 0, 0, -0.42, [(0, 0.03), (0.08, 0.03), (0.08, 0.05), (0.3, 0.05), (0.3, 0.068), (0.6, 0.068), (0.6, 0.085), (0.86, 0.085)], '#1b9a97', 12)
        torno(tubo, 0, 0, -0.14, [(0, 0.073), (0.05, 0.073)], '#eba531', 12, linea=0.6)
        torno(tubo, 0, 0, 0.36, [(0, 0.092), (0.06, 0.092)], '#eba531', 12, linea=0.6)


def puesto_ideas():
    """Una bombilla enorme, un puf y notas pegadas por todas partes, hasta en el cristal."""
    # Una flor de fieltro recortada a mano.
    m, color = lugar(-2.65, -2.5, 12), apagar(EQUIPO['ideas'], 0.35)
    for r, z, tono in ((1.0, 0.002, mezclar(color, OSCURA, 0.25)), (0.94, 0.0035, color), (0.42, 0.005, mezclar(color, CREMA, 0.55))):
        capa(m, redonda(r, 0.13, 6, 72), z, tono)
    m = lugar(X0, 0, 90)
    colores = ['#ffd84f', '#efa9c0', '#8fd0ca', '#f6a37e', '#c9b3e0']
    for i, (x, z) in enumerate(((-3.3, 1.12), (-3.0, 1.45), (-2.72, 1.05), (-2.45, 1.62), (-2.2, 1.2), (-1.85, 1.5), (-1.62, 1.1), (-3.22, 1.78), (-1.95, 1.86))):
        bloque(m @ Matrix.Translation((x, 0.08, z)) @ Matrix.Rotation(math.radians((-8, 6, 3, -5, 9)[i % 5]), 4, 'Y'), 0, 0, 0, 0.2, 0.014, 0.19, colores[i % 5], linea=0.5)
    # Lámpara de pie: la idea encendida.
    m = lugar(-3.62, -1.55)
    with mueble('bombilla'):
        torno(m, 0, 0, 0, [(0, 0.2), (0.05, 0.18)], '#5b4a8f', 14)
        palo(m, [(0, 0, 0.05), (0.03, 0, 0.5), (0, 0, 0.92)], 0.024, '#5b4a8f', 6, 6)
        torno(m, 0, 0, 0.92, [(0, 0.07), (0.05, 0.09), (0.05, 0.08), (0.1, 0.09), (0.1, 0.08), (0.15, 0.09)], METAL, 12)
        torno(m, 0, 0, 1.07, [(0, 0.085), (0.1, 0.13), (0.22, 0.215), (0.34, 0.235), (0.45, 0.19), (0.52, 0.1), (0.545, 0.03)], '#ffe27a', 16)
        for a in range(5):
            t = math.radians(a * 36 - 72 + 90)
            palo(lugar(-3.62, -1.55, 45), [(0.3 * math.cos(t), 0, 1.36 + 0.3 * math.sin(t)), (0.38 * math.cos(t), 0, 1.36 + 0.38 * math.sin(t))], 0.016, '#f0a93a', 5, linea=0.5)
    m = lugar(-3.45, -3.0, 40)
    with mueble('puf'):
        bola(m, (0, 0, 0.23), (0.46, 0.44, 0.25), '#8b6bb5', lados=14, anillos=8)
        bola(m, (-0.04, 0.2, 0.43), (0.33, 0.21, 0.27), '#8b6bb5', (18, 0, 0), 12, 8)
        bola(m, (0.05, -0.02, 0.46), (0.17, 0.15, 0.06), '#ffc4dd', (0, 8, 0), 10, 6)
    m = lugar(-2.62, -3.62, 12)
    with mueble('juguetes'):
        bloque(m, 0, 0, 0, 0.5, 0.32, 0.25, '#3aa9a2', abre=1.06)
        bloque(m, 0, 0, 0.25, 0.46, 0.28, 0.006, OSCURA, linea=0)
        bola(m, (-0.12, 0, 0.29), (0.11, 0.11, 0.11), '#f07a62', lados=10, anillos=7)
        placa(m, [(0.12 + (0.13 if k % 2 == 0 else 0.06) * math.sin(math.pi * k / 5), 0.34 + (0.13 if k % 2 == 0 else 0.06) * math.cos(math.pi * k / 5)) for k in range(10)], 0.02, 0.05, '#ffd84f')


def puesto_estrategia():
    """Tablero de resultados, reloj y una rosa de los vientos: medir y decidir el rumbo."""
    color = apagar(EQUIPO['estrategia'], 0.3)
    m = lugar(0.3, 2.75, -3)
    tapete(m, 1.75, 1.35, color, flecos=False)
    # Rombos en fila, medidos.
    for x in (-0.56, 0, 0.56):
        for r, z, tono in ((0.27, 0.006, mezclar(color, CREMA, 0.55)), (0.15, 0.007, mezclar(color, OSCURA, 0.3))):
            capa(m, [(x - r, 0), (x, -r * 1.7), (x + r, 0), (x, r * 1.7)], z, tono)
    m = lugar(0.3, Y1)
    bloque(m, 0, -0.03, 0.98, 1.5, 0.05, 1.12, '#3c4757')
    bloque(m, 0, -0.06, 1.03, 1.41, 0.012, 1.02, '#5a6a7b', linea=0)
    for z in (1.35, 1.58, 1.81):
        bloque(m, 0, -0.066, z, 1.25, 0.006, 0.008, '#8494a4', linea=0)
    bloque(m, 0, -0.07, 1.12, 1.25, 0.01, 0.022, BLANCO, linea=0)
    bloque(m, -0.62, -0.07, 1.12, 0.022, 0.01, 0.82, BLANCO, linea=0)
    for i, (h, color) in enumerate(((0.2, '#a9c3d6'), (0.31, '#a9c3d6'), (0.26, '#c4453f'), (0.45, '#a9c3d6'), (0.6, '#f0b93a'))):
        bloque(m, -0.44 + i * 0.235, -0.07, 1.142, 0.15, 0.03, h, color, linea=0.5)
    palo(m, [(-0.5, -0.12, 1.45), (-0.2, -0.12, 1.57), (0.05, -0.12, 1.53), (0.42, -0.12, 1.85)], 0.014, BLANCO, 5, 3, linea=0)
    placa(m, [(0.36, 1.86), (0.5, 1.93), (0.47, 1.78)], -0.11, 0.02, BLANCO, linea=0)
    with mueble('cuadros'):
        m = lugar(0.32, Y1 - 0.23)
        cajonera(m, 0, 0, 1.3, 0.36, 0.66, 2, 3, MADERA, [CREMA, '#e8cfae'])
        # Rosa de los vientos sobre su peana.
        torno(m, -0.4, 0, 0.695, [(0, 0.09), (0.03, 0.08), (0.05, 0.025), (0.09, 0.025)], OSCURA, 12)
        disco(m, -0.4, 0.03, 0.96, 0.185, 0.05, '#f0b93a', lados=20)
        disco(m, -0.4, -0.02, 0.96, 0.15, 0.008, BLANCO, linea=0, lados=20)
        for a, color in ((0.5, '#c4453f'), (0.5 + math.pi, '#3c4757')):
            s, k = math.sin(a), math.cos(a)
            placa(m, [(-0.4 + s * 0.135, 0.96 + k * 0.135), (-0.4 + k * 0.035, 0.96 - s * 0.035), (-0.4 - k * 0.035, 0.96 + s * 0.035)], -0.03, 0.01, color, linea=0)
        # Barras de madera para probar repartos.
        for i, (h, color) in enumerate(((0.12, '#c4453f'), (0.2, '#f0b93a'), (0.29, '#a9c3d6'))):
            bloque(m, 0.1 + i * 0.14, -0.02, 0.695, 0.115, 0.115, h, color, linea=0.8)
        montones(m, 0.52, 0.0, 0.695, 0.18, 0.24, [BLANCO, '#3c4757', BLANCO])


def butaca(m, color):
    """Baja y mullida. El asiento acaba pronto para que las piernas caigan por delante."""
    for s in (-1, 1):
        for t in (-1, 1):
            bloque(m, s * 0.25, t * 0.17, 0, 0.05, 0.05, 0.08, OSCURA)
    bloque(m, 0, 0.02, 0.07, 0.72, 0.42, 0.07, color)
    bloque(m, 0, 0.0, 0.14, 0.57, 0.42, ASIENTO - 0.14, mezclar(color, BLANCO, 0.35), linea=0.7)
    bloque(m, 0, 0.25, 0.1, 0.76, 0.12, 0.62, color, abre=1.06)
    for s in (-1, 1):
        bloque(m, s * 0.35, 0.02, 0.12, 0.12, 0.42, 0.3, color, abre=1.04)


def puesto_marcas():
    """Rincón para negociar: Olga en su butaca, el cliente en la de enfrente y el acuerdo en la mesa."""
    # Alfombra buena, de las de impresionar, con su medallón.
    m, color = lugar(2.5, -2.3, 4), apagar(EQUIPO['marcas'], 0.35)
    claro, oscuro = mezclar(color, CREMA, 0.45), mezclar(color, OSCURA, 0.4)
    tapete(m, 1.75, 2.1, color, [(x, 0.03, claro) for x in (-0.72, 0.72)])
    for r, z, tono in ((0.5, 0.0055, claro), (0.42, 0.0063, oscuro), (0.24, 0.007, claro)):
        capa(m, [(x * 0.85, y * 1.4) for x, y in redonda(r, 0.09, 8, 48)], z, tono)
    # En ejes de Olga: x a su izquierda, -y hacia delante.
    olga = lugar(*PUESTOS['marcas'][:3])
    with mueble('butaca de Olga'):
        butaca(olga @ lugar(0, 0.39), '#27807f')
    with mueble('butaca del cliente'):
        butaca(olga @ lugar(-1.2, -0.42, -105), '#b5566c')
    m = olga @ lugar(-0.43, -0.27)
    with mueble('mesa de acuerdos'):
        torno(m, 0, 0, 0, [(0, 0.17), (0.04, 0.16), (0.07, 0.05), (0.45, 0.05)], OSCURA, 14)
        torno(m, 0, 0, 0.45, [(0, 0.28), (0.04, 0.3)], TABLA, 22)
        # Un puente une dos orillas, que es su trabajo.
        r = m @ lugar(-0.1, -0.17, 25) @ Matrix.Translation((0, 0, 0.49)) @ Matrix.Scale(0.55, 4)
        bloque(r, 0, 0, 0.065, 0.6, 0.13, 0.03, '#97324b', linea=0.7)
        for x in (-0.15, 0.15):
            bloque(r, x, 0, 0, 0.05, 0.17, 0.33, '#e9c465', linea=0.7, abre=0.85)
        for y in (-0.07, 0.07):
            palo(r, [(-0.29, y, 0.095), (-0.15, y, 0.315), (0, y, 0.135), (0.15, y, 0.315), (0.29, y, 0.095)], 0.012, '#97324b', 4, 16, linea=0.4)
    m = lugar(3.72, -3.1, -12)
    with mueble('muestras'):
        bloque(m, 0, 0, 0, 0.44, 0.38, 0.28, '#e2ae48')
        bloque(m, 0, -0.195, 0, 0.07, 0.012, 0.28, '#97324b', linea=0)
        bloque(m, -0.04, 0.02, 0.28, 0.32, 0.28, 0.2, '#27807f')
        bloque(m, -0.04, -0.125, 0.28, 0.055, 0.012, 0.2, '#e9c465', linea=0)
        bloque(m, 0.02, 0.0, 0.48, 0.2, 0.19, 0.14, '#e8b7a8')
        for s in (-1, 1):
            bola(m, (0.02 + s * 0.05, 0, 0.645), (0.05, 0.022, 0.032), '#c4453f', (0, s * 20, 0), 8, 5, linea=0.7)


def puesto_tecnico():
    """Banco bajo, a su medida, con el panel de herramientas y las bobinas de cable."""
    # Esterilla de goma con acanaladuras, de las que evitan calambres.
    color = apagar(EQUIPO['tecnico'], 0.45)
    tapete(lugar(-2.15, 2.75, 4), 1.5, 1.35, color, [(-0.6 + i * 0.15, 0.03, mezclar(color, OSCURA, 0.22)) for i in range(9)], flecos=False, esquina=0.14)
    m = lugar(-2.06, Y1)
    bloque(m, 0, -0.03, 0.85, 1.12, 0.05, 0.86, '#5d7f2c')
    bloque(m, 0, -0.06, 0.9, 1.03, 0.012, 0.76, '#c9d79a', linea=0)
    # Destornillador, llave, alicates y un enchufe: la silueta basta.
    for x, color in ((-0.4, '#d8434e'), (-0.27, '#f0862b')):
        bloque(m, x, -0.08, 1.36, 0.06, 0.04, 0.17, color, linea=0.6)
        bloque(m, x, -0.08, 1.14, 0.022, 0.03, 0.22, METAL, linea=0.6)
    bloque(m, -0.08, -0.08, 1.1, 0.05, 0.03, 0.36, METAL, linea=0.6)
    poner(c.aro(m @ Vector((-0.08, -0.09, 1.5)), (0, 1, 0), 0.055, 0.02, METAL, SUELTO, 12, 5, linea=0.6))
    for s in (-1, 1):
        palo(m, [(0.13 + s * 0.07, -0.085, 1.08), (0.13 + s * 0.06, -0.085, 1.26), (0.13 - s * 0.035, -0.085, 1.47)], 0.02, '#d8434e', 5, 6, linea=0.6)
    poner(c.aro(m @ Vector((0.38, -0.09, 1.38)), (0, 1, 0), 0.1, 0.028, '#3f8fa0', SUELTO, 16, 5, linea=0.6))
    poner(c.aro(m @ Vector((0.36, -0.09, 1.1)), (0, 1, 0), 0.075, 0.024, '#f0862b', SUELTO, 14, 5, linea=0.6))
    with mueble('banco'):
        m = lugar(-2.06, Y1 - 0.25)
        mesa(m, 0, 0, 1.1, 0.4, 0.56, TABLA, '#5d7f2c')
        bloque(m, 0, 0.02, 0.16, 0.98, 0.32, 0.035, MADERA, linea=0.7)
        bloque(m, -0.28, 0, 0.195, 0.34, 0.24, 0.18, '#d8434e')
        bloque(m, 0.22, 0, 0.195, 0.3, 0.24, 0.13, CREMA)
        # Un aparato abierto y su enchufe suelto.
        bloque(m, 0.12, 0, 0.56, 0.42, 0.26, 0.13, '#5d6b7d')
        for i, color in enumerate(('#d8434e', '#f0c64a', '#58b79c', '#f0862b')):
            bloque(m, -0.03 + i * 0.1, -0.135, 0.6, 0.055, 0.012, 0.05, color, linea=0)
        palo(m, [(-0.09, 0, 0.62), (-0.2, -0.05, 0.7), (-0.29, -0.02, 0.6), (-0.36, -0.05, 0.6)], 0.014, '#d8434e', 5, 10, linea=0.6)
        bloque(m, -0.41, -0.05, 0.56, 0.1, 0.09, 0.08, '#f0862b', linea=0.7)
    m = lugar(-3.72, 2.12)
    with mueble('bobina'):
        torno(m, 0, 0, 0, [(0, 0.22), (0.035, 0.22), (0.035, 0.13)], TABLA, 16)
        torno(m, 0, 0, 0.035, [(0, 0.17), (0.09, 0.18), (0.18, 0.17)], '#f0862b', 16)
        torno(m, 0, 0, 0.215, [(0, 0.22), (0.035, 0.22)], TABLA, 16)
        torno(m, 0, 0, 0.25, [(0, 0.05), (0.004, 0.05)], NOCHE, 10, linea=0)


def verde():
    with mueble('planta de la ventana'):
        planta(lugar(1.62, 3.5), 0, 0, 0, 1.35, 9, '#7fa6a3', fase=0.4)
    with mueble('planta del borde'):
        planta(lugar(3.8, -3.72), 0, 0, 0, 0.85, 7, BARRO, fase=1.9)
    # En los alféizares.
    planta(lugar(X0 + 0.02, 0.72, 90), 0, 0, 0.855, 0.6, 6, '#c98f9c')
    m = lugar(X0 + 0.02, 2.0, 90)
    vasija(m, 0, 0, 0.855, 0, '#7fa6a3', 0.9)


# --- Montaje ---------------------------------------------------------------

def contornear(ob):
    """Casco de tinta: la pieza inflada y vuelta del revés. Aquí se hace una vez y así el navegador no gasta un sombreado propio."""
    grosor = GROSOR * ob.data.attributes['_LINEA'].data[0].value
    if not grosor:
        return None
    malla = bmesh.new()
    malla.from_mesh(ob.data)
    malla.normal_update()
    nuevos = [v.co + v.normal * grosor * min(v.calc_shell_factor(), 1.8) for v in malla.verts]
    # Lo que se apoya en algo también lleva su línea abajo: la base no se hunde en el suelo, solo sobresale.
    base = min(v.co.z for v in malla.verts) + 0.006
    for v, co in zip(malla.verts, nuevos):
        v.co = (co.x, co.y, max(co.z, base))
    bmesh.ops.reverse_faces(malla, faces=malla.faces)
    datos = bpy.data.meshes.new('contorno')
    malla.to_mesh(datos)
    malla.free()
    datos.materials.clear()
    datos.materials.append(bpy.data.materials['contorno'])
    casco = bpy.data.objects.new('contorno', datos)
    bpy.context.collection.objects.link(casco)
    return casco


def apoyos(muebles):
    """Mancha oscura donde cada pieza toca el suelo: la misma que el navegador pone bajo los pies de los personajes."""
    manchas = []
    for ob in muebles:
        v = [ob.matrix_world @ w.co for w in ob.data.vertices]
        if min(p.z for p in v) > 0.03 or max(p.z for p in v) < 0.03:
            continue
        base = [p.xy for p in v if p.z < 0.1]
        planta = [base[i] for i in convex_hull_2d(base)]
        centro = sum(planta, Vector((0, 0))) / len(planta)
        manchas.append(c.pieza([(*(p + (p - centro).normalized() * 0.045), 0.009) for p in planta], [tuple(range(len(planta)))], TINTA, SUELTO, 'apoyo', 0))
    return c.unir(manchas)


def nodo(nombre, x, y, vuelta):
    vacio = bpy.data.objects.new(nombre, None)
    vacio.matrix_world = lugar(x, y, vuelta)
    bpy.context.collection.objects.link(vacio)
    return vacio


def construir():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    c.materiales()
    tinta = bpy.data.materials.new('contorno')
    tinta.use_backface_culling = True
    next(n for n in tinta.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (*c.lineal(TINTA), 1)

    # Tras las ventanas no hay nada que ver: el cristal lleva él solo el color del cielo.
    next(n for n in bpy.data.materials['cristal'].node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Alpha'].default_value = 0.8

    apoyo = bpy.data.materials.new('apoyo')
    next(n for n in apoyo.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Alpha'].default_value = 0.24

    edificio()
    obra = len(piezas)
    horno()
    alacena()
    for id, (x, y, vuelta, (sx, sy), (dx, dy)) in PUESTOS.items():
        globals()[f'puesto_{id}']()
        puesto = nodo(f'puesto_{id}', x, y, vuelta)
        if id == 'marcas':
            puesto['sentado'] = True  # para salir hay que levantarse antes de moverse
        x, y = x + sx, y + sy
        nodo(f'salida_{id}', x, y, vuelta)
        nodo(f'entrega_{id}', x + dx, y + dy, math.degrees(math.atan2(-dx, dy)))
    verde()

    apoyo = apoyos(piezas[obra:])
    contorno = c.unir([casco for casco in map(contornear, piezas) if casco])
    # Suelo y paredes van aparte porque no dan sombra: solo la reciben, y así no llenan el mapa de sombras.
    partes = {'edificio': c.unir(piezas[:obra]), 'muebles': c.unir(piezas[obra:]), 'contorno': contorno, 'apoyo': apoyo, 'cristal': c.unir(cristales)}
    for nombre, ob in partes.items():
        ob.name = nombre
        # Aristas vivas en cajas y bordes; lo torneado queda redondo. La tinta no lleva luz: sin aristas gasta un tercio de vértices.
        if ob is not contorno:
            ob.data.set_sharp_from_angle(angle=math.radians(40))
    escena = bpy.context.scene
    escena['limites'] = {'x0': X0, 'z0': -Y1, 'x1': X1, 'z1': -Y0}
    escena['obstaculos'] = obstaculos
    escena['vista'] = VISTA
    ruta = AQUI.parent / 'public' / 'modelos' / 'oficina.glb'
    bpy.ops.export_scene.gltf(filepath=str(ruta), export_format='GLB', export_animations=False, export_vertex_color='MATERIAL', export_extras=True)
    print(f'{ruta.name}: {sum(c.contar(o.data) for o in partes.values())} triángulos, {ruta.stat().st_size / 1024:.0f} KB')
