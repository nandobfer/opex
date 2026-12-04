import { describe, expect, it } from 'vitest'
import { DEFAULT_ROUTINE_AGENT_INPUT, EMPTY_ROUTINE_LIMITS } from '@/features/routine-agents/schemas'
import { routineNameKey } from '@/features/routine-agents/slug'
import {
  fileAgentIssues,
  fileAgentToInput,
  ROUTINE_IMPORT_EXAMPLE,
  formatRoutineAgentsJson,
  importChanges,
  parseRoutineAgentsJson,
  planImportNames,
  routineImportBodySchema,
  ROUTINE_AGENTS_FILE_MAX,
  summarizeRoutineImport,
  toFileAgent,
  type RoutineExportSource,
} from '@/features/routine-agents/transfer'

/**
 * Formato do arquivo dos agentes rotineiros (OPE-257, módulo puro): leitura com erros por campo, padrões nos campos
 * ausentes, ida e volta do Exportar, nomes finais da importação e o resumo da revisão.
 */

const source: RoutineExportSource = {
  name: 'Garimpeiro',
  objective: 'Garimpar vagas',
  instructions: '# Regras',
  engine: 'opex',
  opex: { provider: 'anthropic', model: 'claude', variant: 'high', enabledTools: ['http_request'], enabledMcpServers: ['000000000000000000000aaa', '000000000000000000000bbb'], enabledSkills: ['revisar'] },
  opencode: { model: '', variant: null, agent: null, fallbacks: [], enabledMcps: [], enabledSkills: [], httpRequests: false },
  confirmIrreversible: false,
  limits: { ...EMPTY_ROUTINE_LIMITS, concurrency: 2 },
  triggers: [
    { id: 'a', enabled: true, kind: 'interval', every: 15, unit: 'minutes', from: '08:00', to: '20:00' },
    { id: 'w', enabled: true, kind: 'webhook' },
  ],
}

const doc = (agents: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ $schema: 'opex-routine-agents', version: 1, agents, ...extra })

