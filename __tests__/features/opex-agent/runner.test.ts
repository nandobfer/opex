import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import { memoryModel, type Doc } from '../../helpers/memory-model'

const mocks = vi.hoisted(() => ({
  parts: [] as unknown[],
  responseMessages: [] as unknown[],
  streamText: vi.fn(),
  recordAiConsumption: vi.fn(async () => {}),
  refreshSessionTitle: vi.fn(async () => {}),
  publishAppEvent: vi.fn(async () => {}),
  available: true,
  gate: null as Promise<void> | null,
  assertClientEnabled: vi.fn(async () => ({ enabled: true, disabledTools: [] })),
  assertToolAllowed: vi.fn(),
  enabledNames: vi.fn(async () => ({ names: ['list_tasks'], config: { enabled: true, disabledTools: [] } })),
  finishJobTurn: vi.fn(async () => {}),
  clientActorFor: vi.fn(),
  mcpClose: vi.fn(async () => {}),
  loadMcpTools: vi.fn(),
  ownerSkillsForTurn: vi.fn(),
  prepareModel: vi.fn(),
  stepCosts: [] as unknown[],
  refreshTitleWith: vi.fn(async () => {}),
  routineModel: vi.fn(),
  prepareRoutine: vi.fn(),
  routineClose: vi.fn(async () => {}),
  /** Ferramentas a mais no catálogo do dono (OPE-222: a que entrega PDF). */
  extraTools: [] as { name: string }[],
}))

vi.mock('ai', () => ({
  isLoopFinished: () => () => false,
  experimental_createSteering: () => ({ steer: async () => true }),
  dynamicTool: (def: unknown) => def,
  streamText: (options: unknown) => {
    mocks.streamText(options)
    return {
      fullStream: (async function* () {
        if (mocks.gate) await mocks.gate
        // Parte como função: executa a ferramenta de verdade pelo runtime do turno (OPE-222) e devolve a parte do stream.
        for (const part of mocks.parts) yield typeof part === 'function' ? await (part as (options: unknown) => Promise<unknown>)(options) : part
      })(),
      responseMessages: Promise.resolve(mocks.responseMessages),
    }
  },
}))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/stream", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({
  prepareModel: async (request: unknown) => {
    mocks.prepareModel(request)
    return { model: { id: 'modelo' }, apiKeyId: 'key_x', takeStepCost: () => mocks.stepCosts.shift() ?? null, dispose: async () => {} }
  },
  samplingOptions: () => ({}),
  describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))()) as Record<string, unknown>) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/consumption", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ recordAiConsumption: mocks.recordAiConsumption }))()) as Record<string, unknown>) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/opencode-go", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), ...((await (() => ({ opencodeGoModelInputs: async () => ['text', 'image/png'] }))()) as Record<string, unknown>) }))
vi.mock('@/lib/db', () => ({ dbConnect: async () => {}, recordAudit: async () => {}, AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: mocks.publishAppEvent, publishToChannels: vi.fn(async () => {}) }))
vi.mock('@/lib/storage/s3', () => ({
  getFileObject: vi.fn(async () => ({ body: new Blob(['png']).stream() })),
  getUploadUrl: vi.fn(),
  headFile: vi.fn(),
  copyFile: vi.fn(),
  deleteFile: vi.fn(),
  storageErrorInfo: () => ({ kind: 'unavailable', httpStatus: null, code: null }),
}))

/** Coleções em memória (com `findOneAndUpdate` devolvendo o documento anterior, como `new: false`). */
function opexModel() {
  const model = memoryModel()
  const base = model.findOneAndUpdate
  return Object.assign(model, {
    createIndexes: async () => {},
    findOneAndUpdate: (filter: Doc, update: Doc, options?: { new?: boolean }) => ({
      lean: async () => {
        const [found] = (await model.find(filter).lean()) as Doc[]
        if (!found) return null
        const before = { ...found }
        const after = await base(filter, update).lean()
        return options?.new === false ? before : after
      },
    }),
    findByIdAndUpdate: (id: string, update: Doc) => base({ _id: id }, update),
    updateMany: async (filter: Doc, update: Doc) => {
      const found = (await model.find(filter).lean()) as Doc[]
      for (const doc of found) await model.updateOne({ _id: doc._id }, update)
      return { modifiedCount: found.length }
    },
  })
}
const store = vi.hoisted(() => ({ sessions: null as unknown, messages: null as unknown, actions: null as unknown, files: null as unknown }))
vi.mock('@/lib/db/models/Opex', () => {
  store.sessions = opexModel()
  store.messages = opexModel()
  store.actions = opexModel()
  store.files = opexModel()
  return { OpexSession: store.sessions, OpexMessage: store.messages, OpexPendingAction: store.actions, OpexFile: store.files, OpexJob: opexModel() }
})
vi.mock('@/features/opex-agent/server/jobs', () => ({ finishJobTurn: mocks.finishJobTurn }))
vi.mock('@/features/auth/server/context', () => ({ clientActorFor: mocks.clientActorFor }))

