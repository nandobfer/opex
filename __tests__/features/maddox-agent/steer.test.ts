import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/features/engramind/server/instance', async () => (await import('../../helpers/engramind-instance')).instanceMock())
import { memoryModel, type Doc } from '../../helpers/memory-model'
import type { TurnHooks, TurnRequest } from '@/lib/ai/opencode-run'

/** OPE-280: mensagem enviada com o Agente Maddox trabalhando, pela caixa de entrada (steer) do OpenCode. */

type Outcome = { outcome: 'succeeded' | 'failed' | 'interrupted'; message?: string; failure?: 'model'; limited?: boolean; refused?: boolean; unacknowledged?: boolean }
type Scenario = (hooks: TurnHooks, request: TurnRequest) => Promise<Outcome>
interface InboxCall {
  text: string
  files: readonly { uri: string }[]
  id: string
}

const mocks = vi.hoisted(() => ({
  scenario: null as unknown,
  requests: [] as unknown[],
  /** O que cada envio de steer faz (`true` = aceito pelo OpenCode). */
  steer: null as null | (() => Promise<boolean>),
  steered: [] as unknown[],
  /** Itens da caixa de entrada e mensagens da sessão do OpenCode. */
  inbox: new Set<string>(),
  sessionMessages: new Set<string>(),
  offline: false,
  /** Checagem de disponibilidade do agente e provedor configurado. */
  available: true,
  configured: true,
  /** Sessões que existem no OpenCode. */
  openSessions: new Set<string>(),
  active: {} as Record<string, unknown>,
  interrupt: vi.fn(async () => {}),
  gate: null as null | Promise<void>,
  refreshTitle: vi.fn(async () => {}),
  clientActorFor: vi.fn(),
  assertClientEnabled: vi.fn(async () => ({ enabled: true, disabledTools: [] })),
}))

vi.mock('@/lib/ai/opencode-run', () => ({
  runAgentTurn: async (_client: unknown, request: TurnRequest, hooks: TurnHooks) => {
    // Como no runner real: a última conferência vem imediatamente antes do envio.
    try {
      await hooks.beforePrompt?.()
    } catch (error) {
      return { text: '', costUsd: 0, durationMs: 1, outcome: 'failed', message: (error as Error).message }
    }
    mocks.requests.push(request)
    const result = await (mocks.scenario as Scenario)(hooks, request)
    return { text: '', message: null, costUsd: 0, durationMs: 5, ...result }
  },
  steerAgentTurn: async (_id: string, text: string, files: readonly { uri: string }[], id: string) => {
    mocks.steered.push({ text, files, id })
    const accepted = mocks.steer ? await mocks.steer() : true
    if (accepted) mocks.inbox.add(id)
    return accepted
  },
}))
const notFound = (tag: string) => Object.assign(new Error(tag), { _tag: tag })
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client', () => ({
  getOpencodeClient: async () => ({
    permission: { reply: async () => {} },
    session: {
      active: async () => mocks.active,
      interrupt: mocks.interrupt,
      inbox: {
        cancel: async ({ inboxID }: { inboxID: string }) => {
          if (mocks.offline) throw new Error('sem conexão')
          if (!mocks.inbox.delete(inboxID)) throw notFound('SessionInboxNotFoundError')
        },
        list: async () => {
          if (mocks.offline) throw new Error('sem conexão')
          return [...mocks.inbox].map((id) => ({ id }))
        },
      },
      message: {
        get: async ({ messageID }: { messageID: string }) => {
          if (!mocks.sessionMessages.has(messageID)) throw notFound('MessageNotFoundError')
          return { id: messageID }
        },
      },
    },
  }),
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/connection', () => ({ confirmAiProviderConnection: async () => ({ configured: mocks.configured, connected: false, detail: null }) }))
vi.mock('@/lib/integrations/runtime', () => ({ getIntegrationConfig: async () => ({ opexPublicUrl: 'http://opex:3100' }) }))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/catalog', () => ({ listAiModels: async () => [{ id: 'anthropic/claude', name: 'Claude', variants: [] }, { id: 'openai/gpt', name: 'GPT', variants: [] }] }))
vi.mock('@/lib/db', () => ({ dbConnect: async () => {}, recordAudit: async () => {}, AcaoAuditoria: { CRIAR: 'CRIAR', ATUALIZAR: 'ATUALIZAR', EXCLUIR: 'EXCLUIR', EXECUTAR: 'EXECUTAR', ABORTAR: 'ABORTAR' } }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: async () => {}, publishToChannels: async () => {} }))
vi.mock('@/lib/storage/s3', () => ({ getFileObject: async () => ({ body: new Blob(['png']).stream() }), getUploadUrl: vi.fn(), headFile: vi.fn(), copyFile: vi.fn(), deleteFile: vi.fn(), storageErrorInfo: () => ({ kind: 'unavailable' }) }))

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
vi.mock('@/features/auth/server/context', () => ({ clientActorFor: mocks.clientActorFor }))
vi.mock('@/features/maddox-agent/server/settings', () => ({
  loadMaddoxSettings: async () => ({
    settings: {
      enabled: true,
      color: null,
      main: { model: 'anthropic/claude', variant: null, fallbacks: [{ model: 'openai/gpt', variant: null }] },
      title: { model: null, variant: null },
      instructions: 'Seja o Maddox',
      titleInstructions: 'Título',
      disabledTools: [],
      confirmationOverrides: {},
      files: { maxPerMessage: 5, maxSizeMb: 10 },
      mcpBaseUrl: 'http://opex.local',
    },
    isDefault: false,
    updatedAt: null,
  }),
  maddoxAvailability: async () => (mocks.available ? { available: true, reason: null } : { available: false, reason: 'O OpenCode não respondeu' }),
}))
vi.mock('@/features/maddox-agent/server/opencode-session', () => ({
  ensureMaddoxMcp: async () => ((await mocks.gate), { ok: true, error: null }),
  maddoxDirectory: async () => '/home/dono',
  createOpencodeSession: async () => (mocks.openSessions.add('ses_nova'), 'ses_nova'),
  applySessionSetup: async () => {},
  opencodeSessionExists: async (_client: unknown, id: string) => mocks.openSessions.has(id),
  removeOpencodeSession: async () => {},
  interruptOpencodeSession: async () => {},
}))
vi.mock('@/features/maddox-agent/server/scope-tools', () => ({ maddoxPermissionsFor: async () => [] }))
vi.mock('@/features/maddox-agent/server/client-config', () => ({ assertClientMaddoxEnabled: mocks.assertClientEnabled }))
vi.mock('@/features/opex-agent/server/titler', () => ({ refreshSessionTitleWith: mocks.refreshTitle }))
vi.mock('@/features/ai/server/agent-memory-context', async () => (await import('../../helpers/memory-context')).memoryContextModule({ 'agentes/maddox/global': ['Memória global'] }))
vi.mock('@/features/ai/server/self-memory/settings', async () => (await import('../../helpers/memory-context')).selfMemorySettingsModule())
vi.mock('@/features/opex-agent/server/tools/registry', () => ({ findOpexTool: () => undefined }))
vi.mock('@/features/opex-agent/server/client-tools/registry', () => ({ findOpexClientServerTool: () => undefined }))

