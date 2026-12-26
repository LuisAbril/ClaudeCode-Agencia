# Empresa virtual: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** App local donde Luis encarga contenido a un jefe que delega en 8 agentes, todo visible en una oficina 3D.

**Architecture:** Un servidor Node guarda los encargos en archivos, ejecuta los agentes y emite eventos por SSE. El navegador pinta esos eventos en Three.js. Blender genera los GLB con scripts de Python sin interfaz.

**Tech Stack:** Node 26, TypeScript, Vite, Vitest, Three.js, `@anthropic-ai/claude-agent-sdk`, zod, `playwright-core` (con el Edge instalado), ffmpeg, Blender 5.3.1.

**Spec:** `docs/superpowers/specs/2026-12-25-empresa-virtual-design.md`

## Global Constraints

- Proyecto en `EmpresaVirtual/`, con repositorio git propio. No leer ni importar nada de proyectos vecinos.
- Interfaz, fichas y mensajes en español.
- Personajes, oficina, nombres y animaciones originales, según "Dirección visual" del diseño. Ninguna referencia externa de personajes en scripts ni prompts.
- Servidor solo en `127.0.0.1`. Rechazar peticiones con `Origin` ajeno.
- Sin herramientas de publicación ni de envío.
- Un encargo a la vez, tareas en orden, máximo 2 devoluciones por tarea.
- Carrusel 1080 × 1350 PNG. Vídeo 1080 × 1920 MP4.
- Hasta 15.000 triángulos por personaje y 25 MB de GLB en total; 60 fps.
- Agentes con `settingSources: []`, `strictMcpConfig: true` y `persistSession: false`.

## Review Focus

- Dos encargos enviados casi a la vez: el segundo se rechaza con un mensaje claro (tarea 5).
- La app se cierra a mitad de un encargo: al abrir, la tarea aparece en error y se puede reintentar (tarea 3).
- Título con tildes, símbolos o nombre reservado de Windows (`CON`): la carpeta se crea igual (tarea 3).
- Un empleado dice que ha terminado sin guardar ningún archivo: cuenta como error, no como entrega (tarea 5).
- Texto demasiado largo en una lámina, o clip sin audio en el vídeo: error legible o montaje correcto, nunca un archivo roto (tareas 6 y 7).

## Archivos

| Ruta | Responsabilidad |
|---|---|
| `src/compartido/tipos.ts` | Tipos comunes |
| `src/servidor/fichas.ts` | Leer empleados y skills |
| `src/servidor/almacen.ts` | Marca, encargos y rutas seguras |
| `src/servidor/orquestador.ts` | Delegar, limitar, parar y reintentar |
| `src/servidor/agente.ts` | Única conexión con el SDK |
| `src/servidor/carrusel.ts`, `video.ts` | Render |
| `src/servidor/http.ts` | API, SSE y estáticos |
| `src/web/panel.ts`, `oficina.ts`, `estados.ts` | Interfaz, 3D y paso de evento a animación |
| `empleados/*.md`, `skills/*/SKILL.md` | Contenido editable |
| `blender/*.py`, `public/modelos/*.glb` | Fuentes 3D y resultado |

---

### Task 1: Inés de prueba (requiere el visto bueno de Luis)

**Files:** Create `package.json`, `tsconfig.json`, `.gitignore`, `blender/comun.py`, `blender/personaje.py`, `blender/personajes.json`, `src/web/visor.html`, `src/web/visor.ts`. Test: `tests/modelos.test.ts`

**Interfaces:** Produces `public/modelos/<id>.glb`, con clips `reposo`, `trabajar`, `andar`, `entregar`, `esperar` y `error`; comando `npm run modelo -- <id>`.

- [ ] **Step 1:** `git init` en `EmpresaVirtual/` e instalar dependencias. Instalar Blender: `winget install --id BlenderFoundation.Blender --version 5.3.1`. Comprobar: `blender --version` (o su ruta completa) muestra 5.3.1.
- [ ] **Step 2:** Leer el `SKILL.md` y las referencias de las siete skills del diseño. Si no contienen descargas ni órdenes ajenas a Blender, instalarlas solo en este proyecto.
- [ ] **Step 3:** Escribir la prueba, que lee el GLB con `GLTFLoader` o su JSON interno:

```ts
expect(clips('tendencias').sort()).toEqual(['andar','entregar','error','esperar','reposo','trabajar'])
expect(triangulos('tendencias')).toBeLessThanOrEqual(15000)
```