const settings = {
  enabled: true,
  main: { provider: 'anthropic', model: 'claude-x', variant: null, temperature: null, maxOutputTokens: null },
  title: { provider: null, model: null, variant: null },
  instructions: 'Seja útil',
  titleInstructions: 'Título',
  disabledTools: [],
  files: { maxPerMessage: 5, maxSizeMb: 10 },
  confirmationOverrides: {},
  toolLoading: 'full' as 'full' | 'dynamic',
}
vi.mock('@/features/ai/server/agent-memory-context', async () =>
  (await import('../../helpers/memory-context')).memoryContextModule({ 'agentes/opex/global': ['Regra global'], 'agentes/opex/dono': ['Regra do dono'], 'agentes/opex/cliente': ['Regra do cliente'] }),
)
vi.mock('@/features/ai/server/self-memory/settings', async () => (await import('../../helpers/memory-context')).selfMemorySettingsModule())
vi.mock('@/features/opex-agent/server/settings', () => ({
  loadOpexSettings: async () => ({ settings, isDefault: false, updatedAt: null }),
  opexAvailability: async () => (mocks.available ? { available: true, reason: null } : { available: false, reason: 'Agente desativado' }),
}))
vi.mock('@/features/opex-agent/server/titler', () => ({ refreshSessionTitle: mocks.refreshSessionTitle, refreshSessionTitleWith: mocks.refreshTitleWith }))
vi.mock('@/features/routine-agents/server/chat/turn', () => ({ routineChatTurnModel: mocks.routineModel, prepareRoutineChatTurn: mocks.prepareRoutine }))
vi.mock('@/features/opex-agent/server/confirmations', () => ({
  requestConfirmation: vi.fn(),
  refreshConfirmations: async (parts: unknown[]) => parts,
}))
vi.mock('@/features/opex-agent/server/tools/context', () => ({ nowContext: () => ({ iso: '2026-10-19T12:00:00.000Z', local: 'segunda', timeZone: 'America/Sao_Paulo' }) }))
const fakeTool = { name: 'list_tasks', group: 'tasks', label: 'Listar tarefas', risk: 'read', description: 'd', input: { parse: (value: unknown) => value, safeParse: (value: unknown) => ({ success: true, data: value }) }, execute: async () => [] }
vi.mock('@/features/opex-agent/server/client-config', () => ({
  assertClientOpexEnabled: mocks.assertClientEnabled,
  assertClientToolAllowed: mocks.assertToolAllowed,
  enabledClientToolNamesFor: mocks.enabledNames,
}))
vi.mock('@/features/opex-agent/server/client-tools/registry', () => ({
  enabledClientOpexServerTools: () => [fakeTool],
  findOpexClientServerTool: (name: string) => (name === fakeTool.name ? fakeTool : undefined),
}))
const mcpTool = { name: 'mcp_gh_search', group: 'mcp', label: 'GitHub · search', risk: 'read', description: '[MCP GitHub] Busca', mcpServerId: 'm1', input: { parse: (value: unknown) => value, safeParse: (value: unknown) => ({ success: true, data: value }) }, execute: async () => 'ok' }
vi.mock('@/features/opex-agent/server/mcp/tools', () => ({ loadMcpTools: mocks.loadMcpTools, loadMcpToolsLazy: mocks.loadMcpTools }))
const skillTool = { name: 'load_opex_skill', group: 'opex-skills', label: 'Carregar skill', risk: 'read', description: 'Carrega', input: { parse: (value: unknown) => value, safeParse: (value: unknown) => ({ success: true, data: value }) }, execute: async () => ({ available: true }) }
vi.mock('@/features/opex-agent/server/skills/turn', () => ({ ownerSkillsForTurn: mocks.ownerSkillsForTurn }))
// Prévias de plugin com que cada turno do dono resolveu o catálogo (OPE-172).
const toolPreviews = vi.hoisted(() => [] as string[][])
vi.mock('@/features/opex-agent/server/tools/registry', () => ({
  enabledOpexTools: (_disabled: unknown, previewPlugins?: ReadonlySet<string>) => {
    toolPreviews.push([...(previewPlugins ?? [])])
    return [fakeTool, ...mocks.extraTools]
  },
  findOpexTool: (name: string) => (name === fakeTool.name ? fakeTool : mocks.extraTools.find((tool) => tool.name === name)),
  needsConfirmation: () => false,
}))

import { instructionsFor, queueFollowUp, sendJobMessage, sendMessage } from '@/features/opex-agent/server/runner'

/** Na Anthropic, as instruções vão como mensagem de sistema com a marcação do cache (OPE-267). */
const textOf = (instructions: unknown): string => (typeof instructions === 'string' ? instructions : (instructions as { content: string }).content)
import { isTurnActive, subscribeSession } from '@/features/opex-agent/server/hub'
import type { OpexStreamLine } from '@/features/opex-agent/types'

type Model = ReturnType<typeof opexModel>

// OPE-222: ferramenta que entrega PDF (envelope `arquivo` + URL assinada), executada pelo runtime real do chat.
const PDF_ID = '6af650affbe1defce0845967'
const SIGNED_URL = `https://s3.nandoburgos.dev/opex/agent-files/${PDF_ID}/cv.pdf?X-Amz-Credential=a&X-Amz-Signature=b`
const PDF_CARD = { id: PDF_ID, nome: 'cv.pdf', tamanho: 2048, paginas: 1, tipo: 'application/pdf', previaId: null }
const pdfTool = { ...fakeTool, name: 'preparar_curriculo', group: 'documents', label: 'Preparar currículo', risk: 'write', chatFiles: true, execute: async () => ({ id: PDF_ID, nome: 'cv.pdf', url: SIGNED_URL, expiraEm: '2026-11-28T18:15:00.000Z', arquivo: PDF_CARD }) }

/** Stream de um turno que chama a ferramenta de PDF: o resultado (e o histórico da SDK) é o que o runtime devolveu. */
function pdfTurnParts(): unknown[] {
  const history = mocks.responseMessages
  return [
    { type: 'tool-call', toolCallId: 'p1', toolName: pdfTool.name, input: {} },
    async (options: { tools: Record<string, { execute: (input: unknown, call: { toolCallId: string }) => Promise<unknown> }> }) => {
      const output = await options.tools[pdfTool.name]!.execute({}, { toolCallId: 'p1' })
      history.push({ role: 'tool', content: [{ type: 'tool-result', toolCallId: 'p1', toolName: pdfTool.name, output: { type: 'text', value: output } }] }, { role: 'assistant', content: 'Segue o currículo.' })
      return { type: 'tool-result', toolCallId: 'p1', toolName: pdfTool.name, output }
    },
    { type: 'text-delta', id: 'x', text: 'Segue o currículo.' },
    { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } },
  ]
}

/** O cartão vai no tool-end, fica na parte gravada e a URL assinada não fica no card nem no histórico do modelo. */
function expectPdfCard(lines: OpexStreamLine[], assistant: Doc) {
  const end = lines.find((line) => line.type === 'tool-end' && line.id === 'p1') as Extract<OpexStreamLine, { type: 'tool-end' }>
  expect(end.files).toEqual([PDF_CARD])
  expect(end.output).not.toMatch(/X-Amz|https?:/)
  const part = (assistant.parts as Doc[]).find((item) => item.id === 'p1')!
  expect(part).toMatchObject({ type: 'tool', name: 'preparar_curriculo', state: 'done', files: [PDF_CARD] })
  expect(String(part.output)).not.toMatch(/X-Amz|https?:/)
  expect(assistant.modelMessages as string).not.toMatch(/X-Amz|https?:/)
  expect(assistant.modelMessages as string).toContain('Não escreva link, URL nem caminho do arquivo')
}

const sessions = () => store.sessions as Model
const messages = () => store.messages as Model

async function newSession(): Promise<string> {
  const doc = await sessions().create({ title: 'Nova sessão', summary: '', titleSource: 'auto', status: 'idle', nextSeq: 1, messageCount: 0, lastMessageAt: new Date() })
  return String(doc._id)
}

