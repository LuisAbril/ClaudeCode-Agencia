"""Las fichas de personajes.json, con errores claros: un campo que falta, que sobra o mal escrito detiene la generación."""


class Ficha(dict):
    """Un diccionario que recuerda qué campos se han leído: el que nadie lee está mal escrito o sobra."""

    def __init__(self, datos, nombre=None, ruta=''):
        self.nombre, self.ruta, self.leidos = nombre or datos['nombre'], ruta, {'nombre'}
        super().__init__({k: self._envolver(v, f'{ruta}{k}') for k, v in datos.items()})
        self.originales = set(datos)

    def _envolver(self, v, ruta):
        if isinstance(v, dict):
            return Ficha(v, self.nombre, f'{ruta}.')
        return [self._envolver(x, f'{ruta}.{i}') for i, x in enumerate(v)] if isinstance(v, list) else v

    def __getitem__(self, k):
        self.leidos.add(k)
        return super().__getitem__(k)

    def __missing__(self, k):
        self.fallo(f'falta {self.ruta}{k} en personajes.json')

    def __contains__(self, k):
        self.leidos.add(k)
        return super().__contains__(k)

    def get(self, k, defecto=None):
        self.leidos.add(k)
        return super().get(k, defecto)

    def items(self):
        self.leidos.update(self)
        return super().items()

    def fallo(self, texto):
        raise ValueError(f'{self.nombre}: {texto}')

    def completar(self, k, defecto):
        """El campo `k` sobre sus valores por defecto. Solo admite los campos que el defecto conoce."""
        dada = self.get(k, {})
        for campo in dada:
            if campo not in defecto:
                self.fallo(f'{self.ruta}{k}.{campo} no existe en personajes.json. Disponibles: {", ".join(defecto)}')
        return {**defecto, **dict(dada and dada.items())}

    def elegir(self, opciones, que, cual):
        if cual not in opciones:
            self.fallo(f'{que} "{cual}" desconocido en personajes.json. Disponibles: {", ".join(opciones)}')
        return opciones[cual]

    def revisar(self):
        """Se llama al terminar, cuando ya se ha leído todo lo que sirve."""
        for k, v in super().items():
            if k in self.originales and k not in self.leidos:
                self.fallo(f'{self.ruta}{k} no se usa: ¿está mal escrito en personajes.json?')
            for x in v if isinstance(v, list) else [v]:
                if isinstance(x, Ficha):
                    x.revisar()
