import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Rodada do Agente Adversário: sessão nova só de leitura no worktree, veredito decidido pelo app e o
 * que a mesa faz em seguida (seguir, corrigir, aguardar, falhar) conforme a configuração.
 */

const mocks = vi.hoisted(() => ({
  settings: null as unknown,
  runTurn: vi.fn(),
  publish: vi.fn(),
  sessionCreate: vi.fn(async () => ({ id: 'adv-1' })),
  sessionRemove: vi.fn(async () => undefined),
  instructionsPut: vi.fn(async () => undefined),
  permissionReply: vi.fn(async () => undefined),
  formCancel: vi.fn(async () => undefined),
  getTask: vi.fn(),
  loadFiles: vi.fn(async () => []),
  listAttachments: vi.fn(async () => [] as { name: string }[]),
  mcpAdd: vi.fn(async (): Promise<unknown> => Promise.reject(Object.assign(new Error('Location not found: /repo/worktrees/opx-1'), { _tag: 'LocationNotFoundError' }))),
  memories: vi.fn(async () => ({ block: '- Validação X é intencional', source: 'live', cachedAt: null, counts: { full: 1, titles: 0, overflow: 0 }, reason: null })),
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/local-user', () => ({ getLocalUser: () => ({ id: 'local', name: 'Eu' }), LOCAL_USER_ID: 'local' }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/adversarial-agent/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { AdversarialReview: memoryModel(), adversarialDb: vi.fn(async () => undefined) }
})
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({
  getOpencodeClient: async () => ({
    session: { create: mocks.sessionCreate, remove: mocks.sessionRemove, instructions: { entry: { put: mocks.instructionsPut } }, form: { cancel: mocks.formCancel } },
    permission: { reply: mocks.permissionReply },
    mcp: { list: async () => ({ data: [] }), add: mocks.mcpAdd, remove: async () => undefined },
  }),
}))
// MCP "Memória própria" real (OPE-115): só a URL pública e o segredo derivado são dublês.
vi.mock('@/lib/crypto/secretBox', () => ({ deriveSubkey: () => Buffer.from('segredo-de-teste') }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({ opexPublicUrl: 'http://opex:3100' }) }))
vi.mock('@/lib/ai/opencode-run', () => ({ runAgentTurn: mocks.runTurn }))
vi.mock('@/features/agentic/server/hub', () => ({ publishWorkbenchEvent: mocks.publish, flushWorkbenchEvents: vi.fn(async () => undefined) }))
vi.mock('@/features/tasks/server/service', () => ({ getTask: mocks.getTask }))
vi.mock('@/features/adversarial-agent/server/settings', () => ({ loadAdversarialSettings: async () => ({ settings: mocks.settings }) }))
vi.mock('@/features/ai/server/agent-memory-context', () => ({ adversarialMemoryContext: mocks.memories }))
vi.mock('@/features/ai/server/self-memory/settings', async () => (await import('../../helpers/memory-context')).selfMemorySettingsModule())
vi.mock('@/features/ai/server/settings', () => ({ loadTaskTagsSettings: async () => ({ settings: { taxonomy: [{ id: 'relatorios', label: 'Relatórios' }] } }) }))
vi.mock('@/features/adversarial-agent/server/attachments', () => ({ loadPromptFiles: mocks.loadFiles, listTaskAttachments: mocks.listAttachments }))

import { AdversarialReview } from '@/features/adversarial-agent/server/models'
import { selfMemoryEnabled } from '@/features/ai/server/self-memory/settings'
import { hasSavedReview, runAdversaryRound, type AdversaryRoundInput } from '@/features/adversarial-agent/server/review'
import { DEFAULT_ADVERSARIAL_SETTINGS, type AdversarialSettings } from '@/features/adversarial-agent/schemas'

const reviews = AdversarialReview as unknown as { docs: Record<string, unknown>[] }