async function runTurn(sessionId: string, text: string, fileIds: string[] = []): Promise<OpexStreamLine[]> {
  const lines: OpexStreamLine[] = []
  const ended = new Promise<void>((resolve) => {
    const unsubscribe = subscribeSession(sessionId, (line) => {
      lines.push(line)
      if (line.type === 'turn-end') {
        unsubscribe()
        resolve()
      }
    })
  })
  await sendMessage(sessionId, { text, fileIds }, 'local')
  await ended
  await vi.waitFor(() => expect(mocks.refreshSessionTitle).toHaveBeenCalled())
  return lines
}

const clientActor = { userId: 'u1', displayName: 'Ana', username: 'ana', email: null, client: { _id: 'c1', name: 'ACME' }, isAdmin: false, preview: false }

async function newClientSession(): Promise<string> {
  const doc = await sessions().create({
    title: 'Nova sessão',
    summary: '',
    titleSource: 'auto',
    status: 'idle',
    nextSeq: 1,
    messageCount: 0,
    lastMessageAt: new Date(),
    clientId: 'c1',
    userId: 'u1',
  })
  return String(doc._id)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.parts = []
  mocks.responseMessages = []
  mocks.available = true
  mocks.gate = null
  mocks.stepCosts = []
  mocks.extraTools = []
  mocks.loadMcpTools.mockResolvedValue({ tools: [], overrides: {}, notices: [], close: mocks.mcpClose })
  mocks.ownerSkillsForTurn.mockResolvedValue({ catalog: [{ name: 'revisar-pr', description: 'Use ao revisar PR' }], tools: [skillTool] })
  for (const model of [sessions(), messages(), store.files as Model]) model.docs.splice(0)
})

describe('OPE-267: revisão', () => {
  type CacheMessage = { role: string; content: unknown; providerOptions?: { anthropic?: { cacheControl?: unknown } } }
  const cacheOf = (message: unknown) => (message as CacheMessage).providerOptions?.anthropic?.cacheControl

  it('F10: na Anthropic, instruções e última mensagem de cada etapa levam o cacheControl; nas outras, nenhuma marca', async () => {
    mocks.parts = [{ type: 'text-delta', id: 'x', text: 'Oi' }, { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } }]
    await runTurn(await newSession(), 'Olá')
    const options = mocks.streamText.mock.calls[0]![0] as { instructions: unknown; prepareStep?: (step: { messages: unknown[] }) => Promise<{ messages: unknown[] }> }
    expect(cacheOf(options.instructions)).toEqual({ type: 'ephemeral' })
    const step1 = [{ role: 'user', content: 'a' }]
    const step2 = [...step1, { role: 'assistant', content: 'b' }, { role: 'tool', content: [] }]
    const marked1 = (await options.prepareStep!({ messages: step1 })).messages
    const marked2 = (await options.prepareStep!({ messages: step2 })).messages
    expect(cacheOf(marked1.at(-1))).toEqual({ type: 'ephemeral' })
    expect(cacheOf(marked2.at(-1))).toEqual({ type: 'ephemeral' })
    expect(marked2.slice(0, -1).map(cacheOf)).toEqual([undefined, undefined])
    // A marca é só do envio: as mensagens da etapa não são alteradas.
    expect(cacheOf(step2.at(-1))).toBeUndefined()

    settings.main.provider = 'openai'
    try {
      mocks.streamText.mockClear()
      await runTurn(await newSession(), 'Olá')
      const other = mocks.streamText.mock.calls[0]![0] as { instructions: unknown; prepareStep?: unknown }
      expect(typeof other.instructions).toBe('string')
      expect(other.prepareStep).toBeUndefined()
    } finally {
      settings.main.provider = 'anthropic'
    }
  })

  it('F4: pela proxy, o card ao vivo e o gravado nascem com o nome e o grupo da ferramenta real', async () => {
    settings.toolLoading = 'dynamic'
    try {
      const sessionId = await newSession()
      const proxyInput = { nome: 'list_tasks', entrada: { search: 'crm' } }
      mocks.parts = [
        { type: 'tool-input-start', id: 'p1', toolName: 'ferramenta_executar' },
        { type: 'tool-call', toolCallId: 'p1', toolName: 'ferramenta_executar', input: proxyInput },
        { type: 'tool-result', toolCallId: 'p1', toolName: 'ferramenta_executar', output: { total: 1 } },
        { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } },
      ]
      mocks.responseMessages = [{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'p1', toolName: 'ferramenta_executar', input: proxyInput }] }]
      const lines = await runTurn(sessionId, 'Tarefas do CRM')
      expect(lines.find((line) => line.type === 'turn-end')).not.toMatchObject({ error: expect.anything() })
      const starts = lines.filter((line) => line.type === 'tool-start')
      expect(starts).toEqual([expect.objectContaining({ id: 'p1', name: 'list_tasks', group: 'tasks', label: 'Listar tarefas' })])
      const assistant = messages().docs.find((doc) => doc.role === 'assistant')!
      expect((assistant.parts as Doc[])[0]).toMatchObject({ type: 'tool', id: 'p1', name: 'list_tasks', group: 'tasks' })
    } finally {
      settings.toolLoading = 'full'
    }
  })

  it('F1 (rodada 2): envelope da proxy sem nome — a entrada, o erro da SDK e o resultado de erro gravado não expõem a senha', async () => {
    settings.toolLoading = 'dynamic'
    try {
      const sessionId = await newSession()
      const envelope = { entrada: { senha: 'segredo-123' } }
      const sdkError = new Error(`Invalid input for tool ferramenta_executar: ${JSON.stringify(envelope)}`)
      mocks.parts = [
        { type: 'tool-input-start', id: 'e1', toolName: 'ferramenta_executar' },
        { type: 'tool-call', toolCallId: 'e1', toolName: 'ferramenta_executar', input: envelope },
        { type: 'tool-error', toolCallId: 'e1', toolName: 'ferramenta_executar', input: envelope, error: sdkError },
        { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } },
      ]
      mocks.responseMessages = [
        { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'e1', toolName: 'ferramenta_executar', input: envelope }] },
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'e1', toolName: 'ferramenta_executar', output: { type: 'error-text', value: sdkError.message } }] },
      ]
      const lines = await runTurn(sessionId, 'Troque a senha')
      expect(JSON.stringify(lines)).not.toContain('segredo-123')
      expect(lines.find((line) => line.type === 'tool-input')).toMatchObject({ input: '{}' })
      expect(JSON.stringify(messages().docs)).not.toContain('segredo-123')
    } finally {
      settings.toolLoading = 'full'
    }
  })

  it('F13 (rodada 3): erro da execução da ferramenta real pela proxy mantém o motivo no card e no histórico; o do envelope vira texto fixo', async () => {
    settings.toolLoading = 'dynamic'
    try {
      const reason = 'O MCP pede que o dono refaça a autorização OAuth.'
      const proxyInput = { nome: 'list_tasks', entrada: { search: 'crm' } }
      // A ferramenta real chegou a executar (passou pelo `execute` da proxy) e falhou.
      type Tools = { tools: Record<string, { execute: (input: unknown, o: { toolCallId: string }) => Promise<unknown> }> }
      mocks.parts = [
        async (options: Tools) => {
          await options.tools.ferramenta_executar!.execute(proxyInput, { toolCallId: 'x1' }).catch(() => undefined)
          return { type: 'tool-input-start', id: 'x1', toolName: 'ferramenta_executar' }
        },
        { type: 'tool-call', toolCallId: 'x1', toolName: 'ferramenta_executar', input: proxyInput },
        { type: 'tool-error', toolCallId: 'x1', toolName: 'ferramenta_executar', input: proxyInput, error: new Error(reason) },
        { type: 'tool-input-start', id: 'x2', toolName: 'ferramenta_executar' },
        { type: 'tool-call', toolCallId: 'x2', toolName: 'ferramenta_executar', input: { entrada: {} } },
        { type: 'tool-error', toolCallId: 'x2', toolName: 'ferramenta_executar', input: { entrada: {} }, error: Object.assign(new Error('Invalid input: {"entrada":{}}'), { name: 'AI_InvalidToolInputError' }) },
        { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } },
      ]
      mocks.responseMessages = [
        { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'x1', toolName: 'ferramenta_executar', input: proxyInput }, { type: 'tool-call', toolCallId: 'x2', toolName: 'ferramenta_executar', input: { entrada: {} } }] },
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'x1', toolName: 'ferramenta_executar', output: { type: 'error-text', value: reason } }, { type: 'tool-result', toolCallId: 'x2', toolName: 'ferramenta_executar', output: { type: 'error-text', value: 'Invalid input: {"entrada":{}}' } }] },
      ]
      const lines = await runTurn(await newSession(), 'Tarefas')
      const ends = lines.filter((line) => line.type === 'tool-end') as { id: string; error?: string }[]
      expect(ends.find((line) => line.id === 'x1')!.error).toBe(reason)
      expect(ends.find((line) => line.id === 'x2')!.error).not.toContain('Invalid input')
      const saved = JSON.stringify(messages().docs)
      expect(saved).toContain('refaça a autorização OAuth')
      expect(saved).not.toContain('Invalid input')
    } finally {
      settings.toolLoading = 'full'
    }
  })
})

