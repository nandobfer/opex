import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import { memoryModel, type Doc } from '../../helpers/memory-model'

/**
 * OPE-280: mensagem enviada com o Agente Opex respondendo. O runner roda com a AI SDK REAL e um modelo falso: é o que
 * garante o contrato do `experimental_steering` (API experimental) a cada atualização da `ai`.
 */

type Step = { text?: string; tool?: boolean }

const mocks = vi.hoisted(() => ({
  model: null as unknown,
  /** Roda dentro da ferramenta do turno. */
  onTool: null as null | (() => Promise<unknown>),
  available: true,
  enabled: true,
  configured: true,
  assertClientEnabled: vi.fn(async () => ({ enabled: true, disabledTools: [] })),
  clientActorFor: vi.fn(),
  refreshSessionTitle: vi.fn(async () => {}),
  getFileObject: vi.fn(async () => ({ body: new Blob(['png']).stream() })),
}))

vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/stream', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prepareModel: async () => ({ model: mocks.model, apiKeyId: null, takeStepCost: () => null, dispose: async () => {} }),
  samplingOptions: () => ({}),
  describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/consumption', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), recordAiConsumption: async () => {} }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/connection', () => ({ confirmAiProviderConnection: async () => ({ configured: mocks.configured, connected: false, detail: null }) }))
vi.mock('@/lib/db', () => ({ dbConnect: async () => {}, recordAudit: async () => {}, AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: async () => {}, publishToChannels: async () => {} }))
vi.mock('@/lib/storage/s3', () => ({ getFileObject: mocks.getFileObject, getUploadUrl: vi.fn(), headFile: vi.fn(), copyFile: vi.fn(), deleteFile: vi.fn(), storageErrorInfo: () => ({ kind: 'unavailable', httpStatus: null, code: null }) }))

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
const store = vi.hoisted(() => ({ sessions: null as unknown, messages: null as unknown, files: null as unknown }))
vi.mock('@/lib/db/models/Opex', () => {
  store.sessions = opexModel()
  store.messages = opexModel()
  store.files = opexModel()
  return { OpexSession: store.sessions, OpexMessage: store.messages, OpexPendingAction: opexModel(), OpexFile: store.files, OpexJob: opexModel() }
})
vi.mock('@/features/opex-agent/server/jobs', () => ({ finishJobTurn: async () => {} }))
vi.mock('@/features/auth/server/context', () => ({ clientActorFor: mocks.clientActorFor }))

const settings = {
  enabled: true,
  main: { provider: 'openai', model: 'gpt-x', variant: null, temperature: null, maxOutputTokens: null },
  title: { provider: null, model: null, variant: null },
  instructions: 'Seja útil',
  titleInstructions: 'Título',
  disabledTools: [],
  files: { maxPerMessage: 5, maxSizeMb: 10 },
  confirmationOverrides: {},
  toolLoading: 'full',
}
vi.mock('@/features/ai/server/agent-memory-context', async () => (await import('../../helpers/memory-context')).memoryContextModule({ 'agentes/opex/global': ['Regra global'] }))
vi.mock('@/features/ai/server/self-memory/settings', async () => (await import('../../helpers/memory-context')).selfMemorySettingsModule())
vi.mock('@/features/opex-agent/server/settings', () => ({
  loadOpexSettings: async () => ({ settings: { ...settings, enabled: mocks.enabled }, isDefault: false, updatedAt: null }),
  opexAvailability: async () => (mocks.available ? { available: true, reason: null } : { available: false, reason: 'Agente desativado' }),
}))
vi.mock('@/features/opex-agent/server/titler', () => ({ refreshSessionTitle: mocks.refreshSessionTitle, refreshSessionTitleWith: async () => {} }))
vi.mock('@/features/opex-agent/server/confirmations', () => ({ requestConfirmation: vi.fn(), refreshConfirmations: async (parts: unknown[]) => parts }))
vi.mock('@/features/opex-agent/server/tools/context', () => ({ nowContext: () => ({ iso: '2026-10-19T12:00:00.000Z', local: 'segunda', timeZone: 'America/Sao_Paulo' }) }))
vi.mock('@/features/opex-agent/server/mcp/tools', () => {
  const none = async () => ({ tools: [], overrides: {}, notices: [], close: async () => {} })
  return { loadMcpTools: none, loadMcpToolsLazy: none }
})
vi.mock('@/features/opex-agent/server/skills/turn', () => ({ ownerSkillsForTurn: async () => ({ catalog: [], tools: [] }) }))
vi.mock('@/features/opex-agent/server/tools/registry', async () => {
  const { z } = await import('zod')
  const tool = { name: 'list_tasks', group: 'tasks', label: 'Listar tarefas', risk: 'read', description: 'd', input: z.object({}), execute: async () => ((await mocks.onTool?.()), { total: 2 }) }
  return { enabledOpexTools: () => [tool], findOpexTool: (name: string) => (name === tool.name ? tool : undefined), needsConfirmation: () => false }
})
vi.mock('@/features/opex-agent/server/client-config', () => ({ assertClientOpexEnabled: mocks.assertClientEnabled, assertClientToolAllowed: vi.fn(), enabledClientToolNamesFor: async () => ({ names: [], config: { enabled: true, disabledTools: [] } }) }))
vi.mock('@/features/opex-agent/server/client-tools/registry', () => ({ enabledClientOpexServerTools: () => [], findOpexClientServerTool: () => undefined }))

