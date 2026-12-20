import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

vi.mock('ai', () => ({ dynamicTool: (def: unknown) => def }))

import { DomainError } from '@/lib/api/route'
import { DEFAULT_OPEX_AGENT_SETTINGS } from '@/features/opex-agent/schemas'
import { normalizeOpexSettings } from '@/features/opex-agent/server/settings'
import { defineTool, type OpexTool } from '@/features/opex-agent/server/tools/define'
import { buildToolRuntime } from '@/features/opex-agent/server/tool-runtime'
import { createOpexDynamicTurn, redactCallInput, TOOL_UNAVAILABLE_TEXT } from '@/features/opex-agent/server/dynamic-tools'
import { DEFAULT_OPEX_TOOL_LOADING, lockedMetaToolsIn, OPEX_TOOL_EXECUTE, OPEX_TOOL_SEARCH } from '@/features/opex-agent/dynamic-tools'

/**
 * OPE-267: ferramentas sob demanda do Agente Opex — lista fixa (núcleo + busca + proxy), busca com esquema, proxy pelo
 * mesmo caminho da chamada nativa (confirmação, redação) e as meta-ferramentas como infraestrutura (sem confirmação).
 */

type Executable = { execute: (input: unknown, options: { toolCallId: string; abortSignal?: AbortSignal }) => Promise<unknown> }

const context = { sessionId: 's1', actorId: 'local' }
const execute = vi.fn(async (input: unknown) => ({ ok: true, input }))
const overview = defineTool({ name: 'get_app_overview', group: 'context', label: 'Visão geral', risk: 'read', description: 'Resumo do app', input: z.object({}), execute })
const listTasks = defineTool({ name: 'list_tasks', group: 'tasks', label: 'Listar tarefas', risk: 'read', description: 'Lista as tarefas do quadro', input: z.object({ busca: z.string().optional() }), execute })
const createTask = defineTool({ name: 'create_task', group: 'tasks', label: 'Criar tarefa', risk: 'write', description: 'Cria uma tarefa nova no quadro', input: z.object({ titulo: z.string().min(1) }), execute })
const deleteTask = defineTool({
  name: 'delete_task',
  group: 'tasks',
  label: 'Excluir tarefa',
  risk: 'destructive',
  description: 'Exclui uma tarefa do quadro',
  input: z.object({ id: z.string(), token: z.string().optional() }),
  redact: (input) => ({ ...input, token: input.token ? '[valor oculto]' : undefined }),
  execute,
})

const turn = (pool: OpexTool[] = [listTasks, createTask, deleteTask]) => createOpexDynamicTurn({ core: [overview], pool: [overview, ...pool] })

beforeEach(() => vi.clearAllMocks())

describe('lista fixa do turno sob demanda', () => {
  it('núcleo + busca + proxy, sempre na mesma ordem e sem as ferramentas do pool', () => {
    const first = turn().tools.map((tool) => tool.name)
    const second = turn([deleteTask, createTask, listTasks]).tools.map((tool) => tool.name)
    expect(first).toEqual(['get_app_overview', OPEX_TOOL_SEARCH, OPEX_TOOL_EXECUTE])
    expect(second).toEqual(first)
    expect(turn().promptBlock).toBe(turn([deleteTask, createTask, listTasks]).promptBlock)
    expect(DEFAULT_OPEX_TOOL_LOADING).toBe('dynamic')
  })

  it('busca devolve nome, risco e esquema de entrada das ferramentas do pool', async () => {
    const search = turn().tools.find((tool) => tool.name === OPEX_TOOL_SEARCH)!
    const result = (await search.execute({ consulta: 'criar tarefa' }, context)) as { encontradas: { nome: string; risco: string; esquema: { properties?: Record<string, unknown> } }[] }
    const hit = result.encontradas.find((item) => item.nome === 'create_task')
    expect(hit).toMatchObject({ risco: 'write' })
    expect(Object.keys(hit!.esquema.properties ?? {})).toEqual(['titulo'])
  })

  it('borda: ferramenta fora do pool (desligada pelo dono) não aparece na busca nem pelo nome', async () => {
    const dyn = turn([listTasks])
    const search = dyn.tools.find((tool) => tool.name === OPEX_TOOL_SEARCH)!
    const result = (await search.execute({ consulta: 'excluir tarefa' }, context)) as { encontradas: { nome: string }[] }
    expect(result.encontradas.map((item) => item.nome)).not.toContain('delete_task')
    expect(await search.execute({ nome: 'delete_task' }, context)).toMatchObject({ encontradas: [] })
    expect(await dyn.prepareCall({ nome: 'delete_task', entrada: { id: 'x' } })).toEqual({ ok: false, code: 'TOOL_UNAVAILABLE', output: { erro: TOOL_UNAVAILABLE_TEXT } })
  })

  it('entrada inválida volta com os campos e o esquema, sem executar', async () => {
    const call = await turn().prepareCall({ nome: 'create_task', entrada: { titulo: '' } })
    expect(call).toMatchObject({ ok: false, code: 'INVALID_INPUT', output: { erro: 'INVALID_INPUT', campos: [{ campo: 'titulo' }] } })
    expect(turn().stats()).toEqual({ buscas: 0, execucoes: 0, execucoesInvalidas: 0 })
  })
})

