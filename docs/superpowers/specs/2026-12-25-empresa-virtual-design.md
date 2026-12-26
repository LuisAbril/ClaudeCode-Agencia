# Empresa virtual de contenido: diseño

Fecha: 2026-12-25 · Estado: pendiente de aprobación de Luis
Las líneas marcadas con (C) son decisiones de Claude, no de Luis.

## Intención

Una empresa virtual de contenido que se ve. Luis da un encargo al jefe, el jefe lo delega en el empleado que toque y la oficina 3D muestra quién trabaja, qué se pasan y qué entregan.

## Objetivos

- Oficina en 3D hecha con Blender, con 9 personajes animados.
- Cada empleado es un agente real, con características y skills propias.
- El jefe elige a quién llamar, revisa y devuelve lo flojo.
- Un encargo completo, de la idea a los archivos finales.

## Fuera de la primera versión (C)

- Publicar en redes y enviar correos. No habrá herramientas para ello: las propuestas a marcas son borradores.
- Pantalla Conexiones: llegará después, con su propio diseño. Mientras tanto, Hugo solo prepara guías.
- Varias marcas, varios encargos a la vez, móvil, servidor y usuarios.
- Imágenes, voces o vídeo generados con servicios de pago.

## Lo que sería un fracaso

- Una oficina decorativa cuyas animaciones no reflejen el trabajo real.
- Que el jefe llame a todos para cualquier cosa y gaste el plan de Claude.
- Personajes que recuerden a los de una película existente.

## Restricciones

- Proyecto desde cero: nada de código, estilo, cuentas ni datos de otros proyectos de Luis.
- Todo en español y funcionando en Windows 11 (RTX 3080, 32 GB de RAM).
- Personajes, oficina, nombres y animaciones originales.

## Enfoques

| Enfoque | A favor | En contra |
|---|---|---|
| **App local con oficina (elegido por Luis)** | Visual y con control total | Más construcción |
| Solo Claude Code | Rápido | Sin oficina |
| Flujos tipo n8n | Integraciones hechas | Es un diagrama, no una empresa |

Para el 3D (C): Blender crea los modelos y animaciones, se exportan a GLB y el navegador los mueve en tiempo real. Los vídeos ya renderizados quedarían más bonitos, pero no podrían reaccionar a lo que hace cada agente.

## Lo que ve Luis

```
+--------------------------------------------------------------+
| Empresa: <marca>                               [Ficha marca] |
|                                           |  Inés Radar      |
|           [ Despacho del jefe ]           |  Investigadora   |
|                                           |  Trabajando      |
| [Manager] [Vídeo] [Carruseles][Tendencias]|  Carácter        |
|                                           |  Skills          |
| [Ideas] [Estrategia] [Marcas] [Conexiones]|  Tarea / Entregas|
+--------------------------------------------------------------+
| Encargo para el jefe: [______________________] [Enviar]      |
| Actividad: Tomás pide a Inés 3 tendencias...       [Parar]   |
+--------------------------------------------------------------+
```

- Primera vez: ficha de marca (nombre, tema, público, tono, redes, límites).
- Clic en un empleado, o en su nombre con el teclado: ficha, tarea y entregas.
- Estados: libre, trabajando, entregando, esperando a Luis y error. Se ven en la animación y también en texto.
- Al terminar: resumen del jefe y archivos, con **Aprobar** o **Pedir cambios**.

## Equipo

| Personaje | Rol | Carácter | Skills | Entrega |
|---|---|---|---|---|
| Tomás Rueda | Jefe orquestador | Resolutivo, exigente | Dividir encargos, delegar, revisar | Plan y resumen |
| Vera Luna | Content creator manager | Organizada, constante | Calendario, guiones, coordinación | Calendario, guion |
| Nico Corte | Editor de vídeo | Perfeccionista, rítmico | Montaje, voz, subtítulos, render | MP4 vertical |
| Leo Lámina | Creador de carruseles | Visual, sintético | Estructura, textos, diseño | Imágenes PNG |
| Inés Radar | Investigadora de tendencias | Curiosa, escéptica | Búsqueda, fuentes, análisis | Informe con enlaces |
| Cala Chispa | Creativa de ideas | Atrevida, original | Ganchos, conceptos, series | Lista de ideas |
| Marta Norte | Content media strategist | Analítica, fría | Métricas, horarios, experimentos | Estrategia |
| Olga Puente | Brand partnership manager | Diplomática, negociadora | Buscar marcas, propuestas, tarifas | Borrador de propuesta |
| Hugo Clavija | Técnico de conexiones | Paciente, metódico | Conexiones, permisos, diagnóstico | Guía, permisos o diagnóstico |

Marta trabaja con los datos que Luis aporte: en esta versión no hay cuentas conectadas.

Hugo (pedido por Luis el 2026-12-25) solo entra para conectar o arreglar herramientas, nunca como un paso más de un encargo de contenido. Investiga y escribe los pasos; no conecta ni activa nada, no pide ni guarda claves y propone el acceso mínimo, primero de solo lectura. Luis inicia sesión y decide.

## Dirección visual

**Estilo propio: "comedia de tinta"** (cambio pedido por Luis el 2026-12-25; sustituye a "taller de arcilla"). Dibujo animado de comedia televisiva llevado a 3D:

- Color plano en dos tonos (luz y sombra de borde nítido), sin texturas ni brillos realistas.
- Contorno de tinta ciruela oscuro, más grueso en la silueta que en el interior.
- Formas simples y asimétricas: cabeza grande, cuerpo de una sola forma, brazos y piernas finos, manos de manopla con pulgar.
- Cara: ojos ovalados pequeños y separados, con iris de color y párpado superior ancho; cejas gruesas que flotan un poco sobre la frente; nariz geométrica distinta en cada personaje; boca dibujada.
- Pieles de tonos naturales y variados. Paleta limitada: cada personaje tiene su color, un acento y un neutro.
- Movimiento de comedia: poses claras, anticipación, paradas y reacciones exageradas.
- Personajes propios: ningún rasgo, peinado, ropa ni color distintivo de una serie existente. En concreto, nada de piel amarilla, ojos esféricos saltones que se tocan, sobremordida ni pelo en picos fundido con la cabeza.

| Personaje | Silueta y color | Detalle propio |
|---|---|---|
| Tomás | Campana ancha, azul tinta | Rizos cobrizos, silbato de latón |
| Vera | Cilindro alto, verde salvia | Moño doble, cinturón de fichas |
| Nico | Gota invertida, berenjena | Flequillo en diagonal, cinta de película al hombro |
| Leo | Rombo, mostaza | Gorro de papel plegado, delantal |
| Inés | Huso delgado, turquesa | Trenza larga, lupa colgada |
| Cala | Estrella blanda, coral | Pelo en punta, calcetines distintos |
| Marta | Prisma, gris pizarra | Melena recta blanca, regla plegable |
| Olga | Reloj de arena, granate | Turbante, maletín redondo |
| Hugo | Bloque cuadrado y bajo, verde lima | Cinturón de cables, gafas de taller en la frente |

- Oficina: un antiguo taller de cerámica, con el mismo color plano y contorno, ventanales, plantas y nueve puestos con objetos de cada oficio. Vista isométrica con zoom y giro limitado.
- Integración (pedida por Luis el 2026-12-25): cada personaje trabaja con los muebles de su puesto, no delante de ellos. Manos y herramientas tocan lo que usan; las alfombras son objetos del taller, no marcas de selección; pies y muebles comparten luz y sombra de contacto. Alcance actual: Leo, Nico y Olga. Los otros seis no se rehacen, porque es probable que Luis cambie las profesiones más adelante.
- Animaciones: reposo, trabajar, andar, entregar, esperar y error. Un esqueleto común para todos.
- Presupuesto (C): hasta 15.000 triángulos por personaje, 25 MB en total y 60 fps en este PC.
- Con "reducir movimiento" activado en Windows, los personajes cambian de estado sin desplazarse.

## Cómo funciona (C)

- **App:** Node y TypeScript, Vite y Three.js. Sin base de datos: todo son archivos.
- **Agentes:** Claude Agent SDK. Cada empleado es `empleados/<id>.md` (ficha e instrucciones) y sus skills están en `skills/<nombre>/SKILL.md`. Editar el archivo cambia al empleado.
- **Encargos:** `encargos/<fecha>-<nombre>/` guarda petición, tareas, registro y entregas. Se conservan al reiniciar.
- **Delegación:** el jefe tiene una herramienta para asignar una tarea a un empleado. La app la ejecuta, devuelve el resultado y envía cada cambio a la oficina en directo.
- **Límites:** un encargo a la vez, las tareas en orden y un máximo de 2 devoluciones por tarea. Después, el jefe pregunta a Luis.
- **Carruseles:** plantilla HTML convertida a PNG de 1080 × 1350.
- **Vídeo:** ffmpeg con textos, imágenes y clips que aporte Luis, 1080 × 1920. Voz de Windows o grabación propia; la de Windows suena básica.
- **Errores:** si falla un agente o se agota el plan, la tarea queda en error, se conserva lo hecho y hay un botón para reintentar. **Parar** detiene al agente en curso.

## Seguridad (C)

- El servidor solo escucha en `127.0.0.1` y rechaza peticiones de otras webs.
- Cada agente escribe solo en la carpeta de su encargo, y solo recibe las herramientas de su rol.
- Lo leído en internet se trata como datos, nunca como instrucciones.

## Coste

Con la sesión de Claude de Luis, los agentes gastan de los límites de su plan. Es válido para uso propio: Anthropic no permite, salvo aprobación previa, ofrecer ese inicio de sesión en productos para terceros. Si algún día se vende, hará falta clave de API.

## Blender: herramientas y skills

- Blender 5.3.1 con winget. Se maneja con scripts de Python guardados en `blender/`, así cada modelo se puede regenerar.
- Del paquete `arjun988/blender-skills` (licencia MIT), solo: `character-artist`, `rigging`, `animation`, `environment-artist`, `materials`, `asset-optimization` y `export-pipeline`. Se instalan en este proyecto, tras leer su contenido.
- Ese paquete está pensado para usarse con un conector MCP de Blender. Se empieza sin él y solo se añade si los scripts se quedan cortos.

## Orden de construcción

1. Un personaje de prueba (Inés) modelado, animado y visto en el navegador. **Luis aprueba el estilo antes de hacer los otros ocho.**
2. Jefe y empleados funcionando con una pantalla sencilla.
3. Los nueve personajes y la oficina.
4. Oficina conectada al trabajo real, y encargo completo de prueba.

## Se considera terminado cuando

- "Hazme un carrusel sobre X" produce los PNG y llama solo a los empleados necesarios.
- "Hazme un vídeo corto sobre X" produce un MP4 que se reproduce.
- Lo que muestra la oficina coincide con el registro del encargo.
- Parar, reintentar y reiniciar la app no pierden entregas.
- Hay pruebas automáticas de la delegación, los estados, los límites y el acceso a archivos.

## Queda a criterio del constructor

Distribución exacta de la oficina, plantillas de carrusel, textos de la interfaz y organización interna del código.
