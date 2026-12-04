import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { memoryModel, type Doc } from '../../helpers/memory-model'

const mocks = vi.hoisted(() => ({
  queueFollowUp: vi.fn(async () => {}),
  execute: vi.fn(async (input: { id: string }) => ({ deleted: input.id })),
  recordAudit: vi.fn(async () => {}),
  resolveMcpTool: vi.fn(),
  routineAllowed: vi.fn(async () => {}),
  routineSecrets: vi.fn(async () => ({ list: () => [], value: () => 'segredo', markUsed: () => {} })),
}))

const store = vi.hoisted(() => ({ messages: null as unknown, actions: null as unknown }))
vi.mock('@/lib/db/models/Opex', () => {
  const withUpdate = () => {
    const model = memoryModel()
    return Object.assign(model, { findByIdAndUpdate: (id: string, update: Doc) => model.findOneAndUpdate({ _id: id }, update) })
  }
  store.messages = withUpdate()
  store.actions = withUpdate()
  return { OpexMessage: store.messages, OpexPendingAction: store.actions, OpexSession: memoryModel() }
})
vi.mock('@/lib/db', () => ({ dbConnect: async () => {}, recordAudit: mocks.recordAudit, AcaoAuditoria: { EXECUTAR: 'EXECUTAR', ABORTAR: 'ABORTAR' } }))
vi.mock('@/features/opex-agent/server/sessions', () => ({
  opexDb: async () => {},
  publishSessionUpdated: async () => {},
  // A ação só é decidida por quem enxerga a sessão dona (escopo do dono nestes casos).
  loadSession: async () => ({ _id: 'a'.repeat(24), clientId: null, userId: 'local' }),
}))
vi.mock('@/features/opex-agent/server/runner', () => ({ queueFollowUp: mocks.queueFollowUp }))
vi.mock('ai', () => ({ dynamicTool: (def: unknown) => def }))
const tool = { name: 'delete_thing', group: 'tasks', label: 'Excluir', risk: 'destructive', description: 'd', input: z.object({ id: z.string() }), summarize: (input: { id: string }) => `Excluir ${input.id}`, execute: mocks.execute }
vi.mock('@/features/opex-agent/server/mcp/tools', () => ({ resolveMcpTool: mocks.resolveMcpTool }))
vi.mock('@/features/routine-agents/server/chat/turn', () => ({ assertRoutineChatToolAllowed: mocks.routineAllowed, routineChatSecrets: mocks.routineSecrets }))
// Ferramenta que entrega PDF (OPE-222): resultado com URL assinada e o envelope do cartão.
const FILE_ID = '6af650affbe1defce0845967'
const SIGNED = `https://s3.nandoburgos.dev/opex/agent-files/${FILE_ID}/cv.pdf?X-Amz-Credential=a&X-Amz-Signature=b`
const pdfTool = { ...tool, name: 'gerar_pdf', group: 'documents', risk: 'write', chatFiles: true, execute: vi.fn(async () => ({ id: FILE_ID, nome: 'cv.pdf', url: SIGNED, expiraEm: '2026-11-28T18:15:00.000Z', arquivo: { id: FILE_ID, nome: 'cv.pdf', tamanho: 1024, paginas: 1, tipo: 'application/pdf', previaId: null } })) }
// Ferramenta de plugin (OPE-172): a versão em prévia só existe com a prévia do plugin ligada.
const pluginStable = vi.hoisted(() => vi.fn(async () => 'stable'))
const pluginPreview = vi.hoisted(() => vi.fn(async () => 'preview'))
vi.mock('@/features/opex-agent/server/tools/registry', () => ({
  findOpexTool: (name: string, previewPlugins?: ReadonlySet<string>) => {
    if (name === tool.name) return tool
    if (name === pdfTool.name) return pdfTool
    if (name === 'plugin_relogio_apagar') return { ...tool, name, group: 'plugin-tools', execute: previewPlugins?.has('relogio') ? pluginPreview : pluginStable }
    if (name === 'plugin_relogio_novo' && previewPlugins?.has('relogio')) return { ...tool, name, group: 'plugin-tools', execute: pluginPreview }
    return undefined
  },
}))

