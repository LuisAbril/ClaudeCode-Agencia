"""Uso: blender --background --python blender/personaje.py -- <id> [<id> ...]. El id `oficina` genera el taller."""
import json
import sys
from pathlib import Path

import bpy

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import comun as c  # noqa: E402
import figura  # noqa: E402
import oficina  # noqa: E402
from accesorios import ACCESORIOS  # noqa: E402
from animaciones import ANDAR, APOYO, crear_clips  # noqa: E402
from fichas import Ficha  # noqa: E402
from peinados import PEINADOS, casco  # noqa: E402


def construir(id: str, ficha: dict) -> None:
    ficha = Ficha(ficha)
    accesorio, preparar, pivotes = ficha.elegir(ACCESORIOS, 'accesorio', ficha['accesorio'].get('tipo'))
    peinar = ficha.elegir(PEINADOS, 'peinado', ficha['peinado'].get('tipo'))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    c.materiales()
    figura.situar(ficha)
    rig = c.crear_esqueleto(ficha['medidas'], pivotes(ficha))
    malla = c.unir(figura.cuerpo(ficha) + figura.extremidades(ficha) + figura.cabeza(ficha) + casco(ficha) + peinar(ficha) + accesorio(ficha))
    malla.name = id
    # `fijos`: huesos que lleva puestos otro hueso. `manejar` y `dar`: lo que hacen las manos con el accesorio al trabajar y al entregar.
    fijos, manejar, dar = preparar(rig, ficha)
    portadores = {}
    for nombre, (posar, cuadros) in crear_clips(ficha, manejar, dar).items():
        portadores[nombre] = c.animar(rig, nombre, cuadros, posar, ficha, fijos)
    ficha.revisar()
    # movimiento.ts necesita saber quién lleva cada pieza en cada clip; lo habitual no se escribe.
    if portadores != {n: {'colgante': 'mano.R' if n == 'trabajar' else 'pecho'} for n in portadores}:
        rig['portadores'] = portadores
    # La oficina debe mover al personaje a esta velocidad para que los pies no resbalen.
    paso = ficha.completar('andar', ANDAR)
    rig['velocidad_andar'] = 2 * paso['paso'] / (APOYO * paso['cuadros'] / c.FPS)
    c.exportar(rig, malla, AQUI.parent / 'public' / 'modelos' / f'{id}.glb')


if __name__ == '__main__':
    pedidos = sys.argv[sys.argv.index('--') + 1:]
    fichas = json.loads((AQUI / 'personajes.json').read_text(encoding='utf-8'))
    if not pedidos or not set(pedidos) <= {*fichas, 'oficina'}:
        sys.exit(f'Uso: npm run modelo -- <id> [<id> ...]. Disponibles: {", ".join([*fichas, "oficina"])}')
    for id in pedidos:
        oficina.construir() if id == 'oficina' else construir(id, fichas[id])