describe('parseRoutineAgentsJson (OPE-257)', () => {
  it('ida e volta: o JSON do Exportar lê de novo igual, com os MCPs pelo slug e só os nomes dos segredos', () => {
    const agent = toFileAgent(source, ['LINKEDIN_TOKEN'], new Map([['000000000000000000000aaa', 'browser']]))
    expect(agent.opex?.enabledMcpServers).toEqual(['browser'])
    const json = formatRoutineAgentsJson([agent], new Date('2026-12-04T13:13:00Z'))
    const parsed = parseRoutineAgentsJson(json)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.file).toMatchObject({ $schema: 'opex-routine-agents', version: 1, exportedAt: '2026-12-04T13:13:00.000Z' })
    expect(parsed.file.agents[0]).toEqual(agent)
    expect(fileAgentToInput(parsed.file.agents[0]!)).toMatchObject({ name: 'Garimpeiro', engine: 'opex', limits: source.limits, triggers: source.triggers })
  })

  it('documento parcial: só nome e objetivo; os campos ausentes assumem o padrão do "Novo agente"', () => {
    const parsed = parseRoutineAgentsJson(JSON.stringify({ agents: [{ name: 'Leitor', objective: 'Ler', engine: 'opencode', opencode: { model: 'openai/gpt-5' } }] }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const input = fileAgentToInput(parsed.file.agents[0]!)
    expect(input).toEqual({ ...DEFAULT_ROUTINE_AGENT_INPUT, name: 'Leitor', objective: 'Ler', engine: 'opencode', opencode: { ...DEFAULT_ROUTINE_AGENT_INPUT.opencode, model: 'openai/gpt-5' } })
  })

  it('erros por caminho de campo, sem gravar nada: janela inválida, campo desconhecido e regras do agente', () => {
    const parsed = parseRoutineAgentsJson(
      doc([
        { name: 'Ok', objective: 'x', engine: 'opencode', opencode: { model: 'm' } },
        { name: 'Ruim', objective: 'x', engine: 'opencode', opencode: { model: 'm', extra: 1 }, triggers: [{ id: 't', enabled: true, kind: 'interval', every: 5, unit: 'minutes', from: '10:00', to: '09:00' }] },
        { name: 'Sem fonte', engine: 'opex', opex: { provider: 'anthropic' } },
      ]),
    )
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    const paths = parsed.errors.map((error) => error.path)
    expect(paths).toContain('agents[1].triggers[0].to')
    expect(parsed.errors).toContainEqual({ path: 'agents[1].opencode.extra', message: 'Campo desconhecido: "extra"' })
    expect(paths).toContain('agents[2].objective')
    expect(paths).toContain('agents[2].opex.model')
  })

  it('recusa $schema e versão de outro formato, nome curto e mais de 200 agentes', () => {
    const wrongSchema = parseRoutineAgentsJson(doc([], { $schema: 'universe-layout' }))
    expect(!wrongSchema.ok && wrongSchema.errors[0]).toMatchObject({ path: '$schema' })
    const wrongVersion = parseRoutineAgentsJson(doc([], { version: 2 }))
    expect(!wrongVersion.ok && wrongVersion.errors[0]).toMatchObject({ path: 'version', message: 'Versão não suportada: use 1' })
    const shortName = parseRoutineAgentsJson(doc([{ name: 'A', objective: 'x' }]))
    expect(!shortName.ok && shortName.errors[0]).toMatchObject({ path: 'agents[0].name' })
    const many = parseRoutineAgentsJson(doc(Array.from({ length: ROUTINE_AGENTS_FILE_MAX + 1 }, (_, index) => ({ name: `Agente ${index}`, objective: 'x' }))))
    expect(!many.ok && many.errors[0]).toMatchObject({ path: 'agents', message: 'No máximo 200 agentes por arquivo' })
    expect(parseRoutineAgentsJson('[]')).toMatchObject({ ok: false, errors: [{ path: '' }] })
    expect(parseRoutineAgentsJson('{"agents": [')).toMatchObject({ ok: false })
  })

  it('o exemplo do campo "Colar texto" é válido literalmente: nome, objetivo e o modelo do motor; sem o modelo, não', () => {
    const parsed = parseRoutineAgentsJson(ROUTINE_IMPORT_EXAMPLE)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(fileAgentToInput(parsed.file.agents[0]!)).toMatchObject({ name: 'Garimpeiro', objective: 'Garimpar vagas', engine: 'opex', opex: { provider: 'anthropic', model: 'claude-sonnet-4-5' }, triggers: [] })
    const withoutModel = parseRoutineAgentsJson(JSON.stringify({ agents: [{ name: 'Garimpeiro', objective: 'Garimpar vagas' }] }))
    expect(!withoutModel.ok && withoutModel.errors.map((error) => error.path)).toEqual(['agents[0].opex.provider', 'agents[0].opex.model'])
  })

  it('fileAgentIssues: o agente que o Importar recusaria (provedor inválido de antes da D9 limpo no Exportar) tem motivo', () => {
    expect(fileAgentIssues(toFileAgent(source, [], new Map()))).toEqual([])
    const legacy = toFileAgent({ ...source, opex: { ...source.opex, provider: null, model: '' } }, [], new Map())
    expect(fileAgentIssues(legacy).map((issue) => issue.path)).toEqual(['opex.provider', 'opex.model'])
  })

  it('lista vazia é válida (a tela mostra "Nenhum agente no arquivo")', () => {
    expect(parseRoutineAgentsJson(doc([]))).toMatchObject({ ok: true, file: { agents: [] } })
  })

  it('o corpo do Importar valida cada agente com o caminho items[i].agent', () => {
    const parsed = routineImportBodySchema.safeParse({ total: 1, items: [{ key: 0, name: 'Garimpeiro 2', agent: { name: 'Garimpeiro', engine: 'opex', objective: 'x' } }] })
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toContain('items.0.agent.opex.provider')
  })
})

describe('planImportNames (D2)', () => {
  it('novo, já existe (sem diferenciar maiúsculas e acentos, inclusive arquivado) e repetido no arquivo, com o próximo número livre', () => {
    const taken = [routineNameKey('Garimpéiro'), routineNameKey('Garimpeiro 2')]
    expect(planImportNames(['Leitor', 'garimpeiro', 'Leitor', 'GARIMPEIRO'], taken)).toEqual([
      { status: 'new', finalName: 'Leitor' },
      { status: 'exists', finalName: 'garimpeiro 3' },
      { status: 'repeated', finalName: 'Leitor 2' },
      { status: 'repeated', finalName: 'GARIMPEIRO 4' },
    ])
  })

  it('não depende da seleção: o mesmo arquivo dá sempre os mesmos nomes, e um nome livre que um anterior tomou ganha número', () => {
    const names = ['Garimpeiro', 'Garimpeiro', 'Garimpeiro 2']
    const first = planImportNames(names, [])
    expect(planImportNames(names, [])).toEqual(first)
    expect(first.map((item) => item.finalName)).toEqual(['Garimpeiro', 'Garimpeiro 2', 'Garimpeiro 3'])
    expect(first[2]!.status).toBe('new')
  })
})

describe('importChanges e summarizeRoutineImport', () => {
  const base = fileAgentToInput(toFileAgent(source, [], new Map([['000000000000000000000aaa', 'browser']])))

  it('igual ao existente = sem diferenças; cada bloco diferente vira um rótulo (nunca valores)', () => {
    expect(importChanges(base, structuredClone(base))).toEqual([])
    const changed = { ...base, instructions: 'outra', opex: { ...base.opex, model: 'outro', enabledSkills: [] }, triggers: [] }
    expect(importChanges(base, changed)).toEqual(['instruções', 'modelo', 'skills', 'gatilhos'])
  })

  it('conta por situação e só os marcados como selecionados', () => {
    const items = [
      { key: 0, status: 'new' as const },
      { key: 1, status: 'exists' as const },
      { key: 2, status: 'repeated' as const },
      { key: 3, status: 'new' as const },
    ]
    expect(summarizeRoutineImport(items, new Set([1, 3]))).toEqual({ selected: 2, new: 2, exists: 1, repeated: 1 })
  })
})
