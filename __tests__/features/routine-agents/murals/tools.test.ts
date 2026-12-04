import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryModel, type MemoryModel } from '../../../helpers/memory-model'
import { muralSlotModel } from '../../../helpers/mural-slots'

/**
 * Ferramentas de mural do agente rotineiro (OPE-255): catálogo (sem exclusão), leitura grande vira resumo, leitura
 * por caminho, layout paginado, edição pontual e o autor (execução ou conversa) gravado.
 */

const holder = vi.hoisted(() => ({
  murals: null as unknown as MemoryModel,
  errors: null as unknown as MemoryModel,
  agents: null as unknown as MemoryModel,
  slots: null as unknown as ReturnType<typeof muralSlotModel>,
  audit: [] as { depois?: Record<string, unknown> }[],
}))

vi.mock('@/lib/db', () => ({ dbConnect: async () => undefined, recordAudit: async (input: { depois?: Record<string, unknown> }) => void holder.audit.push(input), AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: async () => undefined }))
vi.mock('@/lib/db/models/RoutineMural', () => ({
  get RoutineMural() {
    return holder.murals
  },
  get RoutineMuralError() {
    return holder.errors
  },
  get RoutineMuralSlot() {
    return holder.slots
  },
}))
vi.mock('@/lib/db/models/RoutineAgent', () => ({
  get RoutineAgent() {
    return holder.agents
  },
}))
vi.mock('@/features/routine-agents/server/murals/css', () => ({ muralUtilitiesCss: async () => ({ css: null, warning: null }) }))

import { routineMuralTools } from '@/features/routine-agents/server/tools/murals'
import { ROUTINE_INTERNAL_TOOLS, ROUTINE_MURAL_TOOLS } from '@/features/routine-agents/constants'
import { MURAL_LAYOUT_PAGE_CHARS } from '@/features/routine-agents/murals/limits'

const AGENT = 'a'.repeat(24)
const tools = (extra: { sessionId?: string } = {}) => routineMuralTools({ agentId: AGENT, slug: 'candidatador', runId: extra.sessionId ? '' : 'run1', ...extra })
const call = async (name: string, input: unknown, extra: { sessionId?: string } = {}) => {
  const tool = tools(extra).find((item) => item.name === name)!
  return tool.execute(tool.input.parse(input), { sessionId: '', actorId: 'local', signal: new AbortController().signal }) as Promise<Record<string, unknown>>
}

beforeEach(() => {
  holder.murals = memoryModel()
  holder.slots = muralSlotModel()
  holder.errors = memoryModel()
  holder.agents = memoryModel()
  holder.audit = []
})

describe('catálogo das ferramentas de mural', () => {
  it('as nove ferramentas existem, estão nas internas e nenhuma exclui, arquiva ou concede acesso', () => {
    const names = tools().map((tool) => tool.name)
    expect(names).toEqual([...ROUTINE_MURAL_TOOLS])
    for (const name of ROUTINE_MURAL_TOOLS) expect(ROUTINE_INTERNAL_TOOLS).toContain(name)
    const forbidden = /(delete|remove|archive|excluir|apagar|arquivar|share|grant|assign|atribuir|compartilhar)/
    expect(names.filter((name) => forbidden.test(name))).toEqual([])
    for (const name of ['delete_mural', 'remove_mural', 'archive_mural', 'assign_mural', 'share_mural']) expect(names).not.toContain(name)
  })
})