import { interruptMaddoxSession, queueMaddoxFollowUp, sendMaddoxMessage } from '@/features/maddox-agent/server/runner'
import { decideMaddoxPermission } from '@/features/maddox-agent/server/requests'
import { MADDOX_OWNER_SCOPE } from '@/features/maddox-agent/server/sessions'
import { isTurnActive } from '@/features/opex-agent/server/hub'
import { recoverPendingSteers, STEER_RETRY_MAX_MS } from '@/features/opex-agent/server/steer'
import { DomainError } from '@/lib/api/route'

type Model = ReturnType<typeof opexModel>
const sessions = () => store.sessions as Model
const messages = () => store.messages as Model
const steered = () => mocks.steered as InboxCall[]
const requests = () => mocks.requests as TurnRequest[]
const send = (sessionId: string, text: string, extra: { fileIds?: string[]; clientId?: string } = {}) => sendMaddoxMessage(sessionId, { text, ...extra }, 'local', MADDOX_OWNER_SCOPE)
const steerOf = (id: string) => messages().docs.find((doc) => String(doc._id) === id)?.steer as { state: string; inboxId?: string | null; absorbedBy?: string | null; attempts?: number } | undefined
const replies = () => messages().docs.filter((doc) => doc.role === 'assistant')
const idle = (sessionId: string, count = 1) =>
  vi.waitFor(() => {
    expect(replies()).toHaveLength(count)
    expect(isTurnActive(sessionId)).toBe(false)
  }, 10_000)
/** Tick depois do intervalo entre as tentativas. */
const later = () => new Date(Date.now() + STEER_RETRY_MAX_MS)
/** O OpenCode entrega ao modelo o que está na caixa de entrada. */
const deliverAll = async (hooks: TurnHooks) => {
  for (const id of [...mocks.inbox]) {
    mocks.inbox.delete(id)
    mocks.sessionMessages.add(id)
    await hooks.onInboxDelivered?.(id)
  }
}
const deferred = () => {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => (resolve = done))
  return { promise, resolve }
}

async function newSession(extra: Doc = {}): Promise<string> {
  const doc = await sessions().create({ title: 'Nova sessão', summary: '', titleSource: 'auto', status: 'idle', nextSeq: 1, messageCount: 0, lastMessageAt: new Date(), clientId: null, userId: 'local', agent: 'maddox', opencodeSessionId: 'ses_oc', modelOverride: null, pendingRequests: [], ...extra })
  return String(doc._id)
}

vi.setConfig({ testTimeout: 20_000 })

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(mocks, { requests: [], steered: [], steer: null, offline: false, available: true, configured: true, openSessions: new Set(['ses_oc']), active: {}, gate: null })
  mocks.assertClientEnabled.mockResolvedValue({ enabled: true, disabledTools: [] })
  mocks.inbox.clear()
  mocks.sessionMessages.clear()
  for (const model of [sessions(), messages(), store.files as Model]) model.docs.splice(0)
})