const input = (overrides: Partial<AdversaryRoundInput> = {}): AdversaryRoundInput => ({
  workbenchId: 'w1',
  centralId: 'c1',
  taskId: 't1',
  taskCode: 'OPX-1',
  taskTitle: 'Exportar CSV',
  worktreePath: '/repo/worktrees/opx-1',
  branch: 'feat/opx-1',
  baseBranch: 'main',
  plans: [{ version: 1, text: '# Plano', feedback: null }],
  centralInstructions: '',
  implementationText: 'Implementado.',
  signal: new AbortController().signal,
  ...overrides,
})

const finding = (overrides: Record<string, unknown> = {}) => ({ id: 'F1', severity: 'high', category: 'bug', title: 'Erro não tratado', file: 'src/a.ts', line: 3, evidence: 'await x()', scenario: 'Sem rede', suggestion: 'try/catch', inDiff: true, ...overrides })
const output = (findings: unknown[], previous: unknown[] = []) => `Revisão.\n\`\`\`json\n${JSON.stringify({ summary: 'Resumo', findings, previous })}\n\`\`\``
const succeeded = (text: string) => ({ outcome: 'succeeded', text, message: null, costUsd: 0.01, durationMs: 10 })

const use = (patch: Partial<AdversarialSettings> = {}) => {
  mocks.settings = { ...DEFAULT_ADVERSARIAL_SETTINGS, enabled: true, agent: { agent: 'plan', model: 'anthropic/opus', variant: null, fallbacks: [] }, ...patch }
}

beforeEach(() => {
  vi.clearAllMocks()
  reviews.docs.length = 0
  use()
  mocks.getTask.mockResolvedValue({ code: 'OPX-1', title: 'Exportar CSV', priority: 'medium', taskType: null, project: null, description: 'Exportar', technicalSpec: '', summary: 'Exporta CSV', tags: ['relatorios'], comments: [], history: [], timeLogs: [], attachmentsCount: 0 })
})