describe('uso pelo agente', () => {
  it('cria, altera por operações, lê por caminho e resume o que passa do limite de saída', async () => {
    const created = await call('create_mural', { nome: 'Candidaturas', dados: { colunas: [{ id: 'enviada', cards: [] }] } })
    expect(created).toMatchObject({ nome: 'Candidaturas', revisao: 1, instrucao: expect.stringContaining('write_mural_layout') })
    const id = created.id as string
    const big = Array.from({ length: 400 }, (_, index) => ({ op: 'add', path: '/colunas/[id=enviada]/cards/-', value: { id: `c${index}`, texto: 'x'.repeat(80) } }))
    await call('update_mural_data', { mural: id, operacoes: big.slice(0, 200) })
    const updated = await call('update_mural_data', { mural: id, operacoes: big.slice(200) })
    expect(updated).toEqual({ revisao: 3, aplicadas: 200 })
    const whole = await call('read_mural_data', { mural: id })
    expect(whole).toMatchObject({ revisao: 3, resumo: { colunas: { lista: 1 } }, aviso: expect.stringContaining('leia partes menores') })
    const one = await call('read_mural_data', { mural: id, caminho: '/colunas/[id=enviada]/cards/[id=c7]' })
    expect(one).toEqual({ revisao: 3, caminho: '/colunas/[id=enviada]/cards/[id=c7]', valor: { id: 'c7', texto: 'x'.repeat(80) } })
    const missing = await call('read_mural_data', { mural: id, caminho: '/nada' })
    expect(missing.erro).toContain('a chave "nada" não existe')
    expect(holder.audit.at(-1)!.depois).toMatchObject({ execucao: 'run1', ator: 'agente:rotineiro' })
  })

  it('layout: escreve, lê paginado, edita um trecho e lista com tamanhos', async () => {
    const { id } = await call('create_mural', { nome: 'Quadro' })
    const html = `<div class="bg-card">${'a'.repeat(MURAL_LAYOUT_PAGE_CHARS)}</div>`
    await call('write_mural_layout', { mural: id, html, js: 'opex.onChange(() => {})' })
    const page = (await call('read_mural_layout', { mural: id, parte: 'html' })) as { html: { conteudo: string; proximoInicio?: number; tamanho: number } }
    expect(page.html.conteudo).toHaveLength(MURAL_LAYOUT_PAGE_CHARS)
    expect(page.html.proximoInicio).toBe(MURAL_LAYOUT_PAGE_CHARS)
    const rest = (await call('read_mural_layout', { mural: id, parte: 'html', inicio: page.html.proximoInicio })) as { html: { conteudo: string; proximoInicio?: number } }
    expect(page.html.conteudo + rest.html.conteudo).toBe(html)
    expect(rest.html.proximoInicio).toBeUndefined()
    await call('edit_mural_layout', { mural: id, parte: 'html', procurar: 'bg-card', substituir: 'bg-muted' })
    const listed = (await call('list_murals', {})) as { murais: { id: string; layout: unknown }[] }
    expect(listed.murais).toEqual([expect.objectContaining({ id, layout: { html: html.length + 1, css: 0, js: 23 } })])
  })

  it('OPE-256: list_murals mostra com quem o mural é compartilhado (sem o próprio agente)', async () => {
    const OTHER = 'b'.repeat(24)
    await holder.agents.create({ _id: OTHER, name: 'Acompanhador' })
    const { id } = await call('create_mural', { nome: 'Candidaturas' })
    holder.murals.docs[0]!.agentIds = [AGENT, OTHER]
    const listed = (await call('list_murals', {})) as { murais: { id: string; compartilhadoCom: string[] }[] }
    expect(listed.murais).toEqual([expect.objectContaining({ id, compartilhadoCom: ['Agente Acompanhador'] })])
  })

  it('na conversa, a auditoria registra a conversa no lugar da execução', async () => {
    await call('create_mural', { nome: 'Da conversa' }, { sessionId: 's1' })
    expect(holder.audit.at(-1)!.depois).toMatchObject({ conversa: 's1' })
    expect(holder.audit.at(-1)!.depois).not.toHaveProperty('execucao')
  })

  it('id inválido é recusado pelo schema com a orientação', async () => {
    const tool = tools().find((item) => item.name === 'read_mural_data')!
    expect(() => tool.input.parse({ mural: 'xyz' })).toThrow(/use o id de list_murals/)
  })
})
