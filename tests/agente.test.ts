import { existsSync, readdirSync } from 'node:fs'
import { relative } from 'node:path'
import { tool, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { Herramienta } from '../src/compartido/tipos'
import { ejecutarAgente, opcionesDe, type Consulta, type Peticion } from '../src/servidor/agente'

const guardar = tool('guardar', 'Guarda un texto', { texto: z.string() }, async () => ({ content: [] }))

const peticion = (herramientas: Herramienta[] = [], extra: Partial<Peticion> = {}): Peticion => ({
  ficha: { id: 'ideas', nombre: 'Vera', rol: 'Creativa', caracter: [], skills: [], herramientas, instrucciones: 'x' },
  prompt: 'Haz algo',
  sistema: 'Eres Vera',
  herramientas: [guardar],
  senal: new AbortController().signal,
  ...extra,
})

/** Imita a query(): emite los mensajes y, si se pide, termina fallando como hace el SDK. */
const falsa = (mensajes: object[], fallo?: Error) => {
  const llamadas: { prompt: string; options: Options }[] = []
  const consulta: Consulta = async function* (p) {
    llamadas.push(p)
    yield* mensajes as SDKMessage[]
    if (fallo) throw fallo
  }
  return { consulta, llamadas }
}

const exito = { type: 'result', subtype: 'success', is_error: false, result: 'listo' }
const errorApi = (error: string, result = 'API Error') => [
  { type: 'assistant', error, message: { content: [] } },
  { type: 'result', subtype: 'success', is_error: true, result },
]
const rechazado = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } }
const LIMITE = 'Se ha agotado el uso de tu plan de Claude'

afterEach(() => vi.unstubAllEnvs())

describe('opcionesDe', () => {
  it('da WebSearch y WebFetch solo con "web"', () => {
    expect(opcionesDe(peticion(['web'])).tools).toEqual(['WebSearch', 'WebFetch'])
    expect(opcionesDe(peticion()).tools).toEqual([])
    expect(opcionesDe(peticion(['carrusel', 'video'])).tools).toEqual([])
  })

  it('aprueba solo esas herramientas y las propias', () => {
    expect(opcionesDe(peticion(['web'])).allowedTools).toEqual(['WebSearch', 'WebFetch', 'mcp__empresa__guardar'])
    expect(opcionesDe(peticion([], { herramientas: [] })).allowedTools).toEqual([])
  })

  it('deniega el resto sin preguntar y no carga configuración ajena', () => {
    const o = opcionesDe(peticion(['web']))
    expect(o).toMatchObject({
      permissionMode: 'dontAsk',
      settingSources: [],
      strictMcpConfig: true,
      persistSession: false,
      skills: [],
      verbatimPrompts: true,
      maxTurns: 30,
      systemPrompt: 'Eres Vera',
    })
    expect(o.disallowedTools).toEqual(['WebFetch(domain:127.0.0.1)', 'WebFetch(domain:localhost)'])
    expect(Object.keys(o.mcpServers!)).toEqual(['empresa'])
    for (const clave of ['allowDangerouslySkipPermissions', 'canUseTool', 'plugins', 'additionalDirectories']) {
      expect(o).not.toHaveProperty(clave)
    }
  })

  it('comprueba cada WebFetch antes de conectar', async () => {
    const [guardia, ...resto] = opcionesDe(peticion(['web'])).hooks!.PreToolUse!
    expect(resto).toEqual([])
    expect(guardia).toMatchObject({ matcher: 'WebFetch', onFailure: 'block' })
    const pedir = (tool_input: unknown) =>
      guardia.hooks[0]({ hook_event_name: 'PreToolUse', tool_name: 'WebFetch', tool_input } as never, undefined, { signal: new AbortController().signal })
    const negado = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: expect.any(String) } }
    expect(await pedir({ url: 'http://192.168.1.1/' })).toEqual(negado)
    expect(await pedir(undefined)).toEqual(negado)
    expect(await pedir({ url: 'http://8.8.8.8/' })).toEqual({})
  })

  it.each([
    'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS',
    'ANTHROPIC_PROFILE', 'ANTHROPIC_FEDERATION_RULE_ID', 'ANTHROPIC_ORGANIZATION_ID',
    'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_MANTLE',
    'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_SIMPLE',
    'NODE_TLS_REJECT_UNAUTHORIZED',
    'Anthropic_Api_Key', 'claude_code_use_bedrock',
  ])('quita %s del entorno del agente, no del de la app', (nombre) => {
    vi.stubEnv(nombre, 'falso')
    expect(Object.keys(opcionesDe(peticion()).env!).map((k) => k.toUpperCase())).not.toContain(nombre.toUpperCase())
    expect(process.env[nombre]).toBe('falso')
  })

  it('conserva el resto del entorno y apaga memoria y segundo plano', () => {
    const resto = { CLAUDE_CONFIG_DIR: 'c', CLAUDE_CODE_OAUTH_TOKEN: 'falso', HTTPS_PROXY: 'p', NO_PROXY: 'n', NODE_EXTRA_CA_CERTS: 'ca', OTRA_VARIABLE: 'sigue' }
    for (const [k, v] of Object.entries(resto)) vi.stubEnv(k, v)
    expect(opcionesDe(peticion()).env).toMatchObject({
      ...resto,
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0',
    })
  })
})