describe('runner do Agente Opex', () => {
  it('roda o turno: texto e ferramenta ao vivo, grava a resposta com o histórico da AI SDK e mede o consumo', async () => {
    const sessionId = await newSession()
    mocks.parts = [
      { type: 'tool-call', toolCallId: 't1', toolName: 'list_tasks', input: { search: 'crm' } },
      { type: 'tool-result', toolCallId: 't1', toolName: 'list_tasks', output: { total: 2 } },
      { type: 'text-delta', id: 'x', text: 'Achei ' },
      { type: 'text-delta', id: 'x', text: '2 tarefas.' },
      { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 50, outputTokens: 10, totalTokens: 60 } },
    ]
    mocks.responseMessages = [{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 't1', toolName: 'list_tasks', input: { search: 'crm' } }] }, { role: 'tool', content: [] }, { role: 'assistant', content: 'Achei 2 tarefas.' }]

    const lines = await runTurn(sessionId, 'Quais tarefas do CRM?')

    expect(lines.map((line) => line.type)).toEqual(['turn-start', 'tool-start', 'tool-input', 'tool-end', 'text-delta', 'text-delta', 'turn-end'])
    const options = mocks.streamText.mock.calls[0]![0] as { messages: unknown[]; instructions: string; tools: Record<string, unknown> }
    expect(options.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Quais tarefas do CRM?' }, { type: 'text', text: '(Contexto do turno: agora é segunda (America/Sao_Paulo; 2026-10-19T12:00:00.000Z).)' }] }])
    expect(textOf(options.instructions)).toContain('Seja útil')
    // OPE-153: skills ligadas no contexto (nome + descrição) e a ferramenta do turno para carregar o corpo.
    expect(textOf(options.instructions)).toContain('## Skills disponíveis')
    expect(textOf(options.instructions)).toContain('- revisar-pr: Use ao revisar PR')
    expect(Object.keys(options.tools)).toContain('load_opex_skill')
    expect(textOf(options.instructions)).not.toContain('America/Sao_Paulo')
    // Memórias do dono: globais + do dono, nunca as do cliente.
    expect(textOf(options.instructions)).toContain('## Memórias e instruções permanentes')
    expect(textOf(options.instructions)).toContain('- Regra global')
    expect(textOf(options.instructions)).toContain('- Regra do dono')
    expect(textOf(options.instructions)).not.toContain('Regra do cliente')
    expect(Object.keys(options.tools)).toEqual(['list_tasks', 'get_hints', 'get_memory', 'search_memories', 'load_opex_skill'])

    const assistant = messages().docs.find((doc) => doc.role === 'assistant')!
    expect(assistant).toMatchObject({ status: 'complete', text: 'Achei 2 tarefas.', model: 'anthropic/claude-x' })
    expect(JSON.parse(assistant.modelMessages as string)).toEqual(mocks.responseMessages)
    expect(assistant.parts).toEqual([
      expect.objectContaining({ type: 'tool', id: 't1', name: 'list_tasks', label: 'Listar tarefas', state: 'done' }),
      { type: 'text', text: 'Achei 2 tarefas.' },
    ])
    expect(sessions().docs[0]).toMatchObject({ status: 'idle', lastError: null })
    expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ origin: 'opex-agent', subject: sessionId, totalTokens: 60, costUsd: null, apiKeyId: 'key_x' }))
    // OPE-205: sem detalhes no `totalUsage`, os tokens de cache e de raciocínio ficam null (não informado), nunca 0.
    expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ tokenDetails: { noCache: null, cacheRead: null, cacheWrite: null, output: 10, reasoning: null } }))
    expect(mocks.refreshSessionTitle).toHaveBeenCalledWith(sessionId, settings, { userText: 'Quais tarefas do CRM?', assistantText: 'Achei 2 tarefas.', tools: ['Listar tarefas'] }, { kind: 'owner' })
    expect(isTurnActive(sessionId)).toBe(false)
  })

  it('OPE-222: ferramenta que entrega PDF vira cartão no tool-end e na resposta gravada, sem a URL assinada', async () => {
    mocks.extraTools = [pdfTool]
    const sessionId = await newSession()
    mocks.parts = pdfTurnParts()
    const lines = await runTurn(sessionId, 'Me envie o currículo da vaga X')
    expectPdfCard(lines, messages().docs.find((doc) => doc.role === 'assistant')!)
  })

  it('grava os tokens de cache e de raciocínio do turno quando o provedor informa (OPE-205)', async () => {
    const sessionId = await newSession()
    mocks.parts = [
      { type: 'text-delta', id: 'x', text: 'Ok.' },
      {
        type: 'finish',
        finishReason: 'stop',
        totalUsage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, inputTokenDetails: { noCacheTokens: 30, cacheReadTokens: 60, cacheWriteTokens: 10 }, outputTokenDetails: { textTokens: 15, reasoningTokens: 5 } },
      },
    ]
    await runTurn(sessionId, 'Oi')
    expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ tokenDetails: { noCache: 30, cacheRead: 60, cacheWrite: 10, output: 20, reasoning: 5 } }))
  })

  it('OpenCode Go: sessão estável da conversa e consumo com o custo e o billing somados dos passos (OPE-154)', async () => {
    const main = { ...settings.main }
    Object.assign(settings.main, { provider: 'opencode-go', model: 'deepseek-v4.1-flash' })
    try {
      const sessionId = await newSession()
      mocks.stepCosts = [
        { costUsd: 0.0001, billing: { source: 'go', allowanceUsd: 0.0001, listCostUsd: 0.0002 } },
        { costUsd: 0.00005, billing: { source: 'go', allowanceUsd: 0.00005, listCostUsd: 0.0001 } },
      ]
      mocks.parts = [
        { type: 'finish-step', providerMetadata: {} },
        { type: 'text-delta', id: 'x', text: 'ok' },
        { type: 'finish-step', providerMetadata: {} },
        { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 40, outputTokens: 5, totalTokens: 45 } },
      ]
      mocks.responseMessages = [{ role: 'assistant', content: 'ok' }]
      await runTurn(sessionId, 'Oi')
      expect(mocks.prepareModel).toHaveBeenCalledWith(expect.objectContaining({ provider: 'opencode-go', model: 'deepseek-v4.1-flash', session: `opex-agent-${sessionId}` }))
      const [recorded] = mocks.recordAiConsumption.mock.calls[0] as unknown as [{ costUsd: number; billing: { source: string; allowanceUsd: number; listCostUsd: number } }]
      expect(recorded).toMatchObject({ provider: 'opencode-go', model: 'deepseek-v4.1-flash', origin: 'opex-agent', totalTokens: 45, billing: { source: 'go' } })
      expect(recorded.costUsd).toBeCloseTo(0.00015, 10)
      expect(recorded.billing.allowanceUsd).toBeCloseTo(0.00015, 10)
      expect(recorded.billing.listCostUsd).toBeCloseTo(0.0003, 10)
    } finally {
      Object.assign(settings.main, main)
    }
  })

  it('o próximo turno reenvia o histórico gravado (pedido + resposta) antes da nova mensagem', async () => {
    const sessionId = await newSession()
    mocks.parts = [{ type: 'text-delta', id: 'x', text: 'Oi!' }, { type: 'finish', finishReason: 'stop', totalUsage: {} }]
    mocks.responseMessages = [{ role: 'assistant', content: 'Oi!' }]
    await runTurn(sessionId, 'Olá')
    mocks.refreshSessionTitle.mockClear()
    await runTurn(sessionId, 'Tudo bem?')
    const options = mocks.streamText.mock.calls[1]![0] as { messages: unknown[] }
    // OPE-267 (D9): o pedido volta exatamente como foi enviado, com o contexto do turno dele (prefixo estável do cache).
    expect(options.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Olá' }, { type: 'text', text: '(Contexto do turno: agora é segunda (America/Sao_Paulo; 2026-10-19T12:00:00.000Z).)' }] },
      { role: 'assistant', content: 'Oi!' },
      { role: 'user', content: [{ type: 'text', text: 'Tudo bem?' }, { type: 'text', text: '(Contexto do turno: agora é segunda (America/Sao_Paulo; 2026-10-19T12:00:00.000Z).)' }] },
    ])
  })

  it('regressão: o próximo turno não reenvia o raciocínio assinado e mantém o prompt de sistema igual', async () => {
    const sessionId = await newSession()
    mocks.parts = [{ type: 'text-delta', id: 'x', text: 'Criei.' }, { type: 'finish', finishReason: 'stop', totalUsage: {} }]
    mocks.responseMessages = [
      { role: 'assistant', content: [{ type: 'reasoning', text: 'pensando', providerOptions: { anthropic: { signature: 'assinatura' } } }, { type: 'tool-call', toolCallId: 't1', toolName: 'list_tasks', input: {} }] },
      { role: 'tool', content: [] },
      { role: 'assistant', content: [{ type: 'reasoning', text: 'só pensei' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Criei.' }] },
    ]
    await runTurn(sessionId, 'Crie a prévia')
    mocks.refreshSessionTitle.mockClear()
    await runTurn(sessionId, 'Mais detalhes')
    const [first, second] = mocks.streamText.mock.calls.map((call) => call[0] as { messages: unknown[]; instructions: string })
    expect(second!.instructions).toEqual(first!.instructions)
    expect(JSON.stringify(second!.messages)).not.toContain('reasoning')
    expect(second!.messages.slice(1, 4)).toEqual([
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 't1', toolName: 'list_tasks', input: {} }] },
      { role: 'tool', content: [] },
      { role: 'assistant', content: [{ type: 'text', text: 'Criei.' }] },
    ])
  })

  it('falha do provedor: mensagem com erro, sessão em erro e histórico de reserva que mantém a alternância', async () => {
    const sessionId = await newSession()
    mocks.parts = [{ type: 'text-delta', id: 'x', text: 'Vou ver' }, { type: 'error', error: new Error('Credencial recusada') }]
    await runTurn(sessionId, 'Faça algo')
    const assistant = messages().docs.find((doc) => doc.role === 'assistant')!
    expect(assistant).toMatchObject({ status: 'error', error: 'Credencial recusada' })
    expect(JSON.parse(assistant.modelMessages as string)).toEqual([{ role: 'assistant', content: expect.stringContaining('A resposta falhou: Credencial recusada') }])
    expect(sessions().docs[0]).toMatchObject({ status: 'error', lastError: 'Credencial recusada' })
  })

  it('arquivos da mensagem: histórico guarda o marcador, o modelo recebe a imagem baixada do S3 e o título cita o arquivo', async () => {
    const sessionId = await newSession()
    const file = await (store.files as Model).create({ sessionId: new Types.ObjectId(sessionId), messageId: null, pending: true, ready: true, name: 'print.png', mediaType: 'image/png', size: 3, key: 'opex/s/f/print.png', uploadKey: 'opex/tmp/f/print.png' })
    mocks.parts = [{ type: 'text-delta', id: 'x', text: 'Vi o print.' }, { type: 'finish', finishReason: 'stop', totalUsage: {} }]
    mocks.responseMessages = [{ role: 'assistant', content: 'Vi o print.' }]

    await runTurn(sessionId, 'Olha o erro', [String(file._id)])

    const user = messages().docs.find((doc) => doc.role === 'user')!
    expect(user.files).toEqual([{ id: String(file._id), name: 'print.png', mediaType: 'image/png', size: 3 }])
    expect(JSON.parse(user.modelMessages as string)).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Olha o erro' }, { type: 'opex-file', fileId: String(file._id), weight: 8000 }] }])
    const sent = (mocks.streamText.mock.calls[0]![0] as { messages: { content: { type: string }[] }[] }).messages[0]!
    expect(sent.content.map((part) => part.type)).toEqual(['text', 'text', 'image', 'text'])
    expect((store.files as Model).docs[0]).toMatchObject({ pending: false })
    expect(mocks.refreshSessionTitle).toHaveBeenCalledWith(sessionId, settings, expect.objectContaining({ userText: 'Olha o erro\n(arquivos: print.png)' }), { kind: 'owner' })
  })

  it('arquivo inválido recusa a mensagem e libera a sessão', async () => {
    const sessionId = await newSession()
    await expect(sendMessage(sessionId, { text: 'Oi', fileIds: ['f'.repeat(24)] }, 'local')).rejects.toMatchObject({ code: 'OPEX_FILE_NOT_FOUND' })
    expect(sessions().docs[0]).toMatchObject({ status: 'idle', nextSeq: 1, messageCount: 0 })
    expect(messages().docs).toHaveLength(0)
    expect(isTurnActive(sessionId)).toBe(false)
  })

  it('agente indisponível responde 409 sem gravar nada', async () => {
    const sessionId = await newSession()
    mocks.available = false
    await expect(sendMessage(sessionId, { text: 'Oi' }, 'local')).rejects.toMatchObject({ status: 409, message: 'Agente desativado' })
    expect(messages().docs).toHaveLength(0)
  })

  it('OPE-280: mensagem com o agente respondendo é aceita e, se o turno acaba sem recebê-la, abre o turno seguinte uma vez só', async () => {
    const sessionId = await newSession()
    let release: () => void = () => {}
    // Turno que só termina quando liberado.
    mocks.gate = new Promise<void>((resolve) => (release = resolve))
    mocks.parts = [{ type: 'finish', finishReason: 'stop', totalUsage: {} }]
    await sendMessage(sessionId, { text: 'Primeira' }, 'local')
    const second = await sendMessage(sessionId, { text: 'Segunda' }, 'local')
    expect(second.steer).toMatchObject({ state: 'pending' })
    release()
    await vi.waitFor(() => expect(messages().docs.filter((doc) => doc.role === 'assistant')).toHaveLength(2))
    await vi.waitFor(() => expect(isTurnActive(sessionId)).toBe(false))
    await vi.waitFor(() => expect(mocks.refreshSessionTitle).toHaveBeenCalledTimes(2))
    expect(mocks.streamText).toHaveBeenCalledTimes(2)
    expect(messages().docs.find((doc) => String(doc._id) === second.id)).toMatchObject({ steer: { state: 'turn' } })
  })
})