import { interruptSession, queueFollowUp, sendMessage } from '@/features/opex-agent/server/runner'
import { isTurnActive } from '@/features/opex-agent/server/hub'
import { getSessionDetail } from '@/features/opex-agent/server/sessions'
import { recoverPendingSteers, STEER_RETRY_MAX_MS, steerRetryDelay } from '@/features/opex-agent/server/steer'
import { DomainError } from '@/lib/api/route'
import type { OpexMessageDto } from '@/features/opex-agent/types'

type Model = ReturnType<typeof opexModel>
const sessions = () => store.sessions as Model
const messages = () => store.messages as Model
const files = () => store.files as Model

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }

/** Modelo falso: cada chamada responde o próximo passo do roteiro. `prompts` guarda o que o modelo recebeu. */
function script(steps: Step[], gate?: (call: number) => Promise<void> | void) {
  const prompts: { role: string; content: unknown }[][] = []
  mocks.model = new MockLanguageModelV4({
    doStream: async (options) => {
      const call = prompts.push(options.prompt as never) - 1
      await gate?.(call)
      const step = steps[call] ?? { text: `resposta ${call + 1}` }
      const chunks: unknown[] = [{ type: 'stream-start', warnings: [] }]
      if (step.text) chunks.push({ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: step.text }, { type: 'text-end', id: 't' })
      if (step.tool) chunks.push({ type: 'tool-call', toolCallId: `c${call}`, toolName: 'list_tasks', input: '{}' })
      chunks.push({ type: 'finish', finishReason: { unified: step.tool ? 'tool-calls' : 'stop', raw: undefined }, usage })
      return { stream: simulateReadableStream({ chunks, initialDelayInMs: null, chunkDelayInMs: null }) as never }
    },
  })
  return prompts
}

/** Papel e texto de cada mensagem que o modelo recebeu, sem o sistema. */
const seen = (prompt: { role: string; content: unknown }[]) =>
  prompt.filter((item) => item.role !== 'system').map((item) => `${item.role}:${(item.content as { type: string; text?: string }[]).map((part) => part.text ?? part.type).join('|')}`)

async function newSession(extra: Doc = {}): Promise<string> {
  const doc = await sessions().create({ title: 'Nova sessão', summary: '', titleSource: 'auto', status: 'idle', nextSeq: 1, messageCount: 0, lastMessageAt: new Date(), clientId: null, userId: 'local', ...extra })
  return String(doc._id)
}
/** Turnos encerrados (o título é a última etapa de cada um). */
const turnsDone = (sessionId: string, count: number) =>
  vi.waitFor(() => {
    expect(mocks.refreshSessionTitle).toHaveBeenCalledTimes(count)
    expect(isTurnActive(sessionId)).toBe(false)
  }, 10_000)
const replies = () => messages().docs.filter((doc) => doc.role === 'assistant')
const stateOf = (id: string) => (messages().docs.find((doc) => String(doc._id) === id)?.steer as { state: string } | undefined)?.state
const deferred = () => {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => (resolve = done))
  return { promise, resolve }
}

vi.setConfig({ testTimeout: 20_000 })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.onTool = null
  Object.assign(mocks, { available: true, enabled: true, configured: true })
  mocks.assertClientEnabled.mockResolvedValue({ enabled: true, disabledTools: [] })
  for (const model of [sessions(), messages(), files()]) model.docs.splice(0)
})