describe('runAdversaryRound', () => {
  it('sem bloqueio: segue; sessão nova só leitura no worktree, excluída no fim', async () => {
    mocks.runTurn.mockResolvedValue(succeeded(output([finding({ severity: 'low' })])))
    const outcome = await runAdversaryRound(input())
    expect(outcome).toMatchObject({ kind: 'proceed', level: 'success' })
    expect(mocks.sessionCreate).toHaveBeenCalledWith(expect.objectContaining({ location: { directory: '/repo/worktrees/opx-1' }, permissions: expect.arrayContaining([{ action: 'edit', resource: '*', effect: 'deny' }]) }))
    expect(mocks.instructionsPut).toHaveBeenCalledWith(expect.objectContaining({ sessionID: 'adv-1', value: expect.stringContaining('Validação X é intencional') }))
    expect(mocks.memories).toHaveBeenCalled()
    expect(mocks.sessionCreate).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ app: 'opex', kind: 'adversarial-review' }) }))
    const [, request] = mocks.runTurn.mock.calls[0]!
    expect(request).toMatchObject({ id: 'w1', sessionId: 'adv-1', agent: { model: 'anthropic/opus' }, consumption: { origin: 'adversarial-agent' } })
    expect(request.text).toContain('git -C /repo/worktrees/opx-1 diff origin/main...HEAD')
    expect(mocks.sessionRemove).toHaveBeenCalledWith({ sessionID: 'adv-1' }, expect.anything())
    expect(reviews.docs[0]).toMatchObject({ cycle: 1, round: 1, state: 'done', decision: 'approved', sessionId: null })
    expect(mocks.publish).toHaveBeenCalledWith('w1', expect.objectContaining({ type: 'adversarial-verdict', round: 1, outcome: 'Aprovado' }))
  })

  it('OPE-181: limite do provedor no principal: troca para o fallback no mesmo turno, avisa e conclui com o veredito', async () => {
    use({ agent: { agent: 'plan', model: 'anthropic/sonnet', variant: null, fallbacks: [{ model: 'deepseek/flash', variant: null }] } })
    mocks.runTurn
      .mockResolvedValueOnce({ outcome: 'failed', text: '', message: 'Limite de uso do provedor em anthropic/sonnet (provider.rate-limit: rate limit)', costUsd: 0, durationMs: 3, failure: 'model', limited: true })
      .mockResolvedValueOnce(succeeded(output([finding({ severity: 'low' })])))
    const outcome = await runAdversaryRound(input())
    expect(outcome).toMatchObject({ kind: 'proceed', level: 'success' })
    expect(mocks.runTurn).toHaveBeenCalledTimes(2)
    const [first, second] = mocks.runTurn.mock.calls.map((call) => call[1])
    // A desistência do retry-after vai explícita no pedido do turno.
    expect(first).toMatchObject({ agent: { model: 'anthropic/sonnet' }, providerLimit: { maxWaitMs: 60_000, maxAttempts: 3 } })
    expect(second).toMatchObject({ agent: { agent: 'plan', model: 'deepseek/flash' } })
    expect(second.text).toContain('Limite de uso do provedor')
    expect(mocks.publish).toHaveBeenCalledWith('w1', expect.objectContaining({ type: 'notice', level: 'warn', message: expect.stringContaining('continuando com deepseek/flash — fallback 1 de 1') }))
    expect(reviews.docs[0]).toMatchObject({ state: 'done', decision: 'approved' })
  })

  it('OPE-187: com a troca da mesa, o turno usa o modelo e a variante trocados, mantendo agente e fallbacks da aba', async () => {
    use({ agent: { agent: 'plan', model: 'anthropic/sonnet', variant: 'high', fallbacks: [{ model: 'deepseek/flash', variant: null }] } })
    mocks.runTurn
      .mockResolvedValueOnce({ outcome: 'failed', text: '', message: 'Limite de uso do provedor em openai/gpt-5 (provider.rate-limit: rate limit)', costUsd: 0, durationMs: 3, failure: 'model', limited: true })
      .mockResolvedValueOnce(succeeded(output([finding({ severity: 'low' })])))
    await runAdversaryRound(input({ modelOverride: { model: 'openai/gpt-5', variant: 'low' } }))
    const [first, second] = mocks.runTurn.mock.calls.map((call) => call[1])
    expect(first.agent).toMatchObject({ agent: 'plan', model: 'openai/gpt-5', variant: 'low' })
    expect(second.agent).toMatchObject({ agent: 'plan', model: 'deepseek/flash' })
  })

  it('OPE-187: sem troca na mesa, o turno usa o modelo da aba do Agente Adversário', async () => {
    use({ agent: { agent: 'plan', model: 'anthropic/sonnet', variant: 'high', fallbacks: [] } })
    mocks.runTurn.mockResolvedValue(succeeded(output([finding({ severity: 'low' })])))
    await runAdversaryRound(input({ modelOverride: null }))
    expect(mocks.runTurn.mock.calls[0]![1].agent).toMatchObject({ agent: 'plan', model: 'anthropic/sonnet', variant: 'high' })
  })

  it('OPE-181: limite sem fallback: a rodada falha com o motivo real, não como interrompida', async () => {
    mocks.runTurn.mockResolvedValue({ outcome: 'failed', text: '', message: 'Limite de uso do provedor em anthropic/opus (provider.rate-limit: rate limit)', costUsd: 0, durationMs: 3, failure: 'model', limited: true })
    const outcome = await runAdversaryRound(input())
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(outcome.kind).toBe('failed')
    expect(outcome.message).toContain('Limite de uso do provedor em anthropic/opus')
    expect(outcome.message).toContain('Nenhum modelo de fallback configurado')
    expect(reviews.docs[0]).toMatchObject({ state: 'failed' })
  })

  it('OPE-115: worktree inexistente no host: o MCP de memórias não é registrado e a instrução de memória própria não é anunciada', async () => {
    vi.mocked(selfMemoryEnabled).mockResolvedValue(true)
    mocks.runTurn.mockResolvedValue(succeeded(output([])))
    await runAdversaryRound(input())
    expect(mocks.mcpAdd).toHaveBeenCalledWith(expect.objectContaining({ location: { directory: '/repo/worktrees/opx-1' } }))
    const value = (mocks.instructionsPut.mock.calls[0] as unknown as [{ value: string }])[0].value
    expect(value).not.toContain('opex_memorias_')
    vi.mocked(selfMemoryEnabled).mockResolvedValue(false)
  })

  it('bloqueio com correção automática devolve o pedido de correção ao implementador', async () => {
    mocks.runTurn.mockResolvedValue(succeeded(output([finding()])))
    const outcome = await runAdversaryRound(input())
    expect(outcome.kind).toBe('fix')
    expect(outcome.kind === 'fix' && outcome.text).toContain('### F1 · Alto · Erro não tratado')
    expect(reviews.docs[0]).toMatchObject({ decision: 'fix-auto' })
  })

  it('rodada seguinte: mesmo ciclo, recebe os achados anteriores e as contestações do implementador', async () => {
    mocks.runTurn.mockResolvedValueOnce(succeeded(output([finding()])))
    await runAdversaryRound(input())
    mocks.runTurn.mockResolvedValueOnce(succeeded(output([], [{ id: 'F1', status: 'dispute-accepted' }])))
    const outcome = await runAdversaryRound(input({ implementationText: 'Não alterei.\n```json\n{"disputes":[{"id":"F1","reason":"Já tratado no caller"}]}\n```' }))
    expect(outcome.kind).toBe('proceed')
    const second = reviews.docs.find((doc) => doc.round === 2)!
    expect(second).toMatchObject({ cycle: 1, disputes: [{ id: 'F1', reason: 'Já tratado no caller' }], decision: 'approved' })
    const [, request] = mocks.runTurn.mock.calls[1]!
    expect(request.text).toContain('Rodada 2 (depois de uma correção)')
    expect(request.text).toContain('Já tratado no caller')
  })

  it('com confirmação, aguarda o usuário', async () => {
    use({ correction: 'confirm' })
    mocks.runTurn.mockResolvedValue(succeeded(output([finding()])))
    expect((await runAdversaryRound(input())).kind).toBe('blocked')
    expect(reviews.docs[0]).toMatchObject({ decision: 'awaiting', limitReached: false })
  })

  it('falha: pausa por padrão; com "seguir com aviso", segue', async () => {
    mocks.runTurn.mockResolvedValue({ outcome: 'failed', text: '', message: 'tempo esgotado', costUsd: 0, durationMs: 1 })
    expect(await runAdversaryRound(input())).toMatchObject({ kind: 'failed' })
    expect(reviews.docs[0]).toMatchObject({ state: 'failed', decision: 'failed', error: 'tempo esgotado' })

    use({ onFailure: 'continue' })
    mocks.runTurn.mockResolvedValue(succeeded('Sem bloco JSON'))
    expect(await runAdversaryRound(input())).toMatchObject({ kind: 'proceed', level: 'warn' })
    expect(reviews.docs.at(-1)).toMatchObject({ decision: 'proceeded-failure' })
  })

  it('pedidos de permissão: escrita é negada na hora, leitura aprovada; perguntas são canceladas', async () => {
    mocks.runTurn.mockImplementation(async (_client: unknown, _request: unknown, hooks: { onPermission: (p: unknown) => Promise<void>; onForm: (f: unknown) => Promise<void> }) => {
      await hooks.onPermission({ id: 'p1', action: 'bash', resources: ['pnpm test'], message: null })
      await hooks.onPermission({ id: 'p2', action: 'bash', resources: ['git diff HEAD'], message: null })
      await hooks.onForm({ id: 'f1', title: 'Rodo os testes?', fields: [] })
      return succeeded(output([]))
    })
    await runAdversaryRound(input())
    expect(mocks.permissionReply).toHaveBeenCalledWith(expect.objectContaining({ requestID: 'p1', decision: 'reject' }))
    expect(mocks.permissionReply).toHaveBeenCalledWith(expect.objectContaining({ requestID: 'p2', decision: 'once' }))
    expect(mocks.formCancel).toHaveBeenCalledWith({ sessionID: 'adv-1', formID: 'f1' })
  })

  it('anexos como arquivo vão junto da mensagem (a lista vem dos anexos da tarefa)', async () => {
    use({ context: { ...DEFAULT_ADVERSARIAL_SETTINGS.context, task: { ...DEFAULT_ADVERSARIAL_SETTINGS.context.task, attachments: 'files' } } })
    mocks.listAttachments.mockResolvedValue([{ name: 'modelo.csv' }, { name: 'grande.zip' }])
    mocks.loadFiles.mockResolvedValue([{ name: 'modelo.csv', uri: 'data:text/csv;base64,YQ==' }] as never)
    mocks.runTurn.mockResolvedValue(succeeded(output([])))
    await runAdversaryRound(input())
    expect(mocks.loadFiles).toHaveBeenCalledWith([{ name: 'modelo.csv' }, { name: 'grande.zip' }], expect.anything())
    const [, request] = mocks.runTurn.mock.calls[0]!
    expect(request.files).toEqual([{ name: 'modelo.csv', uri: 'data:text/csv;base64,YQ==' }])
    expect(request.text).toContain('📎 modelo.csv')
    expect(request.text).toContain('- grande.zip')
  })

  it('resumo e tags: as tags vão com o rótulo da taxonomia', async () => {
    use({ context: { ...DEFAULT_ADVERSARIAL_SETTINGS.context, task: { ...DEFAULT_ADVERSARIAL_SETTINGS.context.task, insights: true } } })
    mocks.runTurn.mockResolvedValue(succeeded(output([])))
    await runAdversaryRound(input())
    expect(mocks.runTurn.mock.calls[0]![1].text).toContain('- Tags: Relatórios')
  })
})