import { decideAction, requestConfirmation } from '@/features/opex-agent/server/confirmations'
import type { OpexTool } from '@/features/opex-agent/server/tools/define'

type Model = ReturnType<typeof memoryModel>
const actions = () => store.actions as Model
const messages = () => store.messages as Model
const SESSION = 'a'.repeat(24)
const MESSAGE = 'b'.repeat(24)

beforeEach(() => {
  vi.clearAllMocks()
  actions().docs.splice(0)
  messages().docs.splice(0)
})

async function pending(): Promise<string> {
  const confirmation = await requestConfirmation(SESSION, MESSAGE, tool as unknown as OpexTool, { id: 'x1' }, 'call-1')
  await messages().create({ _id: MESSAGE, parts: [{ type: 'tool', id: 'call-1', name: tool.name, state: 'done', output: null, confirmation }] })
  return confirmation.actionId
}

describe('confirmações do Agente Opex', () => {
  it('pedir confirmação grava a pendência com o resumo, sem executar', async () => {
    const actionId = await pending()
    expect(mocks.execute).not.toHaveBeenCalled()
    expect(actions().docs[0]).toMatchObject({ toolName: 'delete_thing', summary: 'Excluir x1', status: 'pending' })
    expect(actionId).toBeTruthy()
  })

  it('confirmar executa a ferramenta, atualiza o card e devolve o resultado ao agente', async () => {
    const actionId = await pending()
    const result = await decideAction(actionId, 'confirm', 'local')
    expect(result.status).toBe('confirmed')
    expect(mocks.execute).toHaveBeenCalledWith({ id: 'x1' }, { sessionId: SESSION, actorId: 'local', scope: { kind: 'owner' } })
    expect((messages().docs[0]!.parts as Doc[])[0]).toMatchObject({ confirmation: { status: 'confirmed' }, output: expect.stringContaining('x1') })
    expect(mocks.queueFollowUp).toHaveBeenCalledWith(SESSION, expect.objectContaining({ kind: 'confirmation', display: 'Confirmado: Excluir x1', text: expect.stringContaining('CONFIRMOU') }))
    expect(actions().docs[0]!.input).toBeNull()
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ acao: 'EXECUTAR' }))
  })

  it('cancelar não executa e avisa o agente; decidir de novo é recusado', async () => {
    const actionId = await pending()
    await decideAction(actionId, 'cancel', 'local')
    expect(mocks.execute).not.toHaveBeenCalled()
    expect(mocks.queueFollowUp).toHaveBeenCalledWith(SESSION, expect.objectContaining({ display: 'Cancelado: Excluir x1', text: expect.stringContaining('CANCELOU') }))
    await expect(decideAction(actionId, 'confirm', 'local')).rejects.toMatchObject({ status: 409, code: 'OPEX_ACTION_DECIDED' })
  })

  it('execução confirmada que falha marca a ação como falha e conta ao agente', async () => {
    mocks.execute.mockRejectedValueOnce(new Error('Storage fora do ar'))
    const actionId = await pending()
    const result = await decideAction(actionId, 'confirm', 'local')
    expect(result).toMatchObject({ status: 'failed', error: 'Storage fora do ar' })
    expect(mocks.queueFollowUp).toHaveBeenCalledWith(SESSION, expect.objectContaining({ text: expect.stringContaining('falhou: Storage fora do ar') }))
  })

  it('confirmação expirada é recusada', async () => {
    const actionId = await pending()
    actions().docs[0]!.expiresAt = new Date(Date.now() - 1000)
    await expect(decideAction(actionId, 'confirm', 'local')).rejects.toMatchObject({ status: 409, code: 'OPEX_ACTION_EXPIRED' })
  })

  it('ferramenta de MCP confirmada: reconecta ao MCP, executa e fecha a conexão', async () => {
    const execute = vi.fn(async () => 'feito')
    const close = vi.fn(async () => {})
    const mcpTool = { ...tool, name: 'mcp_gh_create', group: 'mcp', execute }
    mocks.resolveMcpTool.mockResolvedValue({ tool: mcpTool, close })
    const confirmation = await requestConfirmation(SESSION, MESSAGE, mcpTool as unknown as OpexTool, { id: 'x1' }, 'call-1')
    await messages().create({ _id: MESSAGE, parts: [{ type: 'tool', id: 'call-1', name: mcpTool.name, state: 'done', output: null, confirmation }] })
    const result = await decideAction(confirmation.actionId, 'confirm', 'local')
    expect(result.status).toBe('confirmed')
    expect(mocks.resolveMcpTool).toHaveBeenCalledWith('mcp_gh_create', { kind: 'owner' })
    expect(execute).toHaveBeenCalledWith({ id: 'x1' }, expect.objectContaining({ sessionId: SESSION }))
    expect(close).toHaveBeenCalled()
  })

  it('MCP desabilitado entre o pedido e a decisão: a ação falha com motivo claro', async () => {
    mocks.resolveMcpTool.mockResolvedValue(null)
    const mcpTool = { ...tool, name: 'mcp_gh_create', group: 'mcp' }
    const confirmation = await requestConfirmation(SESSION, MESSAGE, mcpTool as unknown as OpexTool, { id: 'x1' }, 'call-1')
    await messages().create({ _id: MESSAGE, parts: [{ type: 'tool', id: 'call-1', name: mcpTool.name, state: 'done', output: null, confirmation }] })
    const result = await decideAction(confirmation.actionId, 'confirm', 'local')
    expect(result.status).toBe('failed')
    expect(result.error).toContain('O MCP desta ferramenta foi desabilitado')
  })
})