describe('mensagem durante a execução (Agente Opex)', () => {
  it('entra no mesmo turno na etapa seguinte, na ordem do envio, sem cancelar a ferramenta', async () => {
    const sessionId = await newSession()
    const prompts = script([{ text: 'Vou listar.', tool: true }, { text: 'Certo, só as abertas.' }])
    const sent: OpexMessageDto[] = []
    mocks.onTool = async () => {
      sent.push(await sendMessage(sessionId, { text: 'só as abertas' }, 'local'), await sendMessage(sessionId, { text: 'e do CRM' }, 'local'))
    }
    await sendMessage(sessionId, { text: 'Liste as tarefas' }, 'local')
    await turnsDone(sessionId, 1)

    expect(prompts).toHaveLength(2)
    expect(seen(prompts[1]!).slice(-4)).toEqual(['assistant:Vou listar.|tool-call', 'tool:tool-result', 'user:só as abertas', 'user:e do CRM'])
    expect(sent.map((item) => stateOf(item.id))).toEqual(['delivered', 'delivered'])
    // Uma resposta só, com as mensagens no ponto do envio e a ferramenta concluída.
    expect(replies()).toHaveLength(1)
    const parts = replies()[0]!.parts as { type: string; state?: string; id?: string }[]
    expect(parts.map((part) => part.type)).toEqual(['text', 'tool', 'steer', 'steer', 'text'])
    expect(parts[1]!.state).toBe('done')
    expect(parts.slice(2, 4).map((part) => part.id)).toEqual(sent.map((item) => item.id))
    // Recarregar a página: as entregues aparecem dentro da resposta, e não outra vez na lista.
    const detail = await getSessionDetail(sessionId)
    expect(detail.messages.map((item) => item.role)).toEqual(['user', 'assistant'])
  })

  it('o turno seguinte reenvia a mensagem no ponto em que o modelo a recebeu, uma vez só', async () => {
    const sessionId = await newSession()
    const prompts = script([{ tool: true }, { text: 'Feito.' }, { text: 'De nada.' }])
    mocks.onTool = () => sendMessage(sessionId, { text: 'só as abertas' }, 'local')
    await sendMessage(sessionId, { text: 'Liste' }, 'local')
    await turnsDone(sessionId, 1)
    await sendMessage(sessionId, { text: 'Obrigado' }, 'local')
    await turnsDone(sessionId, 2)
    const history = seen(prompts[2]!)
    expect(history.map((item) => item.split(':')[0])).toEqual(['user', 'assistant', 'tool', 'user', 'assistant', 'user'])
    expect(history[3]).toBe('user:só as abertas')
    expect(history.filter((item) => item.includes('só as abertas'))).toHaveLength(1)
  })

  it('anexo: o modelo recebe a imagem e o histórico guarda só o marcador', async () => {
    const sessionId = await newSession()
    const file = await files().create({ sessionId: new Types.ObjectId(sessionId), name: 'tela.png', mediaType: 'image/png', size: 3, key: 'k', pending: true, ready: true, messageId: null })
    const prompts = script([{ tool: true }, { text: 'Vi a imagem.' }])
    mocks.onTool = async () => {
      await sendMessage(sessionId, { text: 'veja', fileIds: [String(file._id)] }, 'local')
      // A etapa seguinte só leva o anexo que já baixou (o que baixa tarde demais abre o próximo turno).
      await vi.waitFor(() => expect(mocks.getFileObject).toHaveBeenCalled(), 10_000)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    await sendMessage(sessionId, { text: 'Liste' }, 'local')
    await turnsDone(sessionId, 1)
    expect(prompts).toHaveLength(2)
    const last = prompts[1]!.at(-1)!
    expect(last.role).toBe('user')
    expect((last.content as { type: string }[]).map((part) => part.type)).toEqual(['text', 'text', 'file'])
    const stored = String(replies()[0]!.modelMessages)
    expect(stored).toContain('opex-file')
    expect(stored).not.toContain(Buffer.from('png').toString('base64'))
  })

  it('o modelo já ia terminar: abre mais uma etapa no mesmo turno', async () => {
    const sessionId = await newSession()
    const reached = deferred()
    const hold = deferred()
    const prompts = script([{ text: 'Pronto.' }, { text: 'As fechadas são 3.' }], (call) => (call === 0 ? (reached.resolve(), hold.promise) : undefined))
    await sendMessage(sessionId, { text: 'Liste as abertas' }, 'local')
    await reached.promise
    const second = await sendMessage(sessionId, { text: 'e as fechadas?' }, 'local')
    hold.resolve()
    await turnsDone(sessionId, 1)
    expect(prompts).toHaveLength(2)
    expect(replies()).toHaveLength(1)
    expect(replies()[0]!.text).toContain('As fechadas são 3.')
    expect(stateOf(second.id)).toBe('delivered')
  })

  it('Parar com mensagem esperando: o turno é interrompido e ela é respondida em seguida, uma vez', async () => {
    const sessionId = await newSession()
    const reached = deferred()
    const hold = deferred()
    const prompts = script([{ text: 'nunca sai' }, { text: 'Respondi a segunda.' }], (call) => (call === 0 ? (reached.resolve(), hold.promise) : undefined))
    await sendMessage(sessionId, { text: 'Primeira' }, 'local')
    await reached.promise
    const second = await sendMessage(sessionId, { text: 'Segunda' }, 'local')
    expect(second.steer).toMatchObject({ state: 'pending' })
    await interruptSession(sessionId)
    hold.resolve()
    await vi.waitFor(() => expect(replies()).toHaveLength(2), 10_000)
    await vi.waitFor(() => expect(isTurnActive(sessionId)).toBe(false))
    expect(replies().map((doc) => doc.status)).toEqual(['interrupted', 'complete'])
    expect(stateOf(second.id)).toBe('turn')
    expect(seen(prompts[1]!).filter((item) => item.includes('Segunda'))).toHaveLength(1)
    // A conversa mostra a segunda depois da resposta interrompida.
    const detail = await getSessionDetail(sessionId)
    expect(detail.messages.map((item) => item.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })

  it('o modelo falha na etapa que levaria a mensagem: ela não conta como entregue e abre o turno seguinte', async () => {
    const sessionId = await newSession()
    const prompts = script([{ tool: true }, {}, { text: 'Só as abertas: 2.' }], (call) => {
      if (call === 1) throw new Error('provedor fora do ar')
    })
    const sent: OpexMessageDto[] = []
    mocks.onTool = async () => void sent.push(await sendMessage(sessionId, { text: 'só as abertas' }, 'local'))
    await sendMessage(sessionId, { text: 'Liste' }, 'local')
    await vi.waitFor(() => expect(replies()).toHaveLength(2), 10_000)
    await vi.waitFor(() => expect(isTurnActive(sessionId)).toBe(false), 10_000)
    expect(replies().map((doc) => doc.status)).toEqual(['error', 'complete'])
    expect((replies()[0]!.parts as { type: string }[]).some((part) => part.type === 'steer')).toBe(false)
    expect(stateOf(sent[0]!.id)).toBe('turn')
    expect(seen(prompts[2]!).filter((item) => item.includes('só as abertas'))).toHaveLength(1)
  })

  it('Parar antes de o modelo responder à etapa da mensagem: ela é respondida em seguida', async () => {
    const sessionId = await newSession()
    const reached = deferred()
    const hold = deferred()
    script([{ tool: true }, { text: 'nunca sai' }, { text: 'Respondi.' }], (call) => (call === 1 ? (reached.resolve(), hold.promise) : undefined))
    const sent: OpexMessageDto[] = []
    mocks.onTool = async () => void sent.push(await sendMessage(sessionId, { text: 'só as abertas' }, 'local'))
    await sendMessage(sessionId, { text: 'Liste' }, 'local')
    await reached.promise
    expect(stateOf(sent[0]!.id)).toBe('pending')
    await interruptSession(sessionId)
    hold.resolve()
    await vi.waitFor(() => expect(replies()).toHaveLength(2), 10_000)
    await vi.waitFor(() => expect(isTurnActive(sessionId)).toBe(false), 10_000)
    expect(replies().map((doc) => doc.status)).toEqual(['interrupted', 'complete'])
    expect(stateOf(sent[0]!.id)).toBe('turn')
  })

  it('erro depois de entregar a mensagem: o histórico mantém cada etapa e a mensagem no lugar', async () => {
    const sessionId = await newSession()
    const prompts = script([{ text: 'Vou listar.', tool: true }, { text: 'Abertas: 2.', tool: true }, {}, { text: 'ok' }], (call) => {
      if (call === 2) throw new Error('provedor fora do ar')
    })
    let sent = false
    mocks.onTool = async () => {
      if (!sent) await sendMessage(sessionId, { text: 'só as abertas' }, 'local')
      sent = true
    }
    await sendMessage(sessionId, { text: 'Liste' }, 'local')
    await turnsDone(sessionId, 1)
    expect(replies()[0]!.status).toBe('error')
    await sendMessage(sessionId, { text: 'continue' }, 'local')
    await turnsDone(sessionId, 2)
    const history = seen(prompts[3]!)
    expect(history.slice(0, 6)).toEqual([expect.stringMatching(/^user:Liste/), 'assistant:Vou listar.|tool-call', 'tool:tool-result', 'user:só as abertas', 'assistant:Abertas: 2.|tool-call', 'tool:tool-result'])
    expect(history.at(-1)).toMatch(/^user:continue/)
    // O texto das etapas concluídas não se repete na reserva.
    expect(history.filter((item) => item.includes('Abertas: 2.'))).toHaveLength(1)
  })

  it('repetir o envio com a mesma chave devolve a mensagem gravada, sem duplicar', async () => {
    const sessionId = await newSession()
    script([{ tool: true }, { text: 'ok' }])
    const ids: string[] = []
    mocks.onTool = async () => {
      for (let i = 0; i < 2; i++) ids.push((await sendMessage(sessionId, { text: 'uma vez', clientId: 'chave-0001' }, 'local')).id)
    }
    await sendMessage(sessionId, { text: 'Liste' }, 'local')
    await turnsDone(sessionId, 1)
    expect(new Set(ids).size).toBe(1)
    expect(messages().docs.filter((doc) => doc.text === 'uma vez')).toHaveLength(1)
  })

  it('envios simultâneos com a sessão parada: um abre o turno e o outro entra nele', async () => {
    const sessionId = await newSession()
    script([])
    const [first, second] = await Promise.all([sendMessage(sessionId, { text: 'A' }, 'local'), sendMessage(sessionId, { text: 'B' }, 'local')])
    expect(first.steer ?? null).toBeNull()
    expect(second.steer).toBeTruthy()
    await vi.waitFor(() => expect(['delivered', 'turn']).toContain(stateOf(second.id)), 10_000)
    await vi.waitFor(() => expect(isTurnActive(sessionId)).toBe(false), 10_000)
    const seqs = messages().docs.map((doc) => doc.seq)
    expect(new Set(seqs).size).toBe(seqs.length)
  })

  it('arquivo inválido durante a execução recusa a mensagem e não grava nada', async () => {
    const sessionId = await newSession()
    script([{ tool: true }, { text: 'ok' }])
    let refused: unknown
    mocks.onTool = async () => void (refused = await sendMessage(sessionId, { text: 'x', fileIds: [new Types.ObjectId().toString()] }, 'local').catch((error: unknown) => error))
    await sendMessage(sessionId, { text: 'Liste' }, 'local')
    await turnsDone(sessionId, 1)
    expect(refused).toBeInstanceOf(Error)
    expect(messages().docs.map((doc) => doc.role)).toEqual(['user', 'assistant'])
  })

  it('conversa com um rotineiro também não aceita anexo durante a execução', async () => {
    const sessionId = await newSession()
    script([{ tool: true }, { text: 'ok' }])
    let refused: unknown
    const scope = { kind: 'owner' as const, agent: 'routine' as const, routineAgentId: 'ag1' }
    mocks.onTool = async () => {
      await sessions().updateOne({ _id: sessionId }, { $set: { agent: 'routine', routineAgentId: 'ag1' } })
      refused = await sendMessage(sessionId, { text: 'x', fileIds: [new Types.ObjectId().toString()] }, 'local', scope).catch((error: unknown) => error)
      await sessions().updateOne({ _id: sessionId }, { $set: { agent: null, routineAgentId: null } })
    }
    await sendMessage(sessionId, { text: 'Liste' }, 'local')
    await turnsDone(sessionId, 1)
    expect(refused).toMatchObject({ code: 'ROUTINE_CHAT_FILES_UNSUPPORTED' })
  })
})

describe('mensagens que ficaram sem turno', () => {
  const pendingDoc = (sessionId: string, seq: number, text: string, over: Doc = {}) =>
    messages().create({
      sessionId: new Types.ObjectId(sessionId),
      seq,
      role: 'user',
      kind: 'message',
      text,
      files: [],
      parts: [],
      modelMessages: JSON.stringify([{ role: 'user', content: text }]),
      status: 'complete',
      steer: { turnId: new Types.ObjectId().toString(), state: 'pending', origin: 'app', ...over },
      createdAt: new Date(Date.now() - 60_000),
    })

  it('servidor reiniciado: o tick abre um turno só, com todas na ordem, e não repete', async () => {
    const sessionId = await newSession({ status: 'running', nextSeq: 3 })
    await pendingDoc(sessionId, 1, 'primeira')
    await pendingDoc(sessionId, 2, 'segunda')
    const prompts = script([{ text: 'Respondi as duas.' }])
    expect(await recoverPendingSteers()).toBe(1)
    await turnsDone(sessionId, 1)
    expect(seen(prompts[0]!).join('\n')).toMatch(/primeira[\s\S]*segunda/)
    expect(replies()).toHaveLength(1)
    expect(await recoverPendingSteers()).toBe(0)
    expect(prompts).toHaveLength(1)
  })

  it('servidor cai na preparação do turno seguinte, antes de o modelo receber: a mensagem ainda é recuperada', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const waiting = await pendingDoc(sessionId, 1, 'esperando')
    const reached = deferred()
    const hold = deferred()
    const prompts = script([{ text: 'a' }, { text: 'b' }], (call) => (call === 0 ? (reached.resolve(), hold.promise) : undefined))
    expect(await recoverPendingSteers()).toBe(1)
    await reached.promise
    // Reservada para o turno, mas ainda recuperável; na tela ela já é uma mensagem comum.
    const reserved = structuredClone(messages().docs.find((doc) => String(doc._id) === String(waiting._id))!.steer) as Doc
    expect(reserved).toMatchObject({ state: 'pending', absorbedBy: expect.any(String) })
    expect((await getSessionDetail(sessionId)).messages[0]!.steer).toMatchObject({ state: 'turn' })
    hold.resolve()
    await turnsDone(sessionId, 1)
    expect(stateOf(String(waiting._id))).toBe('turn')
    expect(await recoverPendingSteers()).toBe(0)

    // Banco como ficaria se o processo tivesse caído naquele ponto: sem resposta e com a reserva.
    messages().docs.splice(0, messages().docs.length, ...messages().docs.filter((doc) => doc.role === 'user'))
    await messages().updateOne({ _id: waiting._id }, { $set: { steer: reserved } })
    await sessions().updateOne({ _id: sessionId }, { $set: { status: 'running' } })
    expect(await recoverPendingSteers()).toBe(1)
    await turnsDone(sessionId, 2)
    expect(seen(prompts[1]!)).toEqual([expect.stringContaining('esperando')])
    expect(replies()).toHaveLength(1)
  })

  it('a recuperação ignora as aceitas numa prévia, as recentes e a já entregue', async () => {
    const sessionId = await newSession({ nextSeq: 4 })
    script([])
    await pendingDoc(sessionId, 1, 'da prévia', { origin: 'preview' })
    await pendingDoc(sessionId, 2, 'entregue', { state: 'delivered' })
    expect(await recoverPendingSteers()).toBe(0)
    await pendingDoc(sessionId, 3, 'agora mesmo')
    expect(await recoverPendingSteers(new Date(Date.now() - 45_000))).toBe(0)
    expect(replies()).toHaveLength(0)
  })

  it('o turno seguinte não pode começar: o motivo fica na mensagem e ela entra na próxima enviada', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const waiting = await pendingDoc(sessionId, 1, 'esperando')
    Object.assign(mocks, { available: false, enabled: false })
    const prompts = script([{ text: 'ok' }])
    expect(await recoverPendingSteers()).toBe(0)
    expect(messages().docs[0]!.steer).toMatchObject({ state: 'failed', error: 'Agente desativado' })
    // Não fica tentando a cada minuto.
    expect(await recoverPendingSteers()).toBe(0)

    Object.assign(mocks, { available: true, enabled: true })
    await sendMessage(sessionId, { text: 'tente agora' }, 'local')
    await turnsDone(sessionId, 1)
    expect(stateOf(String(waiting._id))).toBe('turn')
    expect(seen(prompts[0]!).join('\n')).toMatch(/esperando[\s\S]*tente agora/)
  })

  it('provedor sem conexão na checagem: a mensagem segue pendente e o tick seguinte a responde', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const waiting = await pendingDoc(sessionId, 1, 'esperando')
    const prompts = script([{ text: 'ok' }])
    mocks.available = false
    expect(await recoverPendingSteers()).toBe(0)
    expect(stateOf(String(waiting._id))).toBe('pending')
    mocks.available = true
    expect(await recoverPendingSteers()).toBe(1)
    await turnsDone(sessionId, 1)
    expect(prompts).toHaveLength(1)
    expect(stateOf(String(waiting._id))).toBe('turn')
  })

  it('provedor intermitente: depois da terceira falha ela ainda espera, e é respondida sozinha quando ele volta', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const waiting = await pendingDoc(sessionId, 1, 'esperando')
    const steer = () => messages().docs.find((doc) => String(doc._id) === String(waiting._id))!.steer as { state: string; attempts: number; retryAt: Date }
    script([], () => {
      throw new Error('provedor fora do ar')
    })
    let now = new Date()
    const waits: number[] = []
    for (let attempt = 1; attempt <= 4; attempt++) {
      expect(await recoverPendingSteers(now)).toBe(1)
      const failedAt = Date.now()
      await turnsDone(sessionId, attempt)
      expect(steer()).toMatchObject({ state: 'pending', attempts: attempt, absorbedBy: null })
      waits.push(Math.round((steer().retryAt.getTime() - failedAt) / 1000))
      // Antes da hora marcada o agendador não insiste.
      expect(await recoverPendingSteers(new Date(steer().retryAt.getTime() - 1))).toBe(0)
      now = steer().retryAt
    }
    expect(waits.every((wait, index) => index === 0 || wait > waits[index - 1]!)).toBe(true)

    // O provedor voltou: nenhuma mensagem nova é necessária.
    const prompts = script([{ text: 'ok' }])
    expect(await recoverPendingSteers(now)).toBe(1)
    await turnsDone(sessionId, 5)
    expect(seen(prompts[0]!).filter((item) => item.includes('esperando'))).toHaveLength(1)
    expect(steer().state).toBe('turn')
    expect(await recoverPendingSteers(new Date(Date.now() + STEER_RETRY_MAX_MS))).toBe(0)
  })

  it('o intervalo entre as tentativas tem teto', () => {
    expect(steerRetryDelay(1)).toBeLessThan(steerRetryDelay(2))
    expect(steerRetryDelay(50)).toBe(STEER_RETRY_MAX_MS)
  })

  it('o provedor recusa o pedido (credencial): para depois de três turnos, com o motivo na mensagem', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const waiting = await pendingDoc(sessionId, 1, 'esperando')
    const steer = () => messages().docs.find((doc) => String(doc._id) === String(waiting._id))!.steer
    const prompts = script([], () => {
      throw Object.assign(new Error('chave inválida'), { statusCode: 401 })
    })
    const later = () => new Date(Date.now() + STEER_RETRY_MAX_MS)
    for (let attempt = 1; attempt <= 3; attempt++) {
      expect(await recoverPendingSteers(later())).toBe(1)
      await turnsDone(sessionId, attempt)
      expect(steer()).toMatchObject(attempt < 3 ? { state: 'pending', attempts: attempt, absorbedBy: null } : { state: 'failed', error: expect.stringContaining('chave inválida') })
    }
    expect(replies().map((doc) => doc.status)).toEqual(['error', 'error', 'error'])
    expect(await recoverPendingSteers(later())).toBe(0)
    const calls = prompts.length

    // A próxima mensagem da pessoa leva junto a que ficou sem resposta.
    const next = script([{ text: 'ok' }])
    await sendMessage(sessionId, { text: 'tente agora' }, 'local')
    await turnsDone(sessionId, 4)
    expect(prompts).toHaveLength(calls)
    expect(seen(next[0]!).filter((item) => item.includes('esperando'))).toHaveLength(1)
    expect(stateOf(String(waiting._id))).toBe('turn')
  })

  it('Parar antes de o modelo responder ao turno que abriu com ela: não volta sozinha e vai junto da próxima', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const waiting = await pendingDoc(sessionId, 1, 'esperando')
    const reached = deferred()
    const hold = deferred()
    const prompts = script([{ text: 'nunca sai' }, { text: 'ok' }], (call) => (call === 0 ? (reached.resolve(), hold.promise) : undefined))
    expect(await recoverPendingSteers()).toBe(1)
    await reached.promise
    await interruptSession(sessionId)
    hold.resolve()
    // Turno parado sem texto não passa pelo título: a resposta gravada é o sinal do fim.
    await vi.waitFor(() => expect(replies().map((doc) => doc.status)).toEqual(['interrupted']), 10_000)
    await vi.waitFor(() => expect(isTurnActive(sessionId)).toBe(false), 10_000)
    expect(stateOf(String(waiting._id))).toBe('failed')
    expect(await recoverPendingSteers()).toBe(0)
    await sendMessage(sessionId, { text: 'segue' }, 'local')
    await turnsDone(sessionId, 1)
    expect(seen(prompts[1]!).join('\n')).toMatch(/esperando[\s\S]*segue/)
  })

  it('Parar com outra mensagem já enviada: as duas são respondidas em seguida, na ordem', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const waiting = await pendingDoc(sessionId, 1, 'primeira')
    const reached = deferred()
    const hold = deferred()
    const prompts = script([{ text: 'nunca sai' }, { text: 'ok' }], (call) => (call === 0 ? (reached.resolve(), hold.promise) : undefined))
    expect(await recoverPendingSteers()).toBe(1)
    await reached.promise
    const second = await sendMessage(sessionId, { text: 'segunda' }, 'local')
    await interruptSession(sessionId)
    hold.resolve()
    await vi.waitFor(() => expect(replies()).toHaveLength(2), 10_000)
    await vi.waitFor(() => expect(isTurnActive(sessionId)).toBe(false), 10_000)
    expect(seen(prompts[1]!).join('\n')).toMatch(/primeira[\s\S]*segunda/)
    expect([String(waiting._id), second.id].map(stateOf)).toEqual(['turn', 'turn'])
  })

  it('aviso do sistema que chega na troca de turno espera a vez e não se perde', async () => {
    const sessionId = await newSession()
    const reached = deferred()
    const hold = deferred()
    script([], (call) => (call === 0 ? (reached.resolve(), hold.promise) : undefined))
    await sendMessage(sessionId, { text: 'Primeira' }, 'local')
    await reached.promise
    await sendMessage(sessionId, { text: 'Segunda' }, 'local')
    await queueFollowUp(sessionId, { kind: 'confirmation', text: 'O usuário CONFIRMOU' })
    hold.resolve()
    await vi.waitFor(() => expect(messages().docs.some((doc) => doc.kind === 'confirmation')).toBe(true), 10_000)
    await vi.waitFor(() => expect(isTurnActive(sessionId)).toBe(false), 10_000)
    expect(messages().docs.filter((doc) => doc.kind === 'confirmation')).toHaveLength(1)
  })
})