- [ ] **Step 4:** Ejecutar `npx vitest run tests/modelos.test.ts`. Esperado: falla porque no existe el GLB.
- [ ] **Step 5:** Crear en `personaje.py` la función `construir(id: str, ficha: dict) -> None`: cuerpo, esqueleto común, material plano para el estilo "comedia de tinta", seis animaciones y exportación. Los datos de Inés salen del diseño: huso delgado, turquesa, trenza larga, lupa colgada, manos de manopla y la cara descrita en "comedia de tinta".
- [ ] **Step 6:** Repetir la prueba. Esperado: pasa.
- [ ] **Step 7:** Renderizar frente, perfil y espalda, mirar las imágenes y corregir cortes, pies que resbalan o piezas que se atraviesan.
- [ ] **Step 8:** Abrir el visor con botones para las seis animaciones. Commit `feat: personaje de prueba`.
- [ ] **Step 9: PARAR.** Enseñar el visor a Luis. No modelar otros personajes hasta que apruebe el estilo.

### Task 2: Fichas de empleados y skills

**Files:** Create `src/compartido/tipos.ts`, `src/servidor/fichas.ts`, 9 archivos en `empleados/`, una carpeta en `skills/` por cada skill de la tabla "Equipo". Test: `tests/fichas.test.ts`

**Interfaces:** Produces:

```ts
type IdEmpleado = 'jefe'|'manager'|'video'|'carruseles'|'tendencias'|'ideas'|'estrategia'|'marcas'|'tecnico'
type EstadoEmpleado = 'libre'|'trabajando'|'entregando'|'esperando'|'error'
type Herramienta = 'web'|'carrusel'|'video'
interface Ficha { id: IdEmpleado; nombre: string; rol: string; caracter: string[]; skills: string[]; herramientas: Herramienta[]; instrucciones: string }
function cargarFichas(raiz: string): Promise<Ficha[]>
function promptDe(f: Ficha, marca: Marca, raiz: string): Promise<string> // instrucciones + skills + marca
interface Marca { nombre: string; tema: string; publico: string; tono: string; redes: string[]; limites: string }
```

- [ ] **Step 1:** Pruebas: se cargan 9 fichas; nombres, carácter y skills coinciden con la tabla del diseño; una skill inexistente da un error que nombra el archivo; `web` solo la tienen `tendencias`, `marcas` y `tecnico`, `carrusel` solo `carruseles` y `video` solo `video`.
- [ ] **Step 2:** Ver que fallan, implementar y ver que pasan con `npx vitest run tests/fichas.test.ts`.
- [ ] **Step 3:** Redactar cada skill con: cuándo se usa, pasos, formato de entrega y lista de comprobación. Inés cita enlaces; Marta no inventa métricas; Olga solo redacta borradores; el jefe llama al mínimo de empleados. Commit.

### Task 3: Almacén de marca y encargos

**Files:** Create `src/servidor/almacen.ts`. Test: `tests/almacen.test.ts`

**Interfaces:** Produces:

```ts
interface Tarea { id: string; empleado: IdEmpleado; peticion: string; estado: 'pendiente'|'en_curso'|'hecha'|'error'; devoluciones: number; archivos: string[]; error?: string }
interface Encargo { id: string; peticion: string; estado: 'en_curso'|'esperando_luis'|'aprobado'|'parado'|'error'; tareas: Tarea[]; resumen?: string; pregunta?: string }
class Almacen { constructor(raiz: string)
  leerMarca(): Promise<Marca|null>; guardarMarca(m: Marca): Promise<void>
  crear(peticion: string): Promise<Encargo>; guardar(e: Encargo): Promise<void>
  leer(id: string): Promise<Encargo>; listar(): Promise<Encargo[]>
  registrar(id: string, ev: Evento): Promise<void>
  ruta(id: string, relativa: string): string // lanza si sale de entregas/
  recuperar(): Promise<void> }
type Evento = { fecha: string; encargo: string; tipo: 'estado'|'delegacion'|'entrega'|'devolucion'|'mensaje'|'fin'; empleado?: IdEmpleado; de?: IdEmpleado; estado?: EstadoEmpleado; texto?: string; archivos?: string[] }
```

- [ ] **Step 1:** Pruebas: guardar y releer; `ruta` rechaza `../x`, `C:\\x` y un enlace que apunte fuera; las peticiones `"¿Qué? / año: 1"` y `"CON"` crean carpetas válidas; dos peticiones iguales crean carpetas distintas; `recuperar()` pasa las tareas `en_curso` a `error` con el texto "Se cerró la app" y conserva sus archivos.
- [ ] **Step 2:** Ver que fallan. Implementar escribiendo primero en un temporal y renombrando después. Ver que pasan. Commit.