describe('aprovação pedida pelo servidor MCP (OPE-259)', () => {
  const approval = {
    mcp: 'Gmail',
    product: 'Gmail',
    productKey: 'gmail' as const,
    tool: 'get_thread',
    message: '**E-mail** de ana@exemplo.com',
    question: 'Permitir que Opex use get_thread?',
    options: [
      { value: 'ALLOW_ONCE', label: 'Permitir uma vez', kind: 'allow_once' as const },
      { value: 'ALLOW_TOOL_ALWAYS', label: 'Sempre permitir esta ferramenta', kind: 'allow_always' as const },
      { value: 'DENY_ONCE', label: 'Não permitir', kind: 'deny' as const },
    ],
    choice: null,
  }
  const execute = vi.fn(async () => 'lido')
  const close = vi.fn(async () => {})
  const mcpTool = { ...tool, name: 'mcp_gmail_get_thread', group: 'mcp', execute }

  async function pendingApproval(options = approval.options) {
    mocks.resolveMcpTool.mockResolvedValue({ tool: mcpTool, close })
    const confirmation = await requestConfirmation(SESSION, MESSAGE, mcpTool as unknown as OpexTool, { id: 't1' }, 'call-1', [], { ...approval, options })
    await messages().create({ _id: MESSAGE, parts: [{ type: 'tool', id: 'call-1', name: mcpTool.name, state: 'done', output: null, confirmation }] })
    return confirmation
  }

  it('o card leva o desafio e o resumo vem do servidor (produto, ferramenta e pergunta)', async () => {
    const confirmation = await pendingApproval()
    expect(confirmation.approval).toMatchObject({ tool: 'get_thread', options: approval.options })
    expect(confirmation.summary).toBe('Gmail · get_thread: Permitir que Opex use get_thread?')
  })

  it('"Sempre permitir esta ferramenta": executa em modo answer com a escolha e audita só o enum', async () => {
    const confirmation = await pendingApproval()
    const result = await decideAction(confirmation.actionId, 'confirm', 'local', { kind: 'owner' }, 'ALLOW_TOOL_ALWAYS')
    expect(result).toMatchObject({ status: 'confirmed', approval: { choice: 'ALLOW_TOOL_ALWAYS' } })
    // A escolha vai vinculada ao pedido que o dono viu (mensagem, pergunta, opções e conexão).
    expect(execute).toHaveBeenCalledWith({ id: 't1' }, expect.objectContaining({ mcpApproval: { mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS', expected: expect.objectContaining({ message: approval.message, question: approval.question }) } }))
    expect(close).toHaveBeenCalled()
    const audit = (mocks.recordAudit.mock.calls[0] as unknown as [{ depois: Record<string, unknown> }])[0].depois
    expect(audit).toEqual({ acao: 'Gmail · get_thread', ferramenta: 'mcp_gmail_get_thread', situacao: 'confirmed', aprovacao: 'ALLOW_TOOL_ALWAYS' })
    expect(JSON.stringify(audit)).not.toContain('ana@exemplo.com')
    expect(JSON.stringify(audit)).not.toContain('Permitir que Opex')
    expect(mocks.queueFollowUp).toHaveBeenCalledWith(SESSION, expect.objectContaining({ display: expect.stringMatching(/^Permitido: /) }))
  })

  it('Confirmar sem escolha vale "Permitir uma vez"', async () => {
    const confirmation = await pendingApproval()
    await decideAction(confirmation.actionId, 'confirm', 'local')
    expect(execute).toHaveBeenCalledWith({ id: 't1' }, expect.objectContaining({ mcpApproval: expect.objectContaining({ mode: 'answer', choice: 'ALLOW_ONCE' }) }))
  })

  it('"Não permitir" não chama o MCP e manda o agente parar sem tentar outra ferramenta de escrita', async () => {
    const confirmation = await pendingApproval()
    const result = await decideAction(confirmation.actionId, 'confirm', 'local', { kind: 'owner' }, 'DENY_ONCE')
    expect(result.status).toBe('cancelled')
    expect(execute).not.toHaveBeenCalled()
    expect(mocks.resolveMcpTool).not.toHaveBeenCalled()
    expect(mocks.queueFollowUp).toHaveBeenCalledWith(SESSION, expect.objectContaining({ display: expect.stringMatching(/^Não permitido: /), text: expect.stringContaining('não repita a ação nem tente outra ferramenta de escrita') }))
  })

  it('falha da ação aprovada: auditoria sem o texto do erro do servidor', async () => {
    execute.mockRejectedValueOnce(new Error('HTTP 500: Assunto Proposta para ana@exemplo.com'))
    const confirmation = await pendingApproval()
    expect((await decideAction(confirmation.actionId, 'confirm', 'local')).status).toBe('failed')
    const audit = JSON.stringify(mocks.recordAudit.mock.calls)
    expect(audit).not.toContain('ana@exemplo.com')
    expect(audit).not.toContain('Permitir que Opex')
  })

  it('escolha fora das opções do card é 400 e não decide a ação', async () => {
    const confirmation = await pendingApproval()
    await expect(decideAction(confirmation.actionId, 'confirm', 'local', { kind: 'owner' }, 'ALLOW_RESOURCE_ALWAYS')).rejects.toMatchObject({ status: 400, code: 'OPEX_APPROVAL_CHOICE_INVALID' })
    expect(actions().docs[0]).toMatchObject({ status: 'pending' })
    expect(execute).not.toHaveBeenCalled()
  })

  it('portal do cliente (D2): opção persistente é recusada mesmo que o card a tivesse', async () => {
    const confirmation = await pendingApproval()
    const client = { kind: 'client', actor: { userId: 'u1', client: { _id: 'c1' } } } as unknown as Parameters<typeof decideAction>[3]
    await expect(decideAction(confirmation.actionId, 'confirm', 'u1', client, 'ALLOW_TOOL_ALWAYS')).rejects.toMatchObject({ status: 400, code: 'OPEX_APPROVAL_CHOICE_INVALID' })
    expect(execute).not.toHaveBeenCalled()
  })
})

describe('cartão de arquivo na ação confirmada (OPE-222)', () => {
  it('confirmar uma ferramenta que entrega PDF grava o cartão na parte e tira a URL do card, do resultado e do texto ao agente', async () => {
    const confirmation = await requestConfirmation(SESSION, MESSAGE, pdfTool as unknown as OpexTool, { id: 'x1' }, 'call-1')
    await messages().create({ _id: MESSAGE, parts: [{ type: 'tool', id: 'call-1', name: pdfTool.name, state: 'done', output: null, confirmation }] })
    expect((await decideAction(confirmation.actionId, 'confirm', 'local')).status).toBe('confirmed')
    const part = (messages().docs[0]!.parts as Doc[])[0]!
    expect(part.files).toEqual([{ id: FILE_ID, nome: 'cv.pdf', tamanho: 1024, paginas: 1, tipo: 'application/pdf', previaId: null }])
    expect(String(part.output)).not.toMatch(/X-Amz|https?:/)
    expect(String(actions().docs[0]!.result)).not.toMatch(/X-Amz|https?:/)
    const followUp = (mocks.queueFollowUp.mock.calls[0] as unknown as [string, { text: string }])[1].text
    expect(followUp).not.toMatch(/X-Amz|https?:/)
    expect(followUp).toContain('Não escreva link, URL nem caminho do arquivo')
  })

  it('ferramenta sem chatFiles: a parte não ganha cartão', async () => {
    const actionId = await pending()
    await decideAction(actionId, 'confirm', 'local')
    expect((messages().docs[0]!.parts as Doc[])[0]).not.toHaveProperty('files')
  })
})

describe('conversa com um agente rotineiro (OPE-160)', () => {
  const ROUTINE = { kind: 'owner' as const, agent: 'routine' as const, routineAgentId: 'ag1' }

  it('confirmar revalida a ferramenta para o agente e entrega os segredos dele', async () => {
    const actionId = await pending()
    await decideAction(actionId, 'confirm', 'local', ROUTINE)
    expect(mocks.routineAllowed).toHaveBeenCalledWith('ag1', 'delete_thing', undefined)
    expect(mocks.execute).toHaveBeenCalledWith({ id: 'x1' }, expect.objectContaining({ scope: ROUTINE, secrets: expect.objectContaining({ value: expect.any(Function) }) }))
  })

  it('ferramenta que deixou de ser liberada ao agente não executa (falha fechada)', async () => {
    mocks.routineAllowed.mockRejectedValueOnce(new Error('Esta ferramenta não está mais liberada para o agente rotineiro.'))
    const actionId = await pending()
    const result = await decideAction(actionId, 'confirm', 'local', ROUTINE)
    expect(result.status).toBe('failed')
    expect(mocks.execute).not.toHaveBeenCalled()
    expect(mocks.queueFollowUp).toHaveBeenCalledWith(SESSION, expect.objectContaining({ text: expect.stringContaining('não está mais liberada') }))
  })
})

describe('ferramenta de plugin em prévia (OPE-172)', () => {
  async function pendingPlugin(name: string, previewPlugins: string[]) {
    const pluginTool = { ...tool, name, group: 'plugin-tools' }
    const confirmation = await requestConfirmation(SESSION, MESSAGE, pluginTool as unknown as OpexTool, { id: 'x1' }, 'call-1', previewPlugins)
    await messages().create({ _id: MESSAGE, parts: [{ type: 'tool', id: 'call-1', name, state: 'done', output: null, confirmation }] })
    return confirmation.actionId
  }

  it('proposta com a prévia ligada: Confirmar executa a versão preview e o turno seguinte continua nela', async () => {
    const actionId = await pendingPlugin('plugin_relogio_apagar', ['relogio'])
    expect(actions().docs[0]).toMatchObject({ previewPlugins: ['relogio'] })
    const result = await decideAction(actionId, 'confirm', 'local')
    expect(result.status).toBe('confirmed')
    expect(pluginPreview).toHaveBeenCalledTimes(1)
    expect(pluginStable).not.toHaveBeenCalled()
    expect(mocks.queueFollowUp).toHaveBeenCalledWith(SESSION, expect.objectContaining({ kind: 'confirmation', previewPlugins: ['relogio'] }))
  })

  it('ferramenta que só existe na prévia é encontrada na confirmação', async () => {
    const actionId = await pendingPlugin('plugin_relogio_novo', ['relogio'])
    expect((await decideAction(actionId, 'confirm', 'local')).status).toBe('confirmed')
    expect(pluginPreview).toHaveBeenCalledTimes(1)
  })

  it('proposta sem prévia executa a versão estável', async () => {
    const actionId = await pendingPlugin('plugin_relogio_apagar', [])
    await decideAction(actionId, 'confirm', 'local')
    expect(pluginStable).toHaveBeenCalledTimes(1)
    expect(pluginPreview).not.toHaveBeenCalled()
    expect(mocks.queueFollowUp).toHaveBeenCalledWith(SESSION, expect.not.objectContaining({ previewPlugins: expect.anything() }))
  })
})