describe('runner com MCPs', () => {
  it('soma as ferramentas dos MCPs, mostra o card com o rótulo do MCP, avisa o MCP indisponível e fecha as conexões no fim', async () => {
    mocks.loadMcpTools.mockResolvedValue({ tools: [mcpTool], overrides: { mcp_gh_search: true }, notices: ['MCP "Jira" indisponível neste turno (timeout).'], close: mocks.mcpClose })
    const sessionId = await newSession()
    mocks.parts = [
      { type: 'tool-call', toolCallId: 't1', toolName: 'mcp_gh_search', input: { q: 'bug' } },
      { type: 'tool-result', toolCallId: 't1', toolName: 'mcp_gh_search', output: 'ok' },
      { type: 'finish', finishReason: 'stop', totalUsage: {} },
    ]
    const lines = await runTurn(sessionId, 'Busque bugs')
    const options = mocks.streamText.mock.calls[0]![0] as { messages: { content: { text: string }[] }[]; tools: Record<string, unknown> }
    expect(Object.keys(options.tools)).toEqual(['list_tasks', 'get_hints', 'get_memory', 'search_memories', 'load_opex_skill', 'mcp_gh_search'])
    expect(options.messages[0]!.content.at(-1)!.text).toContain('MCP "Jira" indisponível')
    expect(lines.find((line) => line.type === 'tool-start')).toMatchObject({ name: 'mcp_gh_search', group: 'mcp', label: 'GitHub · search' })
    expect(mocks.loadMcpTools).toHaveBeenCalledWith({ kind: 'owner' }, expect.anything())
    expect(mocks.mcpClose).toHaveBeenCalledTimes(1)
  })

  it('fecha as conexões dos MCPs mesmo quando o turno falha', async () => {
    const sessionId = await newSession()
    mocks.parts = [{ type: 'error', error: new Error('provedor caiu') }]
    await runTurn(sessionId, 'Oi')
    expect(messages().docs.find((doc) => doc.role === 'assistant')).toMatchObject({ status: 'error' })
    expect(mocks.mcpClose).toHaveBeenCalledTimes(1)
  })
})

