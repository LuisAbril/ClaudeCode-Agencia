"""Piezas compartidas por todos los personajes: geometría, esqueleto, poses y exportación.

Convenio: metros, Z arriba, el personaje mira hacia -Y y su izquierda (.L) es +X.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

FPS = 30
LADOS = {'L': 1, 'R': -1}


# --- Geometría -------------------------------------------------------------

def lineal(hexa):
    canales = [int(hexa[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in canales]


def curva(valores, n):
    """Catmull-Rom por todos los valores, en n + 1 muestras."""
    v = [np.atleast_1d(np.array(x, float)) for x in valores]
    v = [2 * v[0] - v[1], *v, 2 * v[-1] - v[-2]]
    salida = []
    for i in range(n + 1):
        t = i / n * (len(v) - 3)
        j = min(int(t), len(v) - 4)
        t -= j
        a, b, c, d = v[j:j + 4]
        salida.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3))
    return salida


def pieza(verts, caras, color, pesos, material='plano', linea=1):
    """Crea un objeto. `pesos` es un hueso o una función punto -> {hueso: peso}; `linea`, el grosor relativo del contorno."""
    malla = bpy.data.meshes.new('pieza')
    malla.from_pydata([tuple(v) for v in verts], [], caras)
    ob = bpy.data.objects.new('pieza', malla)
    bpy.context.collection.objects.link(ob)
    malla.materials.append(bpy.data.materials[material])
    vestir(ob, color, pesos, linea)
    return ob


def vestir(ob, color, pesos, linea=1):
    malla = ob.data
    malla.shade_smooth()
    capa = malla.color_attributes.get('Color') or malla.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    grosor = malla.attributes.get('_LINEA') or malla.attributes.new('_LINEA', 'FLOAT', 'POINT')
    grosor.data.foreach_set('value', [linea] * len(malla.vertices))
    rgb = lineal(color)
    for v in malla.vertices:
        capa.data[v.index].color = (*rgb, 1)
        for hueso, peso in ({pesos: 1} if isinstance(pesos, str) else pesos(v.co)).items():
            if peso > 0.001:
                grupo = ob.vertex_groups.get(hueso) or ob.vertex_groups.new(name=hueso)
                grupo.add([v.index], peso, 'REPLACE')


def tubo(puntos, radios, color, pesos, lados=12, n=16, ref=(0, 1, 0), material='plano', redondeo=2, linea=1):
    """Tubo con puntas redondas. Cada radio es un número o (eje ref, eje perpendicular)."""
    eje = [Vector(p) for p in curva(puntos, n)]
    radios = curva([r if isinstance(r, (tuple, list)) else (r, r) for r in radios], n)
    ref = Vector(ref)
    anillos = []
    for i, p in enumerate(eje):
        tangente = (eje[min(i + 1, n)] - eje[max(i - 1, 0)]).normalized()
        a = (ref - tangente * ref.dot(tangente)).normalized()
        anillos.append((p, tangente, a, tangente.cross(a), radios[i]))

    def punta(anillo, signo):
        p, t, a, b, r = anillo
        angulos = [math.pi / 2 * k / (redondeo + 1) for k in range(1, redondeo + 1)]
        return [(p + t * signo * min(r) * math.sin(x), t, a, b, r * math.cos(x)) for x in angulos]

    inicio, fin = punta(anillos[0], -1), punta(anillos[-1], 1)
    polos = [anillos[0][0] - anillos[0][1] * min(anillos[0][4]), anillos[-1][0] + anillos[-1][1] * min(anillos[-1][4])]
    anillos = inicio[::-1] + anillos + fin
    verts = []
    for p, _, a, b, r in anillos:
        for k in range(lados):
            x = 2 * math.pi * k / lados
            verts.append(p + a * r[0] * math.cos(x) + b * r[1] * math.sin(x))
    caras = rejilla(len(anillos), lados)
    s, u = len(verts), len(verts) - lados
    caras += [(s, (k + 1) % lados, k) for k in range(lados)]
    caras += [(s + 1, u + k, u + (k + 1) % lados) for k in range(lados)]
    return pieza(verts + polos, caras, color, pesos, material, linea)


def rejilla(filas, lados):
    return [
        (i * lados + k, i * lados + (k + 1) % lados, (i + 1) * lados + (k + 1) % lados, (i + 1) * lados + k)
        for i in range(filas - 1) for k in range(lados)
    ]


def bola(centro, radios, color, pesos, lados=16, anillos=10, material='plano', forma=None, linea=1):
    centro, verts = Vector(centro), []
    for i in range(1, anillos):
        f = math.pi * i / anillos
        for k in range(lados):
            x = 2 * math.pi * k / lados
            verts.append(Vector((math.sin(f) * math.cos(x), math.sin(f) * math.sin(x), -math.cos(f))))
    caras = rejilla(anillos - 1, lados)
    s, u = len(verts), len(verts) - lados
    verts += [Vector((0, 0, -1)), Vector((0, 0, 1))]
    caras += [(s, (k + 1) % lados, k) for k in range(lados)]
    caras += [(s + 1, u + k, u + (k + 1) % lados) for k in range(lados)]
    if forma:
        verts = [forma(v) for v in verts]
    return pieza([centro + v * Vector(radios) for v in verts], caras, color, pesos, material, linea)


def aro(centro, normal, radio, grosor, color, pesos, lados=22, seccion=6, achatado=1, linea=1):
    centro, normal = Vector(centro), Vector(normal).normalized()
    a = normal.orthogonal().normalized() if abs(normal.z) < 0.9 else Vector((1, 0, 0))
    b = normal.cross(a)
    verts = []
    for i in range(lados):
        x = 2 * math.pi * i / lados
        fuera = a * math.cos(x) + b * math.sin(x) * achatado
        for k in range(seccion):
            y = 2 * math.pi * k / seccion
            verts.append(centro + fuera * (radio + grosor * math.cos(y)) + normal * grosor * math.sin(y))
    caras = [
        (i * seccion + k, (i + 1) % lados * seccion + k, (i + 1) % lados * seccion + (k + 1) % seccion, i * seccion + (k + 1) % seccion)
        for i in range(lados) for k in range(seccion)
    ]
    return pieza(verts, caras, color, pesos, linea=linea)


def marco(origen, y, z):
    """Dónde está en reposo un accesorio: su eje Z es el largo y su -Y, la cara que se enseña."""
    y, z = Vector(y), Vector(z).normalized()
    y = (y - z * y.dot(z)).normalized()
    return Matrix.Translation(origen) @ Matrix((y.cross(z), y, z)).transposed().to_4x4()


def torno(marco, perfil, color, pesos, lados=16, linea=1):
    """Pieza torneada de caras planas: perfil = [(z, radio), ...] sobre el eje Z de `marco`."""
    verts = [marco @ Vector((r * math.cos(x), r * math.sin(x), z)) for z, r in perfil for x in (2 * math.pi * k / lados for k in range(lados))]
    fin = len(verts)
    caras = rejilla(len(perfil), lados) + [(fin, (k + 1) % lados, k) for k in range(lados)]
    caras += [(fin + 1, fin - lados + k, fin - lados + (k + 1) % lados) for k in range(lados)]
    return cerrar(pieza(verts + [marco @ Vector((0, 0, perfil[i][0])) for i in (0, -1)], caras, color, pesos, linea=linea))


def caja(marco, centro, medio, color, pesos):
    """Caja de aristas vivas para dibujos y marcas pegadas a otra pieza: no lleva contorno."""
    verts, caras = [], []
    for eje in range(3):
        for s in (1, -1):
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                v = [0, 0, 0]
                v[eje], v[(eje + 1) % 3], v[(eje + 2) % 3] = s, a, b
                verts.append(marco @ (Vector(centro) + Vector(v) * Vector(medio)))
            n = len(verts)
            caras.append(tuple(range(n - 4, n))[::s])
    return pieza(verts, caras, color, pesos, linea=0)


def anillo(puntos, grueso, alto, color, pesos, seccion=6, linea=1):
    """Aro que sigue un contorno cerrado cualquiera: cinturones y ribetes de cuerpos que no son redondos."""
    puntos = [Vector(p) for p in puntos]
    n, verts = len(puntos), []
    for i, p in enumerate(puntos):
        fuera = (puntos[(i + 1) % n] - puntos[i - 1]).cross(Vector((0, 0, 1))).normalized()
        for k in range(seccion):
            y = 2 * math.pi * (k + 0.5) / seccion
            verts.append(p + fuera * grueso * math.cos(y) + Vector((0, 0, alto * math.sin(y))))
    return cerrar(pieza(verts, [
        (i * seccion + k, (i + 1) % n * seccion + k, (i + 1) % n * seccion + (k + 1) % seccion, i * seccion + (k + 1) % seccion)
        for i in range(n) for k in range(seccion)], color, pesos, linea=linea))


def lamina(punto, columnas, filas, grosor, color, pesos, linea=1):
    """Placa fina y cerrada sobre la superficie punto(u, v), con u y v de 0 a 1."""
    def cortes(n):  # una fila pegada a cada borde mantiene plana la cara
        return [0, 0.04, *(i / n for i in range(1, n)), 0.96, 1]
    us, vs, e = cortes(columnas), cortes(filas), 0.002
    w, h, delante, detras = len(us), len(vs), [], []
    for v in vs:
        for u in us:
            p = Vector(punto(u, v))
            a, b = Vector(punto(u + e, v)) - Vector(punto(u - e, v)), Vector(punto(u, v + e)) - Vector(punto(u, v - e))
            n = a.cross(b).normalized() * grosor / 2
            delante.append(p + n)
            detras.append(p - n)
    m = w * h
    caras = [(j * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i) for j in range(h - 1) for i in range(w - 1)]
    caras += [tuple(m + i for i in reversed(f)) for f in caras]
    borde = [*range(w - 1), *(j * w + w - 1 for j in range(h - 1)), *(m - 1 - i for i in range(w - 1)), *((h - 1 - j) * w for j in range(h - 1))]
    caras += [(a, a + m, b + m, b) for a, b in zip(borde, borde[1:] + borde[:1])]
    return cerrar(pieza(delante + detras, caras, color, pesos, linea=linea))


def cerrar(ob):
    """Pone todas las caras de una pieza cerrada mirando hacia fuera."""
    malla = bmesh.new()
    malla.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(malla, faces=malla.faces)
    malla.to_mesh(ob.data)
    malla.free()
    return ob


def casquete(centro, radios, hacia, angulo, color, pesos, escala=1, lados=16, anillos=4, linea=0):
    """Trozo de elipsoide alrededor de una dirección: iris, pupila y párpado."""
    centro, radios = Vector(centro), Vector(radios) * escala
    hacia = Vector(hacia).normalized()
    a = hacia.orthogonal().normalized()
    b = hacia.cross(a)
    verts = [hacia]
    for i in range(1, anillos + 1):
        f = math.radians(angulo) * i / anillos
        verts += [hacia * math.cos(f) + (a * math.cos(x) + b * math.sin(x)) * math.sin(f)
                  for x in (2 * math.pi * k / lados for k in range(lados))]
    caras = [(0, 1 + k, 1 + (k + 1) % lados) for k in range(lados)]
    caras += [tuple(1 + i for i in reversed(f)) for f in rejilla(anillos, lados)]
    return pieza([centro + v * radios for v in verts], caras, color, pesos, linea=linea)


def unir(piezas):
    with bpy.context.temp_override(active_object=piezas[0], selected_editable_objects=piezas):
        bpy.ops.object.join()
    return piezas[0]


def fundir(piezas, voxel, triangulos, color, pesos, suavizado=6, linea=1):
    """Funde varias piezas en una sola superficie blanda."""
    ob = unir(piezas)
    ob.vertex_groups.clear()
    remallar = ob.modifiers.new('voxel', 'REMESH')
    remallar.mode, remallar.voxel_size = 'VOXEL', voxel
    suave = ob.modifiers.new('suave', 'SMOOTH')
    suave.factor, suave.iterations = 0.5, suavizado
    aplicar(ob)
    reducir = ob.modifiers.new('reducir', 'DECIMATE')
    reducir.ratio = min(1, triangulos / contar(ob.data))
    aplicar(ob)
    vestir(ob, color, pesos, linea)
    return ob


def recortar(ob, centro, radios):
    """Quita las caras que quedan enteras dentro de un elipsoide: no se ven y gastan triángulos."""
    centro, malla = Vector(centro), bmesh.new()
    malla.from_mesh(ob.data)
    tapadas = [f for f in malla.faces if all(sum(((a - b) / r) ** 2 for a, b, r in zip(v.co, centro, radios)) < 0.85 for v in f.verts)]
    bmesh.ops.delete(malla, geom=tapadas, context='FACES')
    malla.to_mesh(ob.data)
    malla.free()


def aplicar(ob):
    evaluado = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    malla = bpy.data.meshes.new_from_object(evaluado)
    ob.modifiers.clear()
    ob.data = malla


def contar(malla):
    return sum(len(p.vertices) - 2 for p in malla.polygons)


def suave(x):
    x = min(1, max(0, x))
    return x * x * (3 - 2 * x)


def por_tramos(eje, cortes, ancho):
    """Pesos a lo largo de una cadena: cortes = [(hueso, None), (hueso, coordenada donde empieza), ...]."""
    def pesos(co):
        c, salida, resto = eje(co), {}, 1.0
        for hueso, inicio in reversed(cortes):
            parte = 1.0 if inicio is None else suave((c - inicio) / ancho + 0.5)
            salida[hueso] = resto * parte
            resto *= 1 - parte
        return salida
    return pesos


# --- Material --------------------------------------------------------------

def materiales():
    """Color plano por vértice, para pintar cada personaje de una vez. Los dos tonos y la tinta los pone el navegador."""
    for nombre, alfa in [('plano', 1), ('cristal', 0.35)]:
        mat = bpy.data.materials.new(nombre)
        mat.use_backface_culling = True
        nodos = mat.node_tree.nodes
        bsdf = next(n for n in nodos if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Roughness'].default_value = 1
        bsdf.inputs['Alpha'].default_value = alfa
        color = nodos.new('ShaderNodeVertexColor')
        color.layer_name = 'Color'
        mat.node_tree.links.new(color.outputs['Color'], bsdf.inputs['Base Color'])


# --- Esqueleto común -------------------------------------------------------

def crear_esqueleto(m, pivotes):
    """Mismos huesos para todos; solo cambian las medidas `m` de la ficha.

    `pelo1` a `pelo4` son una cadena en quien lleva pelo colgante. En los demás mueven accesorios: nacen sueltos en su `pivote`,
    porque dentro de una cadena un giro o una escala se contagiaría a los demás entre dos claves.
    """
    hz, pz, cz = m['cadera'], m['hombro'][2], m['cabeza']
    huesos = [  # nombre, padre, inicio, fin
        ('raiz', None, (0, 0, 0), (0, 0, 0.1)),
        ('cadera', 'raiz', (0, 0, hz), (0, 0, hz + (pz - hz) * 0.3)),
        ('torso', 'cadera', (0, 0, hz + (pz - hz) * 0.3), (0, 0, hz + (pz - hz) * 0.65)),
        ('pecho', 'torso', (0, 0, hz + (pz - hz) * 0.65), (0, 0, m['cuello'])),
        ('cuello', 'pecho', (0, 0, m['cuello']), (0, 0, m['cuello'] + 0.07)),
        ('cabeza', 'cuello', (0, 0, m['cuello'] + 0.07), (0, 0, cz + 0.18)),
        ('boca', 'cabeza', m['boca'], None),
        ('colgante', 'pecho', pivotes.get('colgante') or m['colgante'], None),
    ]
    padre = 'cabeza'
    for i in range(1, 5):
        if 'pelo' in m:
            huesos.append((f'pelo{i}', padre, m['pelo'][i - 1], m['pelo'][i]))
            padre = f'pelo{i}'
        else:
            huesos.append((f'pelo{i}', 'raiz', pivotes.get(f'pelo{i}', (0, 0, 0)), None))
    for l, s in LADOS.items():
        def lado(p):
            return (p[0] * s, p[1], p[2])
        muneca, codo = Vector(m['muneca']), Vector(m['codo'])
        d = (muneca - codo).normalized()
        nudillos = muneca + d * m['mano'] * 0.5
        huesos += [
            (f'brazo.{l}', 'pecho', lado(m['hombro']), lado(m['codo'])),
            (f'antebrazo.{l}', f'brazo.{l}', lado(m['codo']), lado(m['muneca'])),
            (f'mano.{l}', f'antebrazo.{l}', lado(muneca), lado(nudillos)),
            (f'dedos.{l}', f'mano.{l}', lado(nudillos), lado(muneca + d * m['mano'])),
            (f'pulgar.{l}', f'mano.{l}', lado(muneca + d * m['mano'] * 0.22 + Vector((0, -0.03, 0))),
             lado(muneca + d * m['mano'] * 0.5 + Vector((0, -0.075, 0)))),
            (f'muslo.{l}', 'cadera', lado(m['ingle']), lado(m['rodilla'])),
            (f'pierna.{l}', f'muslo.{l}', lado(m['rodilla']), lado(m['tobillo'])),
            (f'pie.{l}', f'pierna.{l}', lado(m['tobillo']), lado((m['tobillo'][0], m['tobillo'][1] - 0.11, 0.03))),
            (f'ojo.{l}', 'cabeza', lado(m['ojo']), None),
            (f'ceja.{l}', 'cabeza', lado(m['ceja']), None),
            (f'boca.{l}', 'boca', lado((m['ancho_boca'], m['boca'][1] + 0.01, m['boca'][2])), None),
        ]
    datos = bpy.data.armatures.new('esqueleto')
    rig = bpy.data.objects.new('esqueleto', datos)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for nombre, padre, a, b in huesos:
        h = datos.edit_bones.new(nombre)
        h.head = a
        h.tail = b or Vector(a) + Vector((0, 0, 0.04))
        h.parent = datos.edit_bones[padre] if padre else None
    bpy.ops.object.mode_set(mode='OBJECT')
    return rig


# --- Poses y animación -----------------------------------------------------

def giro(cabeceo=0, ladeo=0, vuelta=0):
    """Grados. Cabeceo + inclina al frente, ladeo + hacia su izquierda, vuelta + mira a su izquierda."""
    q = Quaternion((0, 0, 1), math.radians(vuelta))
    q = q @ Quaternion((0, 1, 0), math.radians(ladeo))
    return q @ Quaternion((1, 0, 0), math.radians(cabeceo))


def onda(t, fase=0, veces=1):
    return math.sin(2 * math.pi * (t * veces - fase))


def clave(t, *claves, mezclar=None):
    """Valor en t de una lista cíclica [(momento, valor), ...] con entrada y salida suaves."""
    t %= 1
    claves = [*claves, (claves[0][0] + 1, claves[0][1])]
    if t < claves[0][0]:
        t += 1
    for (t0, a), (t1, b) in zip(claves, claves[1:]):
        if t <= t1:
            f = suave((t - t0) / (t1 - t0))
            return (mezclar or mezcla)(a, b, f) if isinstance(a, tuple) else a + (b - a) * f


def mezcla(a, b, f):
    return tuple(x + (y - x) * f for x, y in zip(a, b))


def mezcla_mano(a, b, f):
    """Entre dos manos (posición, dedos, palma, cierre): la mano gira entera y a ritmo parejo, sin volcarse a medio camino."""
    giros = [_base(v[3:6], v[6:9]).to_quaternion() for v in (a, b)]
    base = giros[0].slerp(giros[1], min(1, max(0, f))).to_matrix()
    return *mezcla(a[:3], b[:3], f), *base.col[0], *base.col[1], *mezcla(a[9:], b[9:], f)


def parpadeo(t, *momentos, duracion=0.05):
    return 1 - 0.88 * max(max(0, 1 - abs(t - m) / duracion) for m in momentos) ** 0.5


def orientar(largo, lado, dedos, palma):
    """Giro que lleva la mano en reposo a apuntar con los dedos y la palma hacia donde se pide."""
    s = LADOS[lado]
    return _base((dedos[0] * s, *dedos[1:]), (palma[0] * s, *palma[1:])) @ _base(largo, (-s, 0, 0)).transposed()


def _base(largo, normal):
    largo = Vector(largo).normalized()
    normal = Vector(normal)
    normal = (normal - largo * normal.dot(largo)).normalized()
    return Matrix((largo, normal, largo.cross(normal))).transposed()


class Pose:
    """Pose de un instante. Los giros usan los ejes del personaje, no los de cada hueso,
    así la misma animación vale para cualquier cuerpo con el esqueleto común."""

    def __init__(self, rig):
        self.reposo = {h.name: h.matrix_local.copy() for h in rig.data.bones}
        self.padres = {h.name: h.parent.name if h.parent else None for h in rig.data.bones}
        self.origen = {n: m.translation.copy() for n, m in self.reposo.items()}
        o = self.origen
        self.brazo = (o['antebrazo.L'] - o['brazo.L']).length + (o['mano.L'] - o['antebrazo.L']).length
        self.fin_pelo = {i: rig.data.bones[f'pelo{i}'].tail_local.copy() for i in range(1, 5)}
        self._metas = {}
        self.giros, self.mover, self.escala, self.manos, self.pies, self.mundo = {}, {}, {}, {}, {}, {}
        self.sujeta, self.postura, self.tope_ceja = {}, {}, math.inf

    def mano(self, lado, pos=None, dedos=None, palma=None, cierre=12, pulgar=0, codo=(0.35, 1, -0.3)):
        """pos: muñeca respecto al hombro en largos de brazo, x hacia fuera. dedos, palma y codo: hacia dónde apuntan."""
        self.manos[lado] = (pos, dedos, palma, codo)
        s = LADOS[lado]
        largo = self.origen[f'dedos.{lado}'] - self.origen[f'mano.{lado}']
        eje_cierre = largo.cross(Vector((-s, 0, 0))).normalized()
        self.giros[f'dedos.{lado}'] = Quaternion(eje_cierre, math.radians(cierre))
        self.giros[f'pulgar.{lado}'] = Quaternion(largo.normalized(), math.radians(-s * pulgar))

    def pie(self, lado, dx=0, dy=0, dz=0, cabeceo=0, vuelta=0):
        self.pies[lado] = (Vector((dx * LADOS[lado], dy, dz)), giro(cabeceo, 0, vuelta * LADOS[lado]))

    def cara(self, cejas=(0, 0), angulo=(0, 0), sonrisa=0, torcida=0, abre=0, ojos=(1, 1), mirada=(0, 0)):
        """Pares (izquierda, derecha). Ángulo + es ceño fruncido; abre va de 0 (línea) a 1; mirada son grados hacia su izquierda y arriba."""
        estira = 1 + 7.5 * abre
        self.escala['boca'] = (1 - 0.35 * abre, 1, estira)
        self.giros['boca'] = giro(18 * abre)
        for i, (l, s) in enumerate(LADOS.items()):
            self.mover[f'ceja.{l}'] = Vector((0, 0, min(cejas[i], self.tope_ceja)))
            self.giros[f'ceja.{l}'] = Quaternion((0, 1, 0), math.radians(-s * angulo[i]))
            # Al adelantarse las comisuras asoma la lengua, escondida tras la línea.
            self.mover[f'boca.{l}'] = Vector((0, -0.02 * abre, (sonrisa + s * torcida) / estira))
            self.escala[f'ojo.{l}'] = (1 + 0.4 * max(0, ojos[i] - 1), 1, ojos[i])
            self.giros[f'ojo.{l}'] = giro(-mirada[1], 0, mirada[0])

    def resolver(self):
        """Matriz de deformación de cada hueso, en el espacio del personaje."""
        d = {}
        for n, padre in self.padres.items():
            p = d[padre] if padre else Matrix()
            o = self.origen[n]
            q = self.giros.get(n, Quaternion())
            if n in self.postura:
                q = q @ self.postura[n]
            tipo, _, lado = n.partition('.')
            if tipo in ('brazo', 'muslo') and lado in (self.manos if tipo == 'brazo' else self.pies):
                medio, extremo = ('antebrazo', 'mano') if tipo == 'brazo' else ('pierna', 'pie')
                codo, fin = self.origen[f'{medio}.{lado}'], self.origen[f'{extremo}.{lado}']
                if tipo == 'brazo':
                    pos, _, _, codo_a = self.manos[lado]
                    meta = o + Vector((pos[0] * LADOS[lado], pos[1], pos[2])) * self.brazo if pos else fin
                    polo = Vector((LADOS[lado] * codo_a[0], *codo_a[1:]))
                else:
                    meta = p.inverted() @ (fin + self.pies[lado][0])
                    polo = Vector((LADOS[lado] * 0.12, -1, 0))
                nuevo_codo, meta = _dos_huesos(o, codo, fin, meta, polo)
                q = (codo - o).rotation_difference(nuevo_codo - o)
                self._metas[f'{medio}.{lado}'] = (p, meta)
            elif tipo in ('antebrazo', 'pierna') and n in self._metas:
                abuelo, meta = self._metas[n]
                fin = self.origen[('mano.' if tipo == 'antebrazo' else 'pie.') + lado]
                q = (fin - o).rotation_difference(p.inverted() @ abuelo @ meta - o)
            elif tipo == 'pie' and lado in self.pies:
                q = p.to_quaternion().inverted() @ self.pies[lado][1]
            elif tipo == 'mano' and lado in self.manos and self.manos[lado][1]:
                _, dedos, palma, _ = self.manos[lado]
                meta = orientar(self.origen[f'dedos.{lado}'] - o, lado, dedos, palma)
                q = p.to_quaternion().inverted() @ d['pecho'].to_quaternion() @ meta.to_quaternion()
            elif n in self.mundo:
                q = p.to_quaternion().inverted() @ self.mundo[n]
            escala = Matrix.Diagonal((*self.escala.get(n, (1, 1, 1)), 1))
            d[n] = p @ Matrix.Translation(o + self.mover.get(n, Vector())) @ q.to_matrix().to_4x4() @ escala @ Matrix.Translation(-o)
        for hueso, (portador, agarre) in self.sujeta.items():
            d[hueso] = d[portador] @ agarre
        return d


def _dos_huesos(a, b, c, meta, polo):
    l1, l2 = (b - a).length, (c - b).length
    linea = meta - a
    dist = min(max(linea.length, abs(l1 - l2) + 0.01), (l1 + l2) * 0.999)
    u = linea.normalized()
    lateral = (polo - u * polo.dot(u)).normalized()
    x = (l1**2 - l2**2 + dist**2) / (2 * dist)
    return a + u * x + lateral * math.sqrt(max(0, l1**2 - x**2)), a + u * dist


def puntos_brazos(p, d):
    """Puntos a lo largo de las dos mangas."""
    puntos = []
    for l in LADOS:
        hombro, codo, muneca = (d[f'{h}.{l}'] @ p.origen[f'{h}.{l}'] for h in ('brazo', 'antebrazo', 'mano'))
        puntos += [a.lerp(b, i / 8) for a, b in ((hombro, codo), (codo, muneca)) for i in range(9)]
    return np.array(puntos)


def fuera_de_brazos(atras, brazos, origen, punta, grosor):
    """Cuánto debe retroceder la punta de un tramo de pelo para pasar por detrás de los brazos."""
    falta = 0
    for f in (0.4, 0.6, 0.8, 1):
        w = np.array(origen.lerp(punta, f)) - brazos
        y = w @ np.array(atras)
        hueco = grosor**2 - ((w * w).sum(1) - y * y)
        dentro = hueco > 0
        if dentro.any():
            falta = max(falta, float((np.sqrt(hueco[dentro]) - y[dentro]).max()) / max(f, 0.6))
    return atras * falta


def apoyar_pelo(p, d, ficha, ancho):
    """Aparta de la espalda y de las mangas cada tramo de pelo colgante que las atravesaría."""
    huso, aplasta, margen = ficha['huso'], ficha['fondo'], ancho * 1.35
    zs, radios = [z for z, _ in huso], [r for _, r in huso]
    cortes = [('cadera', None), ('torso', p.origen['torso'].z), ('pecho', p.origen['pecho'].z)]
    inicio, brazos = d['cabeza'] @ p.origen['pelo1'], puntos_brazos(p, d)
    espalda = d['torso'].to_quaternion() @ Vector((0, 1, 0))
    for i in range(1, 5):
        n = f'pelo{i}'
        tramo = p.fin_pelo[i] - p.origen[n]
        punta = inicio + p.mundo[n] @ tramo
        pesos = por_tramos(lambda v: v.z, cortes, 0.16)(p.fin_pelo[i])
        cerca = sum((d[h].inverted() @ punta * w for h, w in pesos.items()), Vector())
        r = float(np.interp(cerca.z, zs, radios, right=0)) + margen
        fondo = (r - margen) * aplasta + margen
        falta = fondo * math.sqrt(max(0, 1 - (cerca.x / r) ** 2)) - cerca.y
        empuje = (falta + math.hypot(falta, 0.012)) / 2
        atras = espalda * empuje
        libre = punta + atras
        # Al girar el tramo su punta se acorta: tres pasadas bastan para salir del todo.
        for _ in range(3):
            libre += fuera_de_brazos(espalda, brazos, inicio, libre, margen + ficha['manga'] + 0.006)
            libre = inicio + (libre - inicio).normalized() * tramo.length
        p.mundo[n] = (punta - inicio).rotation_difference(libre - inicio) @ p.mundo[n]
        inicio += p.mundo[n] @ tramo


def animar(rig, nombre, cuadros, posar, ficha, fijos):
    """`posar(pose, t)` con t en [0, 1). `fijos` son los accesorios que lleva puestos otro hueso. El pelo y el colgante siguen al cuerpo con retraso.
    Devuelve qué hueso lleva cada accesorio."""
    postura = {h: giro(*v) for h, v in ficha.completar('postura', {h.name: (0, 0, 0) for h in rig.data.bones}).items()}
    # Solo algunos peinados cuelgan; en los demás esos huesos quedan libres para los accesorios.
    ancho = ficha['peinado'].get('trenza', {}).get('ancho')

    def base(t):
        p = Pose(rig)
        p.sujeta, p.postura = dict(fijos), postura
        p.tope_ceja = ficha['cara'].get('ceja_tope', math.inf)
        posar(p, t % 1)
        return p

    accion = bpy.data.actions.new(nombre)
    rig.animation_data_create().action = accion
    anterior = {}
    for f in range(cuadros + 1):
        t = f / cuadros
        p = base(t)
        for i in range(1, 5) if ancho else ():
            cabeza = base(t - i * 0.11 * FPS / cuadros).resolver()['cabeza'].to_quaternion()
            p.mundo[f'pelo{i}'] = p.giros.get(f'pelo{i}', Quaternion()) @ Quaternion().slerp(cabeza, 0.75 - i * 0.1)
        pecho = base(t - 0.12 * FPS / cuadros).resolver()['pecho'].to_quaternion()
        # Al frente cuelga libre; hacia atrás descansa sobre la barriga.
        colgado = 0.4 if (pecho @ Vector((0, -1, 0))).z < 0 else 1
        p.mundo['colgante'] = p.giros.get('colgante', Quaternion()) @ Quaternion().slerp(pecho, colgado)
        if ancho:
            apoyar_pelo(p, p.resolver(), ficha, ancho)
        d = p.resolver()
        for hueso in rig.pose.bones:
            n, r = hueso.name, p.reposo[hueso.name]
            padre = d[p.padres[n]] if p.padres[n] else Matrix()
            lugar, q, escala = (r.inverted() @ padre.inverted() @ d[n] @ r).decompose()
            if n in anterior:
                q.make_compatible(anterior[n])
            anterior[n] = q
            hueso.rotation_mode = 'QUATERNION'
            hueso.location, hueso.rotation_quaternion, hueso.scale = lugar, q, escala
            for canal in ('location', 'rotation_quaternion', 'scale'):
                hueso.keyframe_insert(canal, frame=f)
    rig.animation_data.action = None
    for hueso in rig.pose.bones:
        hueso.matrix_basis.identity()
    return {'colgante': 'pecho', **{hueso: portador for hueso, (portador, _) in p.sujeta.items()}}


# --- Exportación -----------------------------------------------------------

def exportar(rig, malla, ruta):
    malla.parent = rig
    malla.modifiers.new('esqueleto', 'ARMATURE').object = rig
    bpy.context.scene.render.fps = FPS
    ruta.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(ruta), export_format='GLB', export_animation_mode='ACTIONS', export_anim_single_armature=True,
        export_vertex_color='MATERIAL', export_attributes=True, export_extras=True,
    )
    print(f'{ruta.name}: {contar(malla.data)} triángulos, {ruta.stat().st_size / 1024:.0f} KB')