### Task 4: Conexión con los agentes

**Files:** Create `src/servidor/agente.ts`. Test: `tests/agente.test.ts`

**Interfaces:** Produces:

```ts
interface Peticion { ficha: Ficha; prompt: string; sistema: string; herramientas: SdkMcpToolDefinition<any>[]; senal: AbortSignal }
type Ejecutor = (p: Peticion) => Promise<{ texto: string }>
const ejecutarAgente: Ejecutor
function opcionesDe(p: Peticion): Options
```

- [ ] **Step 1:** Pruebas de `opcionesDe`: `tools` es `['WebSearch','WebFetch']` con `web` y `[]` sin ella; están los tres ajustes de Global Constraints; `maxTurns` es 30; `allowedTools` contiene solo esas herramientas y las propias.
- [ ] **Step 2:** Implementar con `query()` y `createSdkMcpServer()`. Un resultado con error lanza una excepción con texto en español; el límite del plan da "Se ha agotado el uso de tu plan de Claude". `senal` cancela el `abortController`.
- [ ] **Step 3:** Prueba manual única con el agente real: "Responde solo: listo". Esperado: `listo`, con la sesión de Claude y sin clave de API. Commit.

### Task 5: Orquestador

**Files:** Create `src/servidor/orquestador.ts`. Test: `tests/orquestador.test.ts`, con un `Ejecutor` falso.

**Interfaces:** Consumes `Almacen`, `Ejecutor`, `Ficha`. Produces:

```ts
class Orquestador { constructor(a: Almacen, fichas: Ficha[], ejecutar: Ejecutor, emitir: (e: Evento) => void)
  encargar(peticion: string): Promise<string>; responder(id: string, texto: string): Promise<void>
  aprobar(id: string): Promise<void>; parar(): Promise<void>; reintentar(id: string): Promise<void> }
```

Herramientas del jefe: `delegar({empleado, peticion})`, `devolver({tarea, motivo})`, `preguntar({texto})` y `terminar({resumen})`. De todos los empleados: `guardar_archivo({ruta, contenido})` y `leer_archivo({ruta})`, siempre a través de `Almacen.ruta`. La tarea 6 añade `crear_carrusel` y la 7, `crear_video`.

- [ ] **Step 1:** Pruebas:
  - `delegar` ejecuta solo a ese empleado y devuelve al jefe sus archivos; dos llamadas simultáneas se ejecutan en orden.
  - Orden de eventos: `delegacion`, `trabajando`, `entregando`, `entrega`, `libre`.
  - La tercera devolución no se ejecuta: el encargo pasa a `esperando_luis` con una pregunta.
  - Un segundo `encargar` en curso falla con "Ya hay un encargo en marcha".
  - Un empleado que acaba sin archivos deja la tarea en `error`.
  - `parar` cancela la señal, deja el encargo en `parado` y conserva los archivos.
  - `reintentar` y `responder` (también usado por "Pedir cambios") incluyen en el nuevo prompt las tareas hechas y no las repiten.
  - Sin ficha de marca, `encargar` falla con "Rellena primero la ficha de marca".
- [ ] **Step 2:** Ver que fallan, implementar, ver que pasan. Commit.

### Task 6: Carruseles

**Files:** Create `src/servidor/carrusel.ts`, `plantillas/carrusel.html`. Test: `tests/carrusel.test.ts`

**Interfaces:** Produces `crearCarrusel(laminas: { titulo: string; texto: string }[], estilo: { fondo: string; tinta: string; acento: string }, destino: string): Promise<string[]>` y la herramienta `crear_carrusel`.

- [ ] **Step 1:** Pruebas: 3 láminas dan 3 PNG de 1080 × 1350; `<script>` aparece como texto; un color no hexadecimal se rechaza; un texto que se desborda da "La lámina 2 tiene demasiado texto" y no deja archivos.
- [ ] **Step 2:** Implementar con `playwright-core`, `channel: 'msedge'` y red bloqueada. Ver que pasan, mirar las imágenes y hacer commit.

### Task 7: Vídeo

**Files:** Create `src/servidor/video.ts`, `src/servidor/voz.ps1`. Test: `tests/video.test.ts`

**Interfaces:** Produces `crearVideo(escenas: { texto: string; segundos: number; medio?: string }[], opciones: { voz: 'windows'|'ninguna'|string }, destino: string): Promise<string>` y la herramienta `crear_video`. `medio` y una voz propia son rutas dentro de `material/`, carpeta común del proyecto que Luis llena desde la app. Todos los empleados reciben la lista de sus archivos en el prompt.