describe('portal do cliente', () => {
  it('acesso revogado depois do envio e antes da entrega: o modelo não recebe a mensagem', async () => {
    const clientId = new Types.ObjectId()
    const actor = { userId: 'user-1', isAdmin: false, client: { _id: clientId, name: 'ACME', slug: 'acme' }, user: { _id: 'user-1', name: 'Ana' } }
    mocks.clientActorFor.mockResolvedValue(actor)
    const scope = { kind: 'client' as const, actor } as never
    const sessionId = await newSession({ clientId, userId: 'user-1' })
    const reached = deferred()
    const hold = deferred()
    const prompts = script([{ text: 'ok' }], () => (reached.resolve(), hold.promise))
    await sendMessage(sessionId, { text: 'Oi' }, 'user-1', scope)
    await reached.promise
    const second = await sendMessage(sessionId, { text: 'mais uma' }, 'user-1', scope)
    mocks.assertClientEnabled.mockRejectedValue(new DomainError(403, 'sem acesso', 'NO_ACCESS'))
    hold.resolve()
    await vi.waitFor(() => expect(stateOf(second.id)).toBe('failed'), 10_000)
    expect(isTurnActive(sessionId)).toBe(false)
    expect(prompts).toHaveLength(1)
  })

  it('acesso revogado enquanto o anexo do turno seguinte é preparado: o modelo não recebe o pedido', async () => {
    const clientId = new Types.ObjectId()
    const actor = { userId: 'user-1', isAdmin: false, client: { _id: clientId, name: 'ACME', slug: 'acme' }, user: { _id: 'user-1', name: 'Ana' } }
    mocks.clientActorFor.mockResolvedValue(actor)
    const sessionId = await newSession({ clientId, userId: 'user-1', nextSeq: 2 })
    const _id = new Types.ObjectId()
    const file = await files().create({ sessionId: new Types.ObjectId(sessionId), name: 'tela.png', mediaType: 'image/png', size: 3, key: 'k', pending: false, ready: true, messageId: _id })
    const ref = { id: String(file._id), name: 'tela.png', mediaType: 'image/png', size: 3 }
    await messages().create({
      _id,
      sessionId: new Types.ObjectId(sessionId),
      seq: 1,
      role: 'user',
      kind: 'message',
      text: 'veja',
      files: [ref],
      parts: [],
      modelMessages: JSON.stringify([{ role: 'user', content: [{ type: 'text', text: 'veja' }, { type: 'opex-file', fileId: ref.id, weight: 1 }] }]),
      status: 'complete',
      steer: { turnId: 'x', state: 'pending', origin: 'app' },
      createdAt: new Date(Date.now() - 60_000),
    })
    mocks.getFileObject.mockImplementationOnce(async () => {
      mocks.assertClientEnabled.mockRejectedValue(new DomainError(403, 'sem acesso', 'NO_ACCESS'))
      return { body: new Blob(['png']).stream() }
    })
    const prompts = script([{ text: 'ok' }])
    expect(await recoverPendingSteers()).toBe(1)
    await vi.waitFor(() => expect(stateOf(String(_id))).toBe('failed'), 10_000)
    expect(mocks.getFileObject).toHaveBeenCalled()
    expect(prompts).toHaveLength(0)
  })

  it('acesso revogado durante a resposta: a mensagem é recusada e não fica gravada', async () => {
    const clientId = new Types.ObjectId()
    const actor = { userId: 'user-1', isAdmin: false, client: { _id: clientId, name: 'ACME', slug: 'acme' }, user: { _id: 'user-1', name: 'Ana' } }
    mocks.clientActorFor.mockResolvedValue(actor)
    const scope = { kind: 'client' as const, actor } as never
    const sessionId = await newSession({ clientId, userId: 'user-1' })
    const reached = deferred()
    const hold = deferred()
    script([{ text: 'ok' }], () => (reached.resolve(), hold.promise))
    await sendMessage(sessionId, { text: 'Oi' }, 'user-1', scope)
    await reached.promise
    mocks.assertClientEnabled.mockRejectedValueOnce(new Error('sem acesso'))
    await expect(sendMessage(sessionId, { text: 'mais uma' }, 'user-1', scope)).rejects.toThrow('sem acesso')
    hold.resolve()
    await vi.waitFor(() => expect(isTurnActive(sessionId)).toBe(false), 10_000)
    expect(messages().docs.some((doc) => doc.text === 'mais uma')).toBe(false)
  })
})