describe('proxy pelo caminho da chamada nativa', () => {
  it('executa a ferramenta real com a entrada interna', async () => {
    const runtime = buildToolRuntime([], context, {}, { requestConfirmation: vi.fn() }, turn())
    const result = await (runtime.tools[OPEX_TOOL_EXECUTE] as unknown as Executable).execute({ nome: 'list_tasks', entrada: { busca: 'x' } }, { toolCallId: 'c1' })
    expect(result).toEqual({ ok: true, input: { busca: 'x' } })
    expect(Object.keys(runtime.tools)).toEqual(['get_app_overview', OPEX_TOOL_SEARCH, OPEX_TOOL_EXECUTE])
  })

  it('destrutiva pela proxy pede a mesma confirmação, com a ferramenta e a entrada reais', async () => {
    const requestConfirmation = vi.fn(async () => ({ actionId: 'a1', summary: 'Excluir', status: 'pending' as const, error: null }))
    const runtime = buildToolRuntime([], context, {}, { requestConfirmation }, turn())
    const result = await (runtime.tools[OPEX_TOOL_EXECUTE] as unknown as Executable).execute({ nome: 'delete_task', entrada: { id: 'x' } }, { toolCallId: 'c2' })
    expect(execute).not.toHaveBeenCalled()
    expect(requestConfirmation).toHaveBeenCalledWith(deleteTask, { id: 'x' }, 'c2')
    expect(result).toMatchObject({ status: 'confirmation_required', actionId: 'a1' })
  })

  it('meta-ferramentas nunca pedem confirmação, mesmo com ajuste gravado no dado', async () => {
    const requestConfirmation = vi.fn()
    const overrides = { [OPEX_TOOL_SEARCH]: true, [OPEX_TOOL_EXECUTE]: true }
    const runtime = buildToolRuntime([], context, overrides, { requestConfirmation, shouldConfirm: () => true }, turn())
    await (runtime.tools[OPEX_TOOL_SEARCH] as unknown as Executable).execute({ consulta: 'tarefas' }, { toolCallId: 'c3' })
    expect(requestConfirmation).not.toHaveBeenCalled()
  })

  it('redação da entrada da proxy usa o redact da ferramenta real', () => {
    const find = (name: string) => [listTasks, createTask, deleteTask].find((tool) => tool.name === name)
    const redact = (tool: OpexTool | undefined, input: unknown) => (tool?.redact ? tool.redact(input) : input)
    expect(redactCallInput(OPEX_TOOL_EXECUTE, { nome: 'delete_task', entrada: { id: 'x', token: 'segredo' } }, find, redact)).toEqual({ nome: 'delete_task', entrada: { id: 'x', token: '[valor oculto]' } })
    expect(redactCallInput(OPEX_TOOL_EXECUTE, { nome: 'sumiu', entrada: { token: 'segredo' } }, find, redact)).toEqual({ nome: 'sumiu', entrada: {} })
  })
})

describe('ajustes: meta-ferramentas travadas', () => {
  it('desligar ou pedir confirmação numa meta-ferramenta é recusado (400 OPEX_TOOL_LOCKED)', () => {
    expect(lockedMetaToolsIn(['list_tasks', OPEX_TOOL_SEARCH, OPEX_TOOL_SEARCH])).toEqual([OPEX_TOOL_SEARCH])
    const confirm = () => normalizeOpexSettings({ ...DEFAULT_OPEX_AGENT_SETTINGS, confirmationOverrides: { [OPEX_TOOL_EXECUTE]: true } })
    expect(confirm).toThrow(DomainError)
    expect(confirm).toThrow(/ferramenta_executar/)
    const disable = () => normalizeOpexSettings({ ...DEFAULT_OPEX_AGENT_SETTINGS, disabledTools: [OPEX_TOOL_SEARCH] })
    try {
      disable()
      expect.unreachable()
    } catch (error) {
      expect(error).toMatchObject({ status: 400, code: 'OPEX_TOOL_LOCKED' })
    }
  })
})