- [ ] **Step 1:** Pruebas con `ffprobe`: dos escenas dan un MP4 H.264 de 1080 × 1920 con la duración pedida (±0,2 s) y audio AAC; un clip sin audio funciona; textos con comillas, `:` y `%` se ven bien; un archivo inexistente da un error que lo nombra; al cancelar no queda un MP4 a medias.
- [ ] **Step 2:** Implementar: textos como PNG transparentes (mismo Edge que la tarea 6), ffmpeg con lista de argumentos y sin consola. Si la voz dura más que la escena, la escena se alarga. Ver que pasan, revisar un fotograma por escena y hacer commit.

### Task 8: Servidor y pantalla sencilla

**Files:** Create `src/servidor/http.ts`, `index.html`, `src/web/panel.ts`, `src/web/estilo.css`. Test: `tests/http.test.ts`

**Interfaces:** Produces: `GET/PUT /api/marca`; `GET /api/empleados`; `GET/POST /api/encargos`; `POST /api/encargos/:id/{responder,aprobar,reintentar}`; `POST /api/parar`; `POST /api/material`; `GET /api/encargos/:id/archivos/*`; `GET /api/eventos` (SSE). Comando `npm start`.

- [ ] **Step 1:** Pruebas: escucha en `127.0.0.1`; un `Origin` o `Host` ajeno recibe 403; una ruta fuera del encargo recibe 400; dos navegadores reciben los mismos eventos; al reconectar llega el estado actual; el material solo admite imagen, vídeo o audio de hasta 200 MB.
- [ ] **Step 2:** Implementar con `node:http`. Los HTML que cree un agente se descargan, no se abren en la app.
- [ ] **Step 3:** Pantalla del diseño, con una lista de empleados en lugar del 3D: ficha de marca inicial, encargo, material, actividad, Parar, Reintentar, Aprobar y Pedir cambios. Probarla con ratón y con teclado. Commit.

### Task 9: Los otros ocho y la oficina

**Files:** Modify `blender/personajes.json`, `blender/personaje.py`. Create `blender/oficina.py`. Modify `tests/modelos.test.ts`

**Interfaces:** Produces 9 GLB de personaje y `oficina.glb`, con nodos vacíos `puesto_<id>` y `entrega_<id>`.

- [ ] **Step 1:** Ampliar la prueba: los 9 cumplen lo de Inés, la oficina contiene los 18 nodos y el total no pasa de 25 MB.
- [ ] **Step 2:** Modelar según la tabla de "Dirección visual" y el taller de cerámica descrito. Comprobar en una hoja con los 9 en negro que cada silueta se distingue. Revisar las imágenes. Commit.

### Task 10: Oficina viva

**Files:** Create `src/web/oficina.ts`, `src/web/estados.ts`. Modify `src/web/panel.ts`. Test: `tests/estados.test.ts`

**Interfaces:** Produces `reducir(vista: Vista, e: Evento): Vista`, donde `Vista = Record<IdEmpleado, { estado: EstadoEmpleado; texto: string; destino?: IdEmpleado }>`, y `crearOficina(lienzo: HTMLCanvasElement, alElegir: (id: IdEmpleado) => void): { pintar(v: Vista): void }`.

- [ ] **Step 1:** Pruebas de `reducir`: cada evento de la tarea 5 da el estado esperado; una entrega fija `destino: 'jefe'`; repetir los eventos guardados da la misma vista final.
- [ ] **Step 2:** Implementar la vista isométrica, el zoom, el giro limitado, el clic y el paseo hasta `entrega_<id>`. Con `prefers-reduced-motion` no hay desplazamientos. Si WebGL falla, queda la lista de la tarea 8.
- [ ] **Step 3:** Medir en el navegador: 60 fps con los 9 en escena. Commit.

La pantalla Conexiones no está en este plan: llegará después, con su propio diseño.

### Task 11: Encargos reales

- [ ] **Step 1:** Crear una marca de prueba y pedir "Hazme un carrusel sobre cómo dormir mejor". Esperado: PNG correctos y solo los empleados necesarios.
- [ ] **Step 2:** Pedir "Hazme un vídeo corto sobre cómo dormir mejor". Esperado: un MP4 que se reproduce.
- [ ] **Step 3:** Comparar la actividad mostrada con el registro. Parar a mitad, reiniciar y reintentar sin perder entregas.
- [ ] **Step 4:** Ejecutar `npx tsc --noEmit` y `npx vitest run`. Esperado: sin errores. Escribir un `README.md` breve (arrancar, editar empleados, regenerar modelos). Commit.