describe('mensagem durante a execução (Agente Maddox)', () => {
  it('entra no turno em andamento, na ordem, e fica dentro da resposta', async () => {
    const sessionId = await newSession()
    const ids: string[] = []
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      hooks.publish?.({ type: 'text', text: 'Olhando.' })
      ids.push((await send(sessionId, 'só o CRM')).id, (await send(sessionId, 'e ordene')).id)
      await vi.waitFor(() => expect(steered()).toHaveLength(2))
      await deliverAll(hooks)
      hooks.publish?.({ type: 'text', text: 'Feito.' })
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await send(sessionId, 'Liste as tarefas')
    await idle(sessionId)
    expect(requests()).toHaveLength(1)
    expect(steered().map((item) => item.text)).toEqual(['só o CRM', 'e ordene'])
    expect(steered().every((item) => item.id.startsWith('msg_'))).toBe(true)
    expect((replies()[0]!.parts as { type: string }[]).map((part) => part.type)).toEqual(['text', 'steer', 'steer', 'text'])
    expect(ids.map((id) => steerOf(id)?.state)).toEqual(['delivered', 'delivered'])
  })

  it('anexo vai junto da mensagem', async () => {
    const sessionId = await newSession()
    const { Types } = await import('mongoose')
    const file = await (store.files as Model).create({ sessionId: new Types.ObjectId(sessionId), name: 'tela.png', mediaType: 'image/png', size: 3, key: 'k', pending: true, ready: true, messageId: null })
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      await send(sessionId, 'veja', { fileIds: [String(file._id)] })
      await vi.waitFor(() => expect(steered()).toHaveLength(1))
      await deliverAll(hooks)
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await send(sessionId, 'Oi')
    await idle(sessionId)
    expect(steered()[0]!.files[0]!.uri).toMatch(/^data:image\/png;base64,/)
  })

  it('enviada na preparação do turno: espera o OpenCode aceitar o prompt e só então entra', async () => {
    const sessionId = await newSession()
    const gate = deferred()
    mocks.gate = gate.promise
    let before = -1
    mocks.scenario = (async (hooks) => {
      before = steered().length
      hooks.onAccepted?.()
      await vi.waitFor(() => expect(steered()).toHaveLength(1))
      await deliverAll(hooks)
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await send(sessionId, 'Primeira')
    const second = await send(sessionId, 'Segunda')
    expect(steerOf(second.id)).toMatchObject({ state: 'pending' })
    gate.resolve()
    await idle(sessionId)
    expect(before).toBe(0)
    expect(requests().map((item) => item.text)).toEqual(['Primeira'])
    expect(steerOf(second.id)).toMatchObject({ state: 'delivered' })
  })

  it('troca de modelo: a não entregue sai da caixa e entra na execução do fallback, uma vez', async () => {
    const sessionId = await newSession()
    let run = 0
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      if (run++ === 0) {
        await send(sessionId, 'mais isto')
        await vi.waitFor(() => expect(mocks.inbox.size).toBe(1))
        return { outcome: 'failed', message: 'Limite de uso', failure: 'model', limited: true }
      }
      await vi.waitFor(() => expect(steered()).toHaveLength(2))
      expect(mocks.inbox.size).toBe(1)
      await deliverAll(hooks)
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await send(sessionId, 'Oi')
    await idle(sessionId)
    expect(requests().map((item) => item.agent.model)).toEqual(['anthropic/claude', 'openai/gpt'])
    expect(mocks.sessionMessages.size).toBe(1)
    expect(messages().docs.find((doc) => doc.text === 'mais isto')!.steer).toMatchObject({ state: 'delivered' })
  })

  it('aguardando confirmação: aceita sem decidir o card e entrega depois da decisão', async () => {
    const sessionId = await newSession()
    const decided = deferred()
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      await hooks.onPermission?.({ id: 'p1', action: 'bash', resources: ['rm -rf build'], message: null, toolCallId: null } as never)
      await decided.promise
      await hooks.onPermissionClosed?.('p1')
      await vi.waitFor(() => expect(mocks.inbox.size).toBe(1))
      await deliverAll(hooks)
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await send(sessionId, 'Limpe')
    await vi.waitFor(() => expect(sessions().docs[0]).toMatchObject({ status: 'awaiting_confirmation' }))
    const second = await send(sessionId, 'sim, pode')
    expect(sessions().docs[0]).toMatchObject({ status: 'awaiting_confirmation', pendingRequests: [expect.objectContaining({ id: 'p1' })] })
    expect(steerOf(second.id)?.state).toBe('pending')
    await decideMaddoxPermission('p1', 'confirm', 'local', MADDOX_OWNER_SCOPE)
    decided.resolve()
    await idle(sessionId)
    expect(steerOf(second.id)?.state).toBe('delivered')
  })
})

describe('mensagem não entregue até o fim da execução', () => {
  it('sai da caixa de entrada e abre um turno só, com todas na ordem', async () => {
    const sessionId = await newSession()
    let run = 0
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      if (run++ > 0) return { outcome: 'succeeded' }
      await send(sessionId, 'segunda')
      await send(sessionId, 'terceira')
      await vi.waitFor(() => expect(mocks.inbox.size).toBe(2))
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await send(sessionId, 'primeira')
    await idle(sessionId, 2)
    expect(mocks.inbox.size).toBe(0)
    expect(requests().map((item) => item.text)).toEqual(['primeira', 'segunda\n\nterceira'])
    expect(messages().docs.filter((doc) => doc.steer).map((doc) => (doc.steer as { state: string }).state)).toEqual(['turn', 'turn'])
  })

  it('Parar: a pendente é respondida no turno seguinte', async () => {
    const sessionId = await newSession()
    let run = 0
    mocks.scenario = (async (hooks, request) => {
      hooks.onAccepted?.()
      if (run++ > 0) return { outcome: 'succeeded' }
      await send(sessionId, 'na verdade, isto')
      await interruptMaddoxSession(sessionId, MADDOX_OWNER_SCOPE)
      expect(request.signal.aborted).toBe(true)
      return { outcome: 'interrupted' }
    }) satisfies Scenario
    await send(sessionId, 'Oi')
    await idle(sessionId, 2)
    expect(replies().map((doc) => doc.status)).toEqual(['interrupted', 'complete'])
    expect(requests()[1]!.text).toBe('na verdade, isto')
  })

  it('o envio ficou sem resposta mas chegou à sessão: não repete o texto', async () => {
    const sessionId = await newSession()
    let run = 0
    mocks.steer = async () => {
      // O OpenCode recebeu e acordou a sessão, mas a resposta HTTP se perdeu.
      mocks.sessionMessages.add(steered().at(-1)!.id)
      mocks.active = { ses_oc: { type: 'running' } }
      throw new Error('conexão caiu')
    }
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      if (run++ > 0) return { outcome: 'succeeded' }
      await send(sessionId, 'texto único')
      await vi.waitFor(() => expect(steered()).toHaveLength(1))
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await send(sessionId, 'Oi')
    await idle(sessionId, 2)
    // A execução que ninguém acompanhava para, e o turno seguinte pede a resposta.
    expect(mocks.interrupt).toHaveBeenCalledWith({ sessionID: 'ses_oc' })
    expect(requests()[1]!.text).not.toContain('texto único')
    expect(requests()[1]!.text).toContain('Responda às mensagens acima')
  })

  const stuck = async (sessionId: string) => {
    const { Types } = await import('mongoose')
    return messages().create({ sessionId: new Types.ObjectId(sessionId), seq: 1, role: 'user', kind: 'message', text: 'esperava', files: [], parts: [], modelMessages: '[]', status: 'complete', steer: { turnId: 'x', state: 'pending', origin: 'app', inboxId: 'msg_velha' }, createdAt: new Date(Date.now() - 60_000) })
  }

  it.each([
    ['tinha recebido', true, 'Responda às mensagens acima'],
    ['não tinha recebido', false, 'esperava'],
  ])('OpenCode fora do ar na conferência: ela segue pendente e volta quando ele responde (%s)', async (_, received, expected) => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    if (received) mocks.sessionMessages.add('msg_velha')
    else mocks.inbox.add('msg_velha')
    mocks.offline = true
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(0)
    expect(replies()).toHaveLength(0)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'pending', inboxId: 'msg_velha' })

    // Uma mensagem nova nesse estado falha, sem levar embora a que esperava.
    await send(sessionId, 'e agora?')
    await idle(sessionId)
    expect(replies()[0]!.status).toBe('error')
    expect(requests()).toHaveLength(0)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'pending', inboxId: 'msg_velha' })

    mocks.offline = false
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests()).toHaveLength(1)
    expect(requests()[0]!.text).toContain(expected)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
    expect(await recoverPendingSteers()).toBe(0)
  })

  it('OpenCode fora do ar já na checagem de disponibilidade: segue pendente e o tick seguinte a responde uma vez', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    mocks.inbox.add('msg_velha')
    Object.assign(mocks, { available: false, offline: true })
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(0)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'pending', inboxId: 'msg_velha' })

    Object.assign(mocks, { available: true, offline: false })
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(requests().map((item) => item.text)).toEqual(['esperava'])
    expect(mocks.inbox.size).toBe(0)
    expect(await recoverPendingSteers()).toBe(0)
  })

  it('OpenCode não configurado não se resolve sozinho: o motivo fica na mensagem', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    Object.assign(mocks, { available: false, configured: false })
    expect(await recoverPendingSteers()).toBe(0)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'failed', error: 'O OpenCode não respondeu' })
  })

  it('a sessão conferida some antes do envio: a sessão nova recebe o texto e o anexo', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    const { Types } = await import('mongoose')
    const file = await (store.files as Model).create({ sessionId: new Types.ObjectId(sessionId), name: 'tela.png', mediaType: 'image/png', size: 3, key: 'k', pending: false, ready: true, messageId: doc._id })
    await messages().updateOne({ _id: doc._id }, { $set: { files: [{ id: String(file._id), name: 'tela.png', mediaType: 'image/png', size: 3 }] } })
    // Entregue na sessão antiga, que não existe mais quando o turno começa.
    mocks.sessionMessages.add('msg_velha')
    mocks.openSessions.clear()
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(requests()[0]).toMatchObject({ sessionId: 'ses_nova', text: expect.stringContaining('esperava') })
    expect(requests()[0]!.files![0]!.uri).toMatch(/^data:image\/png;base64,/)
  })

  it('falha antes de o OpenCode aceitar: gravar o erro não confirma a mensagem, e o tick a reenvia', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    let run = 0
    mocks.scenario = (async (hooks) => {
      if (run++ === 0) return { outcome: 'failed', message: 'O OpenCode recusou a mensagem' }
      hooks.onAccepted?.()
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(replies()[0]!.status).toBe('error')
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'pending', absorbedBy: null, attempts: 1 })
    // Só depois do intervalo.
    expect(await recoverPendingSteers()).toBe(0)
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests().map((item) => item.text)).toEqual(['esperava', 'esperava'])
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
  })

  it('a resposta do envio de abertura se perde, mas ele chegou: a execução solta para e o texto não se repete', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    let run = 0
    mocks.scenario = (async (hooks, request) => {
      if (run++ === 0) {
        mocks.sessionMessages.add(request.messageId!)
        return { outcome: 'failed', message: 'conexão caiu', failure: 'model' }
      }
      hooks.onAccepted?.()
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    // Nem o modelo de fallback recebe o texto outra vez.
    expect(requests()).toHaveLength(1)
    expect(mocks.interrupt).toHaveBeenCalledWith({ sessionID: 'ses_oc' }, expect.anything())
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'pending', inboxId: requests()[0]!.messageId })
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests()[1]!.text).toContain('Responda às mensagens acima')
    expect(requests()[1]!.text).not.toContain('esperava')
  })

  it('a resposta terminou antes de o envio falhar: a conferência confirma a mensagem e nenhum outro turno abre', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    mocks.scenario = (async (hooks, request) => {
      mocks.sessionMessages.add(request.messageId!)
      hooks.publish?.({ type: 'text', text: 'Respondido.' })
      return { outcome: 'succeeded', unacknowledged: true }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(replies()[0]).toMatchObject({ status: 'complete', text: 'Respondido.' })
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
    expect(await recoverPendingSteers(later())).toBe(0)
    expect(requests()).toHaveLength(1)
  })

  it('a resposta terminou e o OpenCode caiu antes da conferência: o tick confere depois, sem responder de novo', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    mocks.scenario = (async (_hooks, request) => {
      mocks.sessionMessages.add(request.messageId!)
      mocks.offline = true
      return { outcome: 'succeeded', unacknowledged: true }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'pending', absorbedBy: String(replies()[0]!._id) })
    expect(await recoverPendingSteers(later())).toBe(0)
    mocks.offline = false
    expect(await recoverPendingSteers(later())).toBe(0)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
    expect(requests()).toHaveLength(1)
    expect(replies()).toHaveLength(1)
  })

  /** O processo cai logo depois de gravar a resposta: nada do que viria em seguida chega ao banco. */
  const crashAfterReply = () => {
    const model = messages()
    const create = model.create
    const spy = vi.spyOn(model, 'create').mockImplementation(async (doc: Doc) => {
      await create(doc)
      spy.mockRestore()
      throw new Error('processo caiu')
    })
  }

  it('o processo cai entre gravar a resposta e registrar a conferência: a mensagem não é respondida de novo', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    mocks.scenario = (async (_hooks, request) => {
      mocks.sessionMessages.add(request.messageId!)
      mocks.offline = true
      crashAfterReply()
      return { outcome: 'succeeded', unacknowledged: true }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'pending' })
    // Sem conferir, nada abre; quando o OpenCode volta, a resposta gravada basta.
    expect(await recoverPendingSteers(later())).toBe(0)
    mocks.offline = false
    expect(await recoverPendingSteers(later())).toBe(0)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
    expect(requests()).toHaveLength(1)
    expect(replies()).toHaveLength(1)
  })

  it('o processo cai com o envio confirmado só na memória: a resposta gravada leva a confirmação', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    const lost = vi.spyOn(messages(), 'updateMany')
    mocks.scenario = (async (hooks, request) => {
      mocks.sessionMessages.add(request.messageId!)
      lost.mockRejectedValueOnce(new Error('banco caiu'))
      hooks.onAccepted?.()
      crashAfterReply()
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    lost.mockRestore()
    expect(await recoverPendingSteers(later())).toBe(0)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
    expect(requests()).toHaveLength(1)
  })

  it.each([
    ['o turno termina normalmente', false],
    ['o processo cai depois de gravar o erro', true],
  ])('a resposta de uma tentativa não vale para a seguinte: o envio novo chegou e falhou sem responder (%s)', async (_, crash) => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    // 1ª: uma execução termina com sucesso, sem prova do envio e sem conferência.
    mocks.scenario = (async () => {
      mocks.offline = true
      return { outcome: 'succeeded', unacknowledged: true }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    // 2ª: a conferência mostra que o 1º envio não chegou; o novo chega, mas a execução falha antes de responder.
    mocks.offline = false
    mocks.scenario = (async (_hooks, request) => {
      mocks.sessionMessages.add(request.messageId!)
      mocks.offline = true
      if (crash) crashAfterReply()
      return { outcome: 'failed', message: 'modelo caiu', unacknowledged: true }
    }) satisfies Scenario
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests()[1]!.messageId).not.toBe(requests()[0]!.messageId)
    // 3ª: ela continua sem resposta e abre outro turno.
    mocks.offline = false
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 3)
    expect(requests()[2]!.text).toContain('Responda às mensagens acima')
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
  })

  it('mensagem que já estava na sessão: a execução terminada sem o prompt deste turno não conta como resposta', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    await messages().updateOne({ _id: doc._id }, { $set: { 'steer.inboxId': 'msg_antiga' } })
    mocks.sessionMessages.add('msg_antiga')
    // O prompt que pede a resposta não chega, e a execução que terminou era outra.
    mocks.scenario = (async () => {
      mocks.offline = true
      return { outcome: 'succeeded', unacknowledged: true }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    mocks.offline = false
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests()[1]!.text).toContain('Responda às mensagens acima')
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
  })

  it('mensagem nova com a conferência ainda pendente: espera na fila, e a já respondida não é respondida de novo', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    mocks.scenario = (async (_hooks, request) => {
      mocks.sessionMessages.add(request.messageId!)
      mocks.offline = true
      return { outcome: 'succeeded', unacknowledged: true }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    const seq = doc.seq
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    const next = await send(sessionId, 'e agora?')
    expect(next).toMatchObject({ text: 'e agora?', steer: { state: 'pending', turnId: String(replies()[0]!._id) } })
    expect(isTurnActive(sessionId)).toBe(false)
    expect(sessions().docs[0]).toMatchObject({ status: 'idle' })
    expect(messages().docs.find((item) => item._id === doc._id)).toMatchObject({ seq, steer: { state: 'pending', absorbedBy: String(replies()[0]!._id) } })
    mocks.offline = false
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
    expect(requests()).toHaveLength(2)
    expect(requests()[1]!.text).toBe('e agora?')
  })

  /** A mensagem `esperava` abriu um turno; terminou outra execução, e a conferência do envio dela não respondeu. */
  const uncertain = async (during?: (sessionId: string) => Promise<unknown>) => {
    const sessionId = await newSession({ nextSeq: 2 })
    await stuck(sessionId)
    mocks.scenario = (async () => {
      await during?.(sessionId)
      mocks.offline = true
      return { outcome: 'succeeded', unacknowledged: true }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    return sessionId
  }

  it('mensagem nova durante a conferência, e a primeira nunca chegou: nenhuma passa à frente dela, e um turno só leva todas na ordem', async () => {
    const sessionId = await uncertain((id) => send(id, 'segunda'))
    await send(sessionId, 'terceira')
    expect(isTurnActive(sessionId)).toBe(false)
    expect(requests()).toHaveLength(1)
    expect(await recoverPendingSteers(later())).toBe(0)
    mocks.offline = false
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests()).toHaveLength(2)
    expect(requests()[1]!.text).toBe('esperava\n\nsegunda\n\nterceira')
    expect(steered()).toHaveLength(0)
    expect(messages().docs.filter((doc) => doc.steer).map((doc) => (doc.steer as { state: string }).state)).toEqual(['turn', 'turn', 'turn'])
    expect(await recoverPendingSteers(later())).toBe(0)
  })

  it('o OpenCode já voltou quando a mensagem nova chega: ela abre o turno com as anteriores, na ordem', async () => {
    const sessionId = await uncertain((id) => send(id, 'segunda'))
    mocks.offline = false
    await send(sessionId, 'terceira')
    await idle(sessionId, 2)
    expect(requests()[1]!.text).toBe('esperava\n\nsegunda\n\nterceira')
  })

  it('aviso do sistema durante a conferência: abre sozinho, e o que é enviado nesse turno também espera a vez', async () => {
    const sessionId = await uncertain((id) => send(id, 'segunda'))
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      await send(sessionId, 'terceira')
      await send(sessionId, 'quarta')
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await queueMaddoxFollowUp(sessionId, { kind: 'notice', text: 'Aviso: deploy concluído' })
    await idle(sessionId, 2)
    expect(requests()[1]!.text).toBe('Aviso: deploy concluído')
    expect(steered()).toHaveLength(0)
    mocks.offline = false
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 3)
    expect(requests()[2]!.text).toBe('esperava\n\nsegunda\n\nterceira\n\nquarta')
  })

  it('a não respondida que iria junto da mensagem nova volta à fila com ela', async () => {
    const sessionId = await uncertain((id) => send(id, 'segunda'))
    await messages().updateOne({ text: 'segunda' }, { $set: { 'steer.state': 'failed', 'steer.error': 'parado' } })
    await send(sessionId, 'terceira')
    mocks.offline = false
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests()[1]!.text).toBe('esperava\n\nsegunda\n\nterceira')
  })

  it('aviso que falha antes do aceite não leva as anteriores à que está em conferência, e a ordem da fila não muda', async () => {
    const sessionId = await uncertain()
    const { Types } = await import('mongoose')
    await messages().create({ sessionId: new Types.ObjectId(sessionId), seq: 0, role: 'user', kind: 'message', text: 'parada', files: [], parts: [], modelMessages: '[]', status: 'complete', steer: { turnId: 'w', state: 'failed', origin: 'app', error: 'parado' }, createdAt: new Date(Date.now() - 90_000) })
    await send(sessionId, 'terceira')
    mocks.scenario = (async () => ({ outcome: 'failed', message: 'O OpenCode recusou a mensagem' })) satisfies Scenario
    await queueMaddoxFollowUp(sessionId, { kind: 'notice', text: 'Aviso: deploy concluído' })
    await idle(sessionId, 2)
    expect(new Set(requests().slice(1).map((item) => item.text))).toEqual(new Set(['Aviso: deploy concluído']))
    const opened = requests().length
    mocks.offline = false
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 3)
    expect(requests().slice(opened).map((item) => item.text)).toEqual(['parada\n\nesperava\n\nterceira'])
  })

  it('falha ao gravar a mensagem nova: a não respondida continua parada até um envio ser aceito', async () => {
    const sessionId = await uncertain((id) => send(id, 'segunda'))
    await messages().updateOne({ text: 'segunda' }, { $set: { 'steer.state': 'failed', 'steer.error': 'parado' } })
    const segunda = () => messages().docs.find((doc) => doc.text === 'segunda')!.steer
    vi.spyOn(messages(), 'create').mockRejectedValueOnce(new Error('banco caiu'))
    await expect(send(sessionId, 'terceira', { clientId: 'envio-1' })).rejects.toThrow('banco caiu')
    expect(messages().docs.some((doc) => doc.text === 'terceira')).toBe(false)
    expect(segunda()).toMatchObject({ state: 'failed', error: 'parado' })
    mocks.offline = false
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests()[1]!.text).toBe('esperava')
    expect(segunda()).toMatchObject({ state: 'failed', error: 'parado' })
    expect(await recoverPendingSteers(later())).toBe(0)
    await send(sessionId, 'terceira', { clientId: 'envio-1' })
    await idle(sessionId, 3)
    expect(requests()[2]!.text).toBe('segunda\n\nterceira')
  })

  it.each(['reativar a não respondida', 'apagar a lista'])('falha ao %s depois de gravar a mensagem nova: ela foi aceita, e a fila só anda com as duas, na ordem', async (step) => {
    const sessionId = await uncertain((id) => send(id, 'segunda'))
    await messages().updateOne({ text: 'segunda' }, { $set: { 'steer.state': 'failed', 'steer.error': 'parado' } })
    const model = messages()
    const updateMany = model.updateMany
    const spy = vi.spyOn(model, 'updateMany').mockImplementation(async (filter, update) => {
      if (step.startsWith('reativar') ? filter['steer.state'] === 'failed' : 'steer.requeue' in (update.$set as Doc)) throw new Error('banco caiu')
      return updateMany(filter, update)
    })
    const sent = await send(sessionId, 'terceira', { clientId: 'envio-1' })
    expect((await send(sessionId, 'terceira', { clientId: 'envio-1' })).id).toBe(sent.id)
    mocks.offline = false
    expect(await recoverPendingSteers(later())).toBe(0)
    expect(requests()).toHaveLength(1)
    spy.mockRestore()
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests()[1]!.text).toBe('esperava\n\nsegunda\n\nterceira')
    expect(messages().docs.some((doc) => (doc.steer as { requeue?: string[] } | undefined)?.requeue)).toBe(false)
  })

  it('enviada durante o turno de um aviso, com a conferência pendente: a não respondida também volta à fila com ela', async () => {
    const sessionId = await uncertain((id) => send(id, 'segunda'))
    await messages().updateOne({ text: 'segunda' }, { $set: { 'steer.state': 'failed', 'steer.error': 'parado' } })
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      await send(sessionId, 'terceira')
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await queueMaddoxFollowUp(sessionId, { kind: 'notice', text: 'Aviso: deploy concluído' })
    await idle(sessionId, 2)
    mocks.offline = false
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 3)
    expect(requests()[2]!.text).toBe('esperava\n\nsegunda\n\nterceira')
  })

  it('a execução que terminou era outra: a mensagem não chegou e é respondida no turno seguinte', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    let run = 0
    mocks.scenario = (async (hooks) => {
      if (run++ === 0) return { outcome: 'succeeded', unacknowledged: true }
      hooks.onAccepted?.()
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'pending' })
    expect(await recoverPendingSteers(later())).toBe(1)
    await idle(sessionId, 2)
    expect(requests()[1]!.text).toBe('esperava')
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
  })

  it.each([
    ['falha passageira: segue tentando e é respondida quando o OpenCode volta', false],
    ['recusa definitiva: para no terceiro turno', true],
  ])('três turnos sem o OpenCode aceitar — %s', async (_, refused) => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    mocks.scenario = (async () => ({ outcome: 'failed', message: 'não enviou', refused })) satisfies Scenario
    for (let attempt = 1; attempt <= 3; attempt++) {
      expect(await recoverPendingSteers(later())).toBe(1)
      await idle(sessionId, attempt)
    }
    expect(steerOf(String(doc._id))).toMatchObject({ state: refused ? 'failed' : 'pending', attempts: 3 })
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers(later())).toBe(refused ? 0 : 1)
    if (refused) return
    await idle(sessionId, 4)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'turn' })
  })

  it('o envio de abertura foi recusado: o modelo de fallback recebe texto e um id novo', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    await stuck(sessionId)
    let run = 0
    mocks.scenario = (async (hooks) => {
      if (run++ === 0) return { outcome: 'failed', message: 'recusou', failure: 'model' }
      hooks.onAccepted?.()
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(requests()).toHaveLength(2)
    expect(requests()[1]!.text).toContain('esperava')
    expect(requests()[1]!.messageId).not.toBe(requests()[0]!.messageId)
  })

  it('até o OpenCode aceitar o prompt, a mensagem que abre o turno continua recuperável', async () => {
    const sessionId = await newSession({ nextSeq: 2 })
    const doc = await stuck(sessionId)
    const gate = deferred()
    mocks.gate = gate.promise
    let before: unknown
    mocks.scenario = (async (hooks) => {
      before = { ...steerOf(String(doc._id)) }
      hooks.onAccepted?.()
      await vi.waitFor(() => expect(steerOf(String(doc._id))?.state).toBe('turn'))
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'pending', inboxId: 'msg_velha' })
    gate.resolve()
    await idle(sessionId)
    // O id do novo envio já está gravado antes de ele sair.
    expect(requests()[0]!.messageId).toMatch(/^msg_/)
    expect(before).toMatchObject({ state: 'pending', inboxId: requests()[0]!.messageId })
  })

  it('portal: acesso revogado antes da entrega, a mensagem não chega ao OpenCode', async () => {
    const { Types } = await import('mongoose')
    const clientId = new Types.ObjectId()
    const actor = { userId: 'user-1', isAdmin: false, displayName: 'Ana', client: { _id: clientId, name: 'ACME', slug: 'acme' }, user: { _id: 'user-1', name: 'Ana' } }
    mocks.clientActorFor.mockResolvedValue(actor)
    const scope = { kind: 'client', actor, agent: 'maddox' } as never
    const sessionId = await newSession({ clientId, userId: 'user-1' })
    let id = ''
    mocks.scenario = (async (hooks) => {
      id = (await sendMaddoxMessage(sessionId, { text: 'mais uma' }, 'user-1', scope)).id
      mocks.assertClientEnabled.mockRejectedValue(new DomainError(403, 'sem acesso', 'NO_ACCESS'))
      hooks.onAccepted?.()
      return { outcome: 'succeeded' }
    }) satisfies Scenario
    await sendMaddoxMessage(sessionId, { text: 'Oi' }, 'user-1', scope)
    await vi.waitFor(() => expect(steerOf(id)?.state).toBe('failed'), 10_000)
    expect(steered()).toHaveLength(0)
    expect(requests()).toHaveLength(1)
  })

  it('portal: acesso revogado na preparação do turno seguinte, o prompt de abertura não sai', async () => {
    const { Types } = await import('mongoose')
    const clientId = new Types.ObjectId()
    const actor = { userId: 'user-1', isAdmin: false, displayName: 'Ana', client: { _id: clientId, name: 'ACME', slug: 'acme' }, user: { _id: 'user-1', name: 'Ana' } }
    mocks.clientActorFor.mockResolvedValue(actor)
    const sessionId = await newSession({ clientId, userId: 'user-1', nextSeq: 2 })
    const doc = await stuck(sessionId)
    const gate = deferred()
    mocks.gate = gate.promise
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    mocks.assertClientEnabled.mockRejectedValue(new DomainError(403, 'sem acesso', 'NO_ACCESS'))
    gate.resolve()
    await idle(sessionId)
    expect(requests()).toHaveLength(0)
    expect(steerOf(String(doc._id))).toMatchObject({ state: 'failed', error: 'sem acesso' })
  })

  it('portal: acesso revogado depois do primeiro prompt, o modelo de fallback não recebe a mensagem', async () => {
    const { Types } = await import('mongoose')
    const clientId = new Types.ObjectId()
    const actor = { userId: 'user-1', isAdmin: false, displayName: 'Ana', client: { _id: clientId, name: 'ACME', slug: 'acme' }, user: { _id: 'user-1', name: 'Ana' } }
    mocks.clientActorFor.mockResolvedValue(actor)
    const sessionId = await newSession({ clientId, userId: 'user-1', nextSeq: 2 })
    await stuck(sessionId)
    mocks.scenario = (async (hooks) => {
      hooks.onAccepted?.()
      mocks.assertClientEnabled.mockRejectedValue(new DomainError(403, 'sem acesso', 'NO_ACCESS'))
      return { outcome: 'failed', message: 'modelo caiu', failure: 'model' }
    }) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(requests()).toHaveLength(1)
    expect(replies()[0]).toMatchObject({ status: 'error', error: 'sem acesso' })
  })

  it('servidor reiniciado: o tick tira a mensagem da caixa antes de reenviá-la', async () => {
    const { Types } = await import('mongoose')
    const sessionId = await newSession({ status: 'running', nextSeq: 2 })
    mocks.inbox.add('msg_velha')
    await messages().create({ sessionId: new Types.ObjectId(sessionId), seq: 1, role: 'user', kind: 'message', text: 'esperava', files: [], parts: [], modelMessages: '[]', status: 'complete', steer: { turnId: 'x', state: 'pending', origin: 'app', inboxId: 'msg_velha' }, createdAt: new Date(Date.now() - 60_000) })
    mocks.scenario = (async (hooks) => (hooks.onAccepted?.(), { outcome: 'succeeded' })) satisfies Scenario
    expect(await recoverPendingSteers()).toBe(1)
    await idle(sessionId)
    expect(mocks.inbox.size).toBe(0)
    expect(requests().map((item) => item.text)).toEqual(['esperava'])
  })
})