describe('ejecutarAgente', () => {
  it('devuelve el texto y trabaja en una carpeta vacía fuera del repositorio, que luego borra', async () => {
    let cwd = ''
    const consulta: Consulta = async function* ({ prompt, options }) {
      cwd = options.cwd!
      expect(prompt).toBe('Haz algo')
      expect(readdirSync(cwd)).toEqual([])
      expect(relative(process.cwd(), cwd)).toMatch(/^\.\.|^[A-Z]:/i)
      yield exito as SDKMessage
    }
    await expect(ejecutarAgente(peticion(), consulta)).resolves.toEqual({ texto: 'listo' })
    expect(existsSync(cwd)).toBe(false)
  })

  it.each([
    ['límite con aviso del plan', [rechazado, ...errorApi('rate_limit')], LIMITE],
    ['límite sin aviso del plan', errorApi('rate_limit', 'Request rejected (429)'), 'puede ser tu plan o un límite temporal (Request rejected (429))'],
    ['sin sesión', errorApi('authentication_failed'), 'No hay sesión de Claude iniciada'],
    ['turnos', [{ type: 'result', subtype: 'error_max_turns', is_error: true, errors: [] }], 'límite de 30 turnos'],
    ['turnos con el plan rechazado antes', [rechazado, { type: 'result', subtype: 'error_max_turns', is_error: true, errors: [] }], 'límite de 30 turnos'],
    ['otro fallo de la API', errorApi('server_error'), 'Claude ha fallado (server_error: API Error)'],
    ['otro resultado', [{ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['x'] }], 'Claude ha fallado (error_during_execution: x)'],
    ['resultado sin detalle', [{ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [] }], /^Claude ha fallado \(error_during_execution\)$/],
    ['límite sin detalle', errorApi('rate_limit', ''), /un límite temporal$/],
    ['sin resultado', [], 'Claude ha terminado sin responder'],
  ])('explica el error: %s', async (_, mensajes, texto) => {
    await expect(ejecutarAgente(peticion(), falsa(mensajes).consulta)).rejects.toThrow(texto)
  })

  it('no confunde un error ya superado con el resultado final', async () => {
    const mensajes = [errorApi('rate_limit')[0], { type: 'assistant', message: { content: [] } }, exito]
    await expect(ejecutarAgente(peticion(), falsa(mensajes).consulta)).resolves.toEqual({ texto: 'listo' })
  })

  const falloDe = (consulta: Consulta): Promise<Error> =>
    ejecutarAgente(peticion(), consulta).then(() => { throw new Error('no falló') }, (e) => e)

  it('resume un fallo del proceso en una línea corta y guarda el original', async () => {
    const fallo = new Error(`exited with code 1 ${'x '.repeat(500)}\nsegunda línea`)
    const error = await falloDe(falsa([], fallo).consulta)
    expect(error.message).toContain('Claude ha fallado (exited with code 1')
    expect(error.message).not.toContain('segunda')
    expect(error.message.length).toBeLessThan(250)
    expect(error.cause).toBe(fallo)
  })

  it('guarda el resultado original como causa', async () => {
    const mensajes = errorApi('billing_error', 'Credit balance is too low')
    const error = await falloDe(falsa(mensajes, new Error('exited with code 1')).consulta)
    expect(error.message).toBe('Claude ha fallado (billing_error: Credit balance is too low)')
    expect(error.cause).toBe(mensajes[1])
  })

  it.each([
    'clave sk-ant-api03-SECRETO_1-2', 'Authorization: Bearer SECRETO', '{"x-api-key":"SECRETO"}', 'bearer SECRETO',
    'ANTHROPIC_AUTH_TOKEN=SECRETO', 'Cookie: a=1; b=SECRETO', '{"access_token":"SECRETO"}', 'token=SECRETO', 'client_secret: SECRETO', 'password=SECRETO',
    'cookies: SECRETO', 'secrets: SECRETO', 'passwords: SECRETO', 'api_keys: SECRETO', 'token_value: SECRETO', 'authorization_code=SECRETO',
    'secret_id=SECRETO', 'access_tokens: SECRETO', 'max_tokens: 5 token=SECRETO', 'proxy http://luis:SECRETO@host', `eyJ${'a'.repeat(40)}SECRETO`,
  ])('tapa los secretos del detalle: %s', async (texto) => {
    expect((await falloDe(falsa([], new Error(texto)).consulta)).message).not.toContain('SECRETO')
    expect((await falloDe(falsa(errorApi('invalid_request', texto)).consulta)).message).not.toContain('SECRETO')
  })

  it.each(['max_tokens: 64000 is too large', 'input_tokens=12 output_tokens=3', '"cache_read_input_tokens":1', 'cache_creation_input_tokens: 2', 'max_output_tokens: 9'])('no tapa texto inofensivo: %s', async (texto) => {
    expect((await falloDe(falsa(errorApi('invalid_request', texto)).consulta)).message).toBe(`Claude ha fallado (invalid_request: ${texto})`)
  })

  it('ya cancelado al entrar: no arranca nada', async () => {
    const { consulta, llamadas } = falsa([exito])
    await expect(ejecutarAgente(peticion([], { senal: AbortSignal.abort() }), consulta)).rejects.toThrow('cancelado')
    expect(llamadas).toEqual([])
  })

  it('cancelar a mitad aborta la consulta y quita el oyente', async () => {
    const control = new AbortController()
    const poner = vi.spyOn(control.signal, 'addEventListener')
    const quitar = vi.spyOn(control.signal, 'removeEventListener')
    let abortada = false
    const consulta: Consulta = async function* ({ options }) {
      const { signal } = options.abortController!
      setTimeout(() => control.abort())
      await new Promise((listo) => signal.addEventListener('abort', listo))
      abortada = true
      throw new Error('Operation aborted')
    }
    await expect(ejecutarAgente(peticion([], { senal: control.signal }), consulta)).rejects.toThrow('cancelado')
    expect(abortada).toBe(true)
    expect(poner).toHaveBeenCalledOnce()
    expect(quitar).toHaveBeenCalledWith('abort', poner.mock.calls[0][1])
  })
})