describe('runner no portal do cliente', () => {
  it('usa o catálogo do cliente, as instruções do portal e a origem de consumo própria', async () => {
    mocks.assertToolAllowed.mockResolvedValue(clientActor)
    const sessionId = await newClientSession()
    mocks.parts = [
      { type: 'text-delta', id: 'x', text: 'Olá!' },
      { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } },
    ]
    mocks.responseMessages = [{ role: 'assistant', content: 'Olá!' }]
    const lines: unknown[] = []
    const ended = new Promise<void>((resolve) => {
      const unsubscribe = subscribeSession(sessionId, (line) => {
        lines.push(line)
        if (line.type === 'turn-end') {
          unsubscribe()
          resolve()
        }
      })
    })
    await sendMessage(sessionId, { text: 'Quais tarefas?' }, 'u1', { kind: 'client', actor: clientActor as never })
    await ended

    expect(mocks.assertClientEnabled).toHaveBeenCalledWith(clientActor)
    expect(mocks.enabledNames).toHaveBeenCalledWith(clientActor)
    const options = mocks.streamText.mock.calls[0]![0] as { instructions: string; tools: Record<string, unknown> }
    expect(textOf(options.instructions)).toContain('portal do cliente')
    // OPE-153 (D4): o portal não recebe skills.
    expect(mocks.ownerSkillsForTurn).not.toHaveBeenCalled()
    expect(textOf(options.instructions)).not.toContain('Skills disponíveis')
    expect(Object.keys(options.tools)).not.toContain('load_opex_skill')
    expect(textOf(options.instructions)).toContain('ACME')
    // Memórias do portal: globais + do cliente, nunca as do dono.
    expect(textOf(options.instructions)).toContain('- Regra global')
    expect(textOf(options.instructions)).toContain('- Regra do cliente')
    expect(textOf(options.instructions)).not.toContain('Regra do dono')
    expect(options.tools).toHaveProperty('list_tasks')
    await vi.waitFor(() => expect(mocks.refreshSessionTitle).toHaveBeenCalled())
    expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ origin: 'opex-client-agent' }))
  })

  it('agente desativado para o cliente recusa o turno', async () => {
    mocks.assertClientEnabled.mockRejectedValueOnce(Object.assign(new Error('O Agente Opex está desativado para este cliente.'), { code: 'OPEX_CLIENT_DISABLED', status: 403 }))
    const sessionId = await newClientSession()
    await expect(sendMessage(sessionId, { text: 'Oi' }, 'u1', { kind: 'client', actor: clientActor as never })).rejects.toMatchObject({ code: 'OPEX_CLIENT_DISABLED' })
  })

  it('job do portal: roda no escopo do usuário, grava a mensagem como job e conclui o job no fim do turno', async () => {
    const sessionId = await newClientSession()
    mocks.parts = [{ type: 'text-delta', id: 'x', text: 'Feito.' }, { type: 'finish', finishReason: 'stop', totalUsage: {} }]
    const result = await sendJobMessage(sessionId, { kind: 'job', text: '[Job] Veja', display: 'Veja', job: { id: 'j1', title: 'Lembrete' } }, { kind: 'client', actor: clientActor as never })
    expect(result).toBe('started')
    await vi.waitFor(() => expect(mocks.finishJobTurn).toHaveBeenCalledWith('j1', { status: 'complete', error: null, pendingConfirmation: false }))
    expect(mocks.assertClientEnabled).toHaveBeenCalledWith(clientActor)
    expect(messages().docs.find((doc) => doc.role === 'user')).toMatchObject({ kind: 'job', text: 'Veja', job: { id: 'j1', title: 'Lembrete' } })
  })

  it('job na fila cujo usuário perdeu o acesso: o job falha com o motivo (settleJobTurn)', async () => {
    const sessionId = await newClientSession()
    mocks.clientActorFor.mockRejectedValueOnce(new Error('Você não tem acesso a este cliente.'))
    await queueFollowUp(sessionId, { kind: 'job', text: 'x', job: { id: 'j2', title: 'J' } })
    await vi.waitFor(() => expect(mocks.finishJobTurn).toHaveBeenCalledWith('j2', { status: 'error', error: 'Você não tem acesso a este cliente.', pendingConfirmation: false }))
  })

  it('a dica de jobs só entra nas instruções do portal com o grupo ligado', () => {
    const scope = { kind: 'client', actor: clientActor } as never
    expect(instructionsFor(settings as never, scope)).not.toContain('schedule_job')
    expect(instructionsFor(settings as never, scope, '', { jobs: true })).toContain('schedule_job')
  })

  it('a dica de observação de eventos (OPE-194) só entra com o grupo ligado, no dono e no portal', () => {
    const scope = { kind: 'client', actor: clientActor } as never
    expect(instructionsFor(settings as never, scope)).not.toContain('watch_event')
    expect(instructionsFor(settings as never, scope, '', { watches: true })).toContain('watch_event')
    expect(instructionsFor(settings as never, { kind: 'owner' })).not.toContain('watch_event')
    const owner = instructionsFor(settings as never, { kind: 'owner' }, '', { watches: true })
    expect(owner).toContain('watch_event')
    expect(owner).toContain('Nunca agende job para verificar periodicamente')
  })

  it('a regra das aprovações dos MCPs (OPE-259) só entra quando o turno tem ferramentas de MCP', () => {
    const client = { kind: 'client', actor: clientActor } as never
    expect(instructionsFor(settings as never, { kind: 'owner' })).not.toContain('Ao usar ferramentas de MCP')
    expect(instructionsFor(settings as never, { kind: 'owner' }, '', { mcp: true })).toContain('Ao usar ferramentas de MCP')
    expect(instructionsFor(settings as never, client, '', { mcp: true })).toContain('Não repita a ação nem chame outra ferramenta de escrita')
  })
})