describe('OPE-281: rodada que terminou antes de o Opex reiniciar', () => {
  const since = () => new Date(Date.now() - 60_000)

  it.each([
    ['aprovada', {}, [], 'proceed'],
    ['com correção automática', {}, [finding()], 'fix'],
    ['à espera do usuário', { correction: 'confirm' as const }, [finding()], 'blocked'],
  ])('%s: aplica o resultado gravado, sem outra rodada', async (_name, patch, findings, kind) => {
    use(patch)
    mocks.runTurn.mockResolvedValue(succeeded(output(findings)))
    const first = await runAdversaryRound(input())
    expect(await hasSavedReview('w1', since())).toBe(true)
    expect(await hasSavedReview('w1', new Date(Date.now() + 60_000))).toBe(false)
    const again = await runAdversaryRound(input({ resumeSince: since() }))
    expect(again).toEqual(first)
    expect(again.kind).toBe(kind)
    expect(mocks.runTurn).toHaveBeenCalledTimes(1)
    expect(reviews.docs).toHaveLength(1)
  })

  it('rodada de uma etapa anterior ou que falhou não é aproveitada', async () => {
    mocks.runTurn.mockResolvedValue(succeeded(output([])))
    await runAdversaryRound(input())
    await runAdversaryRound(input({ resumeSince: new Date(Date.now() + 60_000) }))
    expect(mocks.runTurn).toHaveBeenCalledTimes(2)
    reviews.docs.forEach((doc) => (doc.state = 'failed'))
    await runAdversaryRound(input({ resumeSince: since() }))
    expect(mocks.runTurn).toHaveBeenCalledTimes(3)
  })
})
