import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createSdkMcpServer,
  query,
  type HookCallback,
  type Options,
  type SDKAssistantMessageError,
  type SDKMessage,
  type SDKResultMessage,
  type SdkMcpToolDefinition,
} from '@anthropic-ai/claude-agent-sdk'
import type { Ficha } from '../compartido/tipos'
import { motivoDeBloqueo } from './red'

export interface Peticion {
  ficha: Ficha
  prompt: string
  sistema: string
  herramientas: SdkMcpToolDefinition<any>[]
  senal: AbortSignal
}
export type Ejecutor = (p: Peticion) => Promise<{ texto: string }>
export type Consulta = (p: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>

const SERVIDOR = 'empresa'
const TURNOS = 30

/** Variables que cobrarían fuera del plan de Claude, romperían el inicio de sesión o quitarían protección. */
const AJENAS = new Set([
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_PROFILE', 'ANTHROPIC_FEDERATION_RULE_ID', 'ANTHROPIC_ORGANIZATION_ID',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_MANTLE',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_SIMPLE',
  'NODE_TLS_REJECT_UNAUTHORIZED', // sin comprobar certificados, WebFetch podría acabar en un servicio local
])

// toUpperCase: Windows no distingue mayúsculas en estos nombres.
const entorno = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !AJENAS.has(k.toUpperCase())))

const vigilarWebFetch: HookCallback = async (e) => {
  const entrada = e.hook_event_name === 'PreToolUse' ? (e.tool_input as { url?: unknown } | undefined) : undefined
  const motivo = await motivoDeBloqueo(entrada?.url)
  if (!motivo) return {}
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: motivo } }
}

export function opcionesDe(p: Peticion): Options {
  const web = p.ficha.herramientas.includes('web') ? ['WebSearch', 'WebFetch'] : []
  return {
    systemPrompt: p.sistema,
    tools: web,
    allowedTools: [...web, ...p.herramientas.map((h) => `mcp__${SERVIDOR}__${h.name}`)],
    disallowedTools: ['WebFetch(domain:127.0.0.1)', 'WebFetch(domain:localhost)'],
    // Redirecciones de WebFetch comprobadas con el CLI 2.1.358: hay que repetirlo al actualizar el SDK.
    // onFailure: por defecto, si la comprobación fallara, la conexión seguiría adelante.
    hooks: { PreToolUse: [{ matcher: 'WebFetch', hooks: [vigilarWebFetch], onFailure: 'block' }] },
    permissionMode: 'dontAsk', // lo que no esté en allowedTools se deniega sin preguntar
    // alwaysLoad: sin la herramienta ToolSearch, el agente no podría cargar las que quedaran aplazadas.
    mcpServers: { [SERVIDOR]: createSdkMcpServer({ name: SERVIDOR, tools: p.herramientas, alwaysLoad: true }) },
    strictMcpConfig: true,
    settingSources: [],
    skills: [],
    persistSession: false,
    verbatimPrompts: true, // si no, "@ruta" en el prompt adjuntaría ese archivo y "/x" sería un comando
    maxTurns: TURNOS,
    env: {
      ...entorno(),
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      // Por si se hereda CLAUDE_AUTO_BACKGROUND_TASKS=1: delegar pasaría a segundo plano a los 2 minutos.
      CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0',
    },
  }
}

/** Primera línea de un error, corta y sin claves, tokens ni cabeceras. */
const detalle = (texto: string) =>
  texto
    .trim()
    .split('\n')[0]
    // Los contadores (max_tokens, cache_read_input_tokens...) no son secretos y ayudan a entender el fallo.
    .replace(/(?<![\w-])(?!(?:max|(?:max[-_]?|cache[-_]?(?:creation|read)[-_]?)?(?:input|output))[-_]?tokens\b)([\w-]*(?:authorization|cookie|token|secret|password|(?:api|private|access)[-_]?key)[\w-]*)["']?\s*[:=].*/i, '$1: ***')
    .replace(/bearer\s+\S+|sk-ant-[\w-]+|[\w+/=.-]{40,}/gi, '***')
    .replace(/\/\/[^\s/@]+@/g, '//***@')
    .slice(0, 200)

const conDetalle = (mensaje: string, ...partes: string[]) => {
  const entre = partes.filter(Boolean).join(': ')
  return entre ? `${mensaje} (${entre})` : mensaje
}

function explicar(r: SDKResultMessage, error: SDKAssistantMessageError | undefined, planRechazado: boolean): string {
  if (r.subtype === 'error_max_turns') return `El agente ha llegado al límite de ${TURNOS} turnos sin terminar`
  if (error === 'authentication_failed') return 'No hay sesión de Claude iniciada. Abre Claude Code y entra con /login'
  if (planRechazado) return 'Se ha agotado el uso de tu plan de Claude'
  const texto = detalle(r.subtype === 'success' ? r.result : r.errors.join(' '))
  if (error === 'rate_limit') return conDetalle('Claude ha limitado las peticiones: puede ser tu plan o un límite temporal', texto)
  return conDetalle('Claude ha fallado', error ?? (r.subtype === 'success' ? r.terminal_reason : r.subtype) ?? '', texto)
}

export async function ejecutarAgente(p: Peticion, consulta: Consulta = query): Promise<{ texto: string }> {
  const cancelado = () => new Error('El trabajo se ha cancelado')
  if (p.senal.aborted) throw cancelado()
  const abortController = new AbortController()
  const abortar = () => abortController.abort()
  p.senal.addEventListener('abort', abortar)
  let cwd: string | undefined
  let final: SDKResultMessage | undefined
  let error: SDKAssistantMessageError | undefined
  let planRechazado = false
  try {
    cwd = await mkdtemp(join(tmpdir(), 'empresa-virtual-'))
    for await (const m of consulta({ prompt: p.prompt, options: { ...opcionesDe(p), abortController, cwd } })) {
      if (m.type === 'assistant') error = m.error
      if (m.type === 'rate_limit_event') {
        planRechazado = m.rate_limit_info.status === 'rejected' && !m.rate_limit_info.isUsingOverage
      }
      if (m.type === 'result') final = m
    }
  } catch (causa) {
    // Tras un resultado con error el SDK también lanza: manda el resultado, que trae el motivo tipado.
    if (!final && !p.senal.aborted) {
      throw new Error(conDetalle('Claude ha fallado', detalle(String((causa as Error)?.message ?? causa))), { cause: causa })
    }
  } finally {
    p.senal.removeEventListener('abort', abortar)
    // En Windows la carpeta sigue ocupada hasta que muere el proceso; si no se puede borrar, queda vacía en temporales.
    if (cwd) await rm(cwd, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  }
  if (p.senal.aborted) throw cancelado()
  if (!final) throw new Error('Claude ha terminado sin responder')
  if (final.subtype !== 'success' || final.is_error) {
    throw new Error(explicar(final, error, planRechazado), { cause: final })
  }
  return { texto: final.result }
}