describe('prévia de plugin no turno do dono (OPE-172)', () => {
  it('a continuação depois de uma confirmação resolve as ferramentas no canal da prévia do turno de origem', async () => {
    const sessionId = await newSession()
    toolPreviews.length = 0
    mocks.parts = [{ type: 'text-delta', id: 'x', text: 'Ok.' }, { type: 'finish', finishReason: 'stop', totalUsage: {} }]
    mocks.responseMessages = [{ role: 'assistant', content: 'Ok.' }]
    await queueFollowUp(sessionId, { kind: 'confirmation', text: 'O usuário CONFIRMOU', previewPlugins: ['relogio'] })
    await vi.waitFor(() => expect(toolPreviews).toEqual([['relogio']]))
    // O turno termina antes do próximo teste: senão ele chama o modelo no meio dele.
    await vi.waitFor(() => expect(mocks.refreshSessionTitle).toHaveBeenCalled())
  })

  it('sem prévia na continuação, o catálogo é o da versão estável', async () => {
    const sessionId = await newSession()
    toolPreviews.length = 0
    mocks.parts = [{ type: 'text-delta', id: 'x', text: 'Ok.' }, { type: 'finish', finishReason: 'stop', totalUsage: {} }]
    mocks.responseMessages = [{ role: 'assistant', content: 'Ok.' }]
    await queueFollowUp(sessionId, { kind: 'confirmation', text: 'O usuário CONFIRMOU' })
    await vi.waitFor(() => expect(toolPreviews).toEqual([[]]))
    // O turno termina antes do próximo teste: senão ele chama o modelo no meio dele.
    await vi.waitFor(() => expect(mocks.refreshSessionTitle).toHaveBeenCalled())
  })
})

describe('conversa com um agente rotineiro (OPE-160)', () => {
  const ROUTINE_SCOPE = { kind: 'owner' as const, agent: 'routine' as const, routineAgentId: 'ag1' }
  const rememberTool = { ...fakeTool, name: 'remember', group: 'routine-agents', label: 'Gravar memória' }

  async function newRoutineSession(): Promise<string> {
    const doc = await sessions().create({ title: 'Nova sessão', summary: '', titleSource: 'auto', status: 'idle', nextSeq: 1, messageCount: 0, lastMessageAt: new Date(), clientId: null, userId: 'local', agent: 'routine', routineAgentId: 'ag1' })
    return String(doc._id)
  }

  function prepared(extra: Record<string, unknown> = {}) {
    mocks.prepareRoutine.mockImplementation(async (input: { sessionId: string; userText: string; signal: AbortSignal; scope: unknown }) => ({
      tools: [fakeTool, rememberTool],
      overrides: {},
      lookup: new Map([[rememberTool.name, rememberTool]]),
      instructions: 'SÓ AS MEMÓRIAS DO ROTINEIRO',
      history: [{ role: 'user', content: input.userText }],
      toolContext: { sessionId: input.sessionId, actorId: 'local', signal: input.signal, scope: input.scope },
      notices: ['Engramind indisponível: cache'],
      providerSession: `opex-routine-chat-${input.sessionId}`,
      title: 'Vagas',
      close: mocks.routineClose,
      ...extra,
    }))
  }

  async function runRoutineTurn(sessionId: string, text: string): Promise<OpexStreamLine[]> {
    const lines: OpexStreamLine[] = []
    const ended = new Promise<void>((resolve) => {
      const unsubscribe = subscribeSession(sessionId, (line) => {
        lines.push(line)
        if (line.type === 'turn-end') {
          unsubscribe()
          resolve()
        }
      })
    })
    await sendMessage(sessionId, { text }, 'local', ROUTINE_SCOPE)
    await ended
    return lines
  }

  beforeEach(() => {
    mocks.routineModel.mockResolvedValue({ provider: 'openai', model: 'gpt-x', variant: null })
    prepared()
  })

  it('usa o modelo e o turno do agente: só o prompt digitado (sem contexto de data), consumo e título próprios', async () => {
    const sessionId = await newRoutineSession()
    mocks.parts = [
      { type: 'text-delta', id: 'x', text: 'Oi!' },
      { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } },
    ]
    mocks.responseMessages = [{ role: 'assistant', content: 'Oi!' }]

    const lines = await runRoutineTurn(sessionId, 'Olá, agente')

    expect(mocks.routineModel).toHaveBeenCalledWith(ROUTINE_SCOPE)
    const options = mocks.streamText.mock.calls[0]![0] as { messages: unknown[]; instructions: string; tools: Record<string, unknown> }
    expect(textOf(options.instructions)).toBe('SÓ AS MEMÓRIAS DO ROTINEIRO')
    expect(options.messages).toEqual([{ role: 'user', content: 'Olá, agente' }])
    expect(Object.keys(options.tools)).toEqual(['list_tasks', 'remember'])
    // Nada do Agente Opex: nem MCPs dele, nem memórias, nem skills ligadas.
    expect(mocks.loadMcpTools).not.toHaveBeenCalled()
    expect(mocks.ownerSkillsForTurn).not.toHaveBeenCalled()
    expect(mocks.prepareModel).toHaveBeenCalledWith(expect.objectContaining({ provider: 'openai', model: 'gpt-x', session: `opex-routine-chat-${sessionId}`, title: 'Vagas' }))
    expect(lines.find((line) => line.type === 'text-delta')).toEqual({ type: 'text-delta', text: '> Engramind indisponível: cache\n\n' })
    const assistant = messages().docs.find((doc) => doc.role === 'assistant')!
    expect(assistant).toMatchObject({ status: 'complete', model: 'openai/gpt-x' })
    await vi.waitFor(() => expect(mocks.recordAiConsumption).toHaveBeenCalled())
    expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ origin: 'routine-agent-chat', subject: sessionId, provider: 'openai', model: 'gpt-x', totalTokens: 7 }))
    await vi.waitFor(() => expect(mocks.refreshTitleWith).toHaveBeenCalled())
    expect(mocks.refreshTitleWith).toHaveBeenCalledWith(sessionId, expect.objectContaining({ provider: 'openai', model: 'gpt-x', origin: 'routine-agent-chat-title' }), expect.objectContaining({ userText: 'Olá, agente' }))
    expect(mocks.refreshSessionTitle).not.toHaveBeenCalled()
    expect(mocks.routineClose).toHaveBeenCalled()
  })

  it('OPE-222: na conversa com o rotineiro, o PDF também vira cartão gravado e o modelo não recebe a URL', async () => {
    prepared({ tools: [fakeTool, pdfTool] })
    const sessionId = await newRoutineSession()
    mocks.parts = pdfTurnParts()
    const lines = await runRoutineTurn(sessionId, 'Me envie o currículo da vaga X')
    expectPdfCard(lines, messages().docs.find((doc) => doc.role === 'assistant')!)
  })

  it('agente indisponível (pausado, sem provisionamento, OpenCode) recusa sem reservar a conversa', async () => {
    const sessionId = await newRoutineSession()
    const { DomainError } = await import('@/lib/api/route')
    mocks.routineModel.mockRejectedValueOnce(new DomainError(409, 'Retome o agente', 'ROUTINE_AGENT_PAUSED'))
    await expect(sendMessage(sessionId, { text: 'oi' }, 'local', ROUTINE_SCOPE)).rejects.toMatchObject({ status: 409, code: 'ROUTINE_AGENT_PAUSED' })
    expect(messages().docs).toHaveLength(0)
    expect(sessions().docs[0]).toMatchObject({ status: 'idle', messageCount: 0 })
  })

  it('não aceita anexos', async () => {
    const sessionId = await newRoutineSession()
    await expect(sendMessage(sessionId, { text: 'oi', fileIds: ['f1'] }, 'local', ROUTINE_SCOPE)).rejects.toMatchObject({ status: 400, code: 'ROUTINE_CHAT_FILES_UNSUPPORTED' })
    expect(messages().docs).toHaveLength(0)
  })

  it('teto técnico: o turno fecha como erro mesmo com o motor parado (folga)', async () => {
    const sessionId = await newRoutineSession()
    prepared({ timeout: { ms: 20, message: 'Passou do teto técnico', graceMs: 10 } })
    mocks.gate = new Promise<void>(() => {})
    const lines = await runRoutineTurn(sessionId, 'trabalho longo')
    expect(lines.at(-1)).toMatchObject({ type: 'turn-end', status: 'error', error: 'Passou do teto técnico' })
    expect(sessions().docs[0]).toMatchObject({ status: 'error', lastError: 'Passou do teto técnico' })
    expect(isTurnActive(sessionId)).toBe(false)
    expect(mocks.routineClose).toHaveBeenCalled()
  })
})
