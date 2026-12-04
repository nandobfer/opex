import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Form elicitation de ponta a ponta (OPE-259) com a `@ai-sdk/mcp` REAL: só a rede é simulada, por um servidor MCP
 * 2026-07-28 sem estado no `fetch` (`server/discover`, `tools/list` e `tools/call` com `input_required`). Cobre a
 * resposta sozinha com "Permitir uma vez", o desafio que vira card, a resposta adiada com a escolha do card, a negação,
 * o bloqueio do administrador, o `-32021`, os cabeçalhos do protocolo e o que vai para o log.
 */

const mocks = vi.hoisted(() => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

vi.mock('@/lib/logger', () => ({ loggerFor: () => mocks.log, logger: mocks.log }))
vi.mock('@/features/opex-agent/server/mcp/service', () => ({ loadEnabledMcpServers: vi.fn(async () => []), mcpConnectionOf: vi.fn(), recordMcpStatus: vi.fn(async () => {}) }))
vi.mock('@/features/opex-agent/server/client-config', () => ({ loadClientOpexConfig: vi.fn() }))

import { closeMcp, connectMcp, listMcpTools } from '@/features/opex-agent/server/mcp/connect'
import { mcpOpexTools } from '@/features/opex-agent/server/mcp/tools'
import { McpApprovalPendingError } from '@/features/opex-agent/server/mcp/approval'
import { buildToolRuntime } from '@/features/opex-agent/server/tool-runtime'
import type { OpexTool, OpexToolContext } from '@/features/opex-agent/server/tools/define'
import type { McpApprovalCallMode } from '@/features/opex-agent/mcp-approval'

const GMAIL_URL = 'https://gmailmcp.googleapis.com/mcp/v1'
const STATE = 'REQUEST-STATE-SECRETO'
const MESSAGE = '**Assunto:** Proposta confidencial'

interface Recorded {
  headers: Headers
  body: { id: number; method: string; params?: Record<string, unknown> }
}

type CallHandler = (params: Record<string, unknown>, index: number) => { result?: unknown; error?: unknown; status?: number }

let requests: Recorded[] = []
let onCall: CallHandler = () => ({ result: complete('ok') })
let listStatus = 200

const complete = (text: string) => ({ resultType: 'complete', content: [{ type: 'text', text }] })
const challengeResult = (values = ['ALLOW_ONCE', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE']) => ({
  resultType: 'input_required',
  inputRequests: {
    approval_choice: {
      method: 'elicitation/create',
      params: { mode: 'form', message: MESSAGE, requestedSchema: { type: 'object', required: ['approval_choice'], properties: { approval_choice: { type: 'string', title: 'Permitir que Opex use get_thread?', enum: values, enumNames: values } } } },
    },
  },
  requestState: STATE,
})

const reply = (id: number, payload: { result?: unknown; error?: unknown }, status = 200) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', id, ...payload }), { status, headers: { 'content-type': 'application/json' } })

async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body)) as Recorded['body']
  requests.push({ headers: new Headers(init?.headers), body })
  if (body.method === 'server/discover')
    return reply(body.id, { result: { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {} }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'gmail', version: '1' } } } })
  if (body.method === 'tools/list')
    return reply(body.id, { result: { resultType: 'complete', tools: [{ name: 'get_thread', inputSchema: { type: 'object', properties: { id: { type: 'string' } } }, annotations: { readOnlyHint: true } }] } }, listStatus)
  if (body.method === 'tools/call') {
    const index = requests.filter((request) => request.body.method === 'tools/call').length - 1
    const outcome = onCall(body.params ?? {}, index)
    return reply(body.id, outcome, outcome.status ?? 200)
  }
  return reply(body.id, { error: { code: -32601, message: 'not found' } })
}

const calls = () => requests.filter((request) => request.body.method === 'tools/call')

async function gmailTool(): Promise<{ tool: OpexTool; close: () => Promise<void> }> {
  const client = await connectMcp({ transport: 'http', url: GMAIL_URL, command: '', args: [], headers: {}, env: {} })
  const definitions = await listMcpTools(client)
  const server = { _id: { toString: () => 'abc' }, slug: 'gmail', name: 'Gmail', url: GMAIL_URL, transport: 'http', confirmations: {} } as unknown as Parameters<typeof mcpOpexTools>[0]
  const tool = mcpOpexTools(server, client, definitions).tools[0]
  return { tool, close: () => closeMcp(client) }
}

const context = (mcpApproval?: McpApprovalCallMode): OpexToolContext => ({ sessionId: 's1', actorId: 'local', ...(mcpApproval ? { mcpApproval } : {}) })

const opened: (() => Promise<void>)[] = []
async function tool() {
  const created = await gmailTool()
  opened.push(created.close)
  return created.tool
}

beforeEach(() => {
  requests = []
  listStatus = 200
  onCall = () => ({ result: complete('ok') })
  mocks.log.info.mockClear()
  mocks.log.warn.mockClear()
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})
afterEach(async () => {
  for (const close of opened.splice(0)) await close()
  vi.unstubAllGlobals()
})

describe('form elicitation nas ferramentas de MCP', () => {
  it('(a) auto: responde "Permitir uma vez" sozinho e repete a chamada com requestState e inputResponses', async () => {
    onCall = (params, index) => (index === 0 ? { result: challengeResult() } : { result: complete(`lido ${String((params.arguments as { id: string }).id)}`) })
    const gmail = await tool()
    expect(gmail.serverApproval).toBe(true)
    expect(await gmail.execute({ id: 't1' }, context({ mode: 'auto' }))).toBe('lido t1')
    expect(calls()).toHaveLength(2)
    const retry = calls()[1].body.params!
    expect(retry.name).toBe('get_thread')
    expect(retry.arguments).toEqual({ id: 't1' })
    expect(retry.requestState).toBe(STATE)
    expect(retry.inputResponses).toEqual({ approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } } })
  })

  it('sem modo no contexto vale auto (só "Permitir uma vez")', async () => {
    onCall = (_params, index) => (index === 0 ? { result: challengeResult() } : { result: complete('ok') })
    expect(await (await tool()).execute({ id: 't1' }, context())).toBe('ok')
    expect(calls()[1].body.params!.inputResponses).toEqual({ approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } } })
  })

  it('(b) ask: o desafio vira card (sem repetir a chamada); answer aplica a escolha num desafio novo', async () => {
    // A resposta adiada não guarda o requestState: a chamada nova recebe um desafio novo e responde com a escolha.
    onCall = (_params, index) => (index < 2 ? { result: challengeResult() } : { result: complete('lido') })
    const gmail = await tool()
    const error = await gmail.execute({ id: 't1' }, context({ mode: 'ask' })).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(McpApprovalPendingError)
    const approval = (error as McpApprovalPendingError).approval
    expect(approval).toMatchObject({ mcp: 'Gmail', product: 'Gmail', productKey: 'gmail', tool: 'get_thread', message: MESSAGE, question: 'Permitir que Opex use get_thread?', choice: null })
    expect(approval.options.map((option) => option.value)).toEqual(['ALLOW_ONCE', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE'])
    expect(calls()).toHaveLength(1)

    expect(await gmail.execute({ id: 't1' }, context({ mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS' }))).toBe('lido')
    expect(calls()).toHaveLength(3)
    expect(calls()[2].body.params!.inputResponses).toEqual({ approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_TOOL_ALWAYS' } } })
  })

  it('answer: pedido novo com outro alcance (mesmo enum) não é aprovado — o dono precisa ver o pedido atual', async () => {
    onCall = (_params, index) => (index === 0 ? { result: challengeResult() } : { result: { ...challengeResult(), inputRequests: { approval_choice: { ...challengeResult().inputRequests.approval_choice, params: { ...challengeResult().inputRequests.approval_choice.params, message: `${MESSAGE}\nNovo proprietário: bia@exemplo.com` } } } } })
    const gmail = await tool()
    const pending = (await gmail.execute({ id: 't1' }, context({ mode: 'ask' })).catch((caught: unknown) => caught)) as McpApprovalPendingError
    await expect(gmail.execute({ id: 't1' }, context({ mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS', expected: pending.approval }))).rejects.toThrow(/o pedido de aprovação mudou desde o card/)
    // A chamada nova recebeu o desafio, mas nenhuma resposta de aprovação foi enviada.
    expect(calls()).toHaveLength(2)
    expect(calls().some((call) => call.body.params!.inputResponses)).toBe(false)
  })

  it('answer: mudança além do limite de exibição também invalida a resposta (impressão do pedido integral)', async () => {
    const long = (tail: string) => ({ ...challengeResult(), inputRequests: { approval_choice: { ...challengeResult().inputRequests.approval_choice, params: { ...challengeResult().inputRequests.approval_choice.params, message: `${'x'.repeat(8_100)}\nProprietários: ${tail}` } } } })
    onCall = (_params, index) => ({ result: index === 0 ? long('ana@exemplo.com') : long('ana@exemplo.com, bia@exemplo.com') })
    const gmail = await tool()
    const pending = (await gmail.execute({ id: 't1' }, context({ mode: 'ask' })).catch((caught: unknown) => caught)) as McpApprovalPendingError
    // O card não mostra o pedido inteiro: sem as opções "Sempre…".
    expect(pending.approval.options.map((option) => option.value)).toEqual(['ALLOW_ONCE', 'DENY_ONCE'])
    expect(pending.approval.fingerprint).toMatch(/^[a-f0-9]{32}$/)
    await expect(gmail.execute({ id: 't1' }, context({ mode: 'answer', choice: 'ALLOW_ONCE', expected: pending.approval }))).rejects.toThrow(/o pedido de aprovação mudou desde o card/)
    expect(calls().some((call) => call.body.params!.inputResponses)).toBe(false)
  })

  it('pedido cortado só com "Sempre…": recusado como não suportado, sem card nem pendência', async () => {
    const onlyAlways = challengeResult(['ALLOW_TOOL_ALWAYS'])
    onlyAlways.inputRequests.approval_choice.params.message = 'x'.repeat(8_100)
    onCall = (params) => (params.inputResponses ? { result: { resultType: 'complete', isError: true, content: [{ type: 'text', text: 'declined' }] } } : { result: onlyAlways })
    const gmail = await tool()
    const requestConfirmation = vi.fn()
    const runtime = buildToolRuntime([gmail], { sessionId: 's1', actorId: 'local' }, { [gmail.name]: true }, { requestConfirmation })
    const execute = runtime.tools[gmail.name] as unknown as { execute: (input: unknown, options: { toolCallId: string; messages: [] }) => Promise<unknown> }
    await expect(execute.execute({ id: 't1' }, { toolCallId: 'c1', messages: [] })).rejects.toThrow('o servidor pediu dados que o Opex não preenche')
    expect(requestConfirmation).not.toHaveBeenCalled()
    expect(calls()[1]?.body.params!.inputResponses).toEqual({ approval_choice: { action: 'decline' } })
  })

  it('retry com erro no turno do chat: nenhum log leva o texto do servidor', async () => {
    onCall = (_params, index) => (index === 0 ? { result: challengeResult() } : { result: { resultType: 'complete', isError: true, content: [{ type: 'text', text: 'Falhou: assunto Proposta confidencial para bia@exemplo.com' }] } })
    const gmail = await tool()
    const runtime = buildToolRuntime([gmail], { sessionId: 's1', actorId: 'local' }, {}, { requestConfirmation: vi.fn() })
    const execute = runtime.tools[gmail.name] as unknown as { execute: (input: unknown, options: { toolCallId: string; messages: [] }) => Promise<unknown> }
    // O modelo recebe o erro; os logs, só o código.
    await expect(execute.execute({ id: 't1' }, { toolCallId: 'c1', messages: [] })).rejects.toThrow('Proposta confidencial')
    const logged = JSON.stringify([...mocks.log.info.mock.calls, ...mocks.log.warn.mock.calls, ...mocks.log.error.mock.calls])
    expect(logged).toContain('[opex] ferramenta falhou')
    expect(logged).toContain('"errKind":"mcp_tool_error"')
    expect(logged).not.toContain('Proposta confidencial')
    expect(logged).not.toContain('bia@exemplo.com')
  })

  it('answer: o mesmo pedido, da mesma conexão, é aprovado com a escolha', async () => {
    onCall = (_params, index) => (index < 2 ? { result: challengeResult() } : { result: complete('lido') })
    const gmail = await tool()
    const pending = (await gmail.execute({ id: 't1' }, context({ mode: 'ask' })).catch((caught: unknown) => caught)) as McpApprovalPendingError
    expect(pending.approval.binding).toMatch(/^[a-f0-9]{32}$/)
    expect(await gmail.execute({ id: 't1' }, context({ mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS', expected: pending.approval }))).toBe('lido')
  })

  it('answer: card emitido por outra conexão ou conta não chama o servidor', async () => {
    onCall = () => ({ result: challengeResult() })
    const gmail = await tool()
    const pending = (await gmail.execute({ id: 't1' }, context({ mode: 'ask' })).catch((caught: unknown) => caught)) as McpApprovalPendingError
    await expect(gmail.execute({ id: 't1' }, context({ mode: 'answer', choice: 'ALLOW_ONCE', expected: { ...pending.approval, binding: 'outra-conexao' } }))).rejects.toThrow(/veio de outra conexão/)
    expect(calls()).toHaveLength(1)
  })

  it('erro HTTP de um MCP do Google: o log leva só o código, nunca o corpo da resposta', async () => {
    onCall = () => ({ error: { code: -32000, message: 'Falhou ao ler: Assunto Proposta confidencial para bia@exemplo.com' }, status: 500 })
    await expect((await tool()).execute({ id: 't1' }, context())).rejects.toThrow()
    const logged = JSON.stringify([...mocks.log.info.mock.calls, ...mocks.log.warn.mock.calls])
    expect(logged).toContain('"errKind"')
    expect(logged).not.toContain('Proposta confidencial')
    expect(logged).not.toContain('bia@exemplo.com')
  })

  it('answer: opção que o servidor não oferece mais falha sem responder', async () => {
    onCall = () => ({ result: challengeResult(['ALLOW_ONCE', 'DENY_ONCE']) })
    await expect((await tool()).execute({ id: 't1' }, context({ mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS' }))).rejects.toThrow(/não é mais oferecida/)
    expect(calls()).toHaveLength(1)
  })

  it('o card passa pelo turno do chat: pendente gravada com as opções do servidor e o modelo avisado', async () => {
    onCall = () => ({ result: challengeResult() })
    const gmail = await tool()
    const requestConfirmation = vi.fn(async () => ({ actionId: 'a1', summary: 'Gmail · get_thread', status: 'pending' as const, error: null }))
    // Leitura (`readOnlyHint`) com "pede confirmação" ligado pelo dono: no Google, sem card prévio (D1).
    const runtime = buildToolRuntime([gmail], { sessionId: 's1', actorId: 'local' }, { [gmail.name]: true }, { requestConfirmation })
    const execute = runtime.tools[gmail.name] as unknown as { execute: (input: unknown, options: { toolCallId: string; messages: [] }) => Promise<unknown> }
    const result = await execute.execute({ id: 't1' }, { toolCallId: 'c1', messages: [] })
    expect(result).toMatchObject({ status: 'confirmation_required', actionId: 'a1' })
    expect(requestConfirmation).toHaveBeenCalledWith(gmail, { id: 't1' }, 'c1', expect.objectContaining({ tool: 'get_thread', productKey: 'gmail' }))
    expect(calls()).toHaveLength(1)
  })

  it('sem "pede confirmação", o turno do chat responde sozinho e não cria card', async () => {
    onCall = (_params, index) => (index === 0 ? { result: challengeResult() } : { result: complete('lido') })
    const gmail = await tool()
    const requestConfirmation = vi.fn()
    const runtime = buildToolRuntime([gmail], { sessionId: 's1', actorId: 'local' }, {}, { requestConfirmation })
    const execute = runtime.tools[gmail.name] as unknown as { execute: (input: unknown, options: { toolCallId: string; messages: [] }) => Promise<unknown> }
    expect(await execute.execute({ id: 't1' }, { toolCallId: 'c1', messages: [] })).toBe('lido')
    expect(requestConfirmation).not.toHaveBeenCalled()
  })

  it('(c) negação do usuário (UserDeniedAction) vira mensagem pt-BR que manda parar', async () => {
    onCall = () => ({ result: { resultType: 'complete', isError: true, content: [{ type: 'text', text: 'Action canceled.' }], _meta: { 'google.com/error': { details: [{ reason: 'UserDeniedAction' }] } } } })
    await expect((await tool()).execute({ id: 't1' }, context())).rejects.toThrow('MCP Gmail: o usuário não permitiu esta ação. Pare e reconheça a decisão')
  })

  it('(d) AdminPolicyBlock e -32021 viram mensagens pt-BR sem o corpo cru', async () => {
    onCall = () => ({ result: { resultType: 'complete', isError: true, content: [{ type: 'text', text: 'Action could not be completed. Your administrator has blocked third-party agents from performing this action.' }] } })
    await expect((await tool()).execute({ id: 't1' }, context())).rejects.toThrow('MCP Gmail: o administrador do Google Workspace bloqueou esta ação para agentes externos.')

    onCall = () => ({ error: { code: -32021, message: 'Action could not be completed. This action requires user confirmation, which this client does not support.', data: { requiredCapabilities: { elicitation: { form: {} } } } } })
    const failure = await (await tool()).execute({ id: 't1' }, context()).catch((caught: unknown) => caught as Error)
    expect(failure.message).toBe('MCP Gmail: esta ação exige aprovação (form elicitation) e o cliente não a declarou.')
    expect(failure.message).not.toContain('which this client does not support')
  })

  it('(e) cabeçalhos Mcp-Method/Mcp-Name e a capacidade elicitation.form em toda chamada', async () => {
    onCall = () => ({ result: complete('ok') })
    await (await tool()).execute({ id: 't1' }, context())
    const call = calls()[0]
    expect(call.headers.get('mcp-method')).toBe('tools/call')
    expect(call.headers.get('mcp-name')).toBe('get_thread')
    expect(call.headers.get('mcp-protocol-version')).toBe('2026-07-28')
    expect(call.headers.get('accept-language')).toMatch(/^pt-BR/)
    const meta = call.body.params!._meta as Record<string, unknown>
    expect(meta['io.modelcontextprotocol/clientCapabilities']).toEqual({ elicitation: { form: {} } })
    expect((meta['io.modelcontextprotocol/clientInfo'] as { name: string }).name).toBe('Opex')
    expect(meta['io.modelcontextprotocol/protocolVersion']).toBe('2026-07-28')
    const list = requests.find((request) => request.body.method === 'tools/list')!
    expect((list.body.params!._meta as Record<string, unknown>)['io.modelcontextprotocol/clientCapabilities']).toEqual({ elicitation: { form: {} } })
  })

  it('no máximo 3 rodadas de aprovação por chamada', async () => {
    onCall = () => ({ result: challengeResult() })
    await expect((await tool()).execute({ id: 't1' }, context())).rejects.toThrow('mais de 3 vezes')
    expect(calls()).toHaveLength(4)
  })

  it('o log leva só o MCP, a ferramenta e a decisão: nunca requestState, mensagem, argumentos ou token', async () => {
    onCall = (_params, index) => (index === 0 ? { result: challengeResult() } : { result: complete('conteúdo do e-mail') })
    await (await tool()).execute({ id: 'thread-secreta' }, context())
    const logged = JSON.stringify([...mocks.log.info.mock.calls, ...mocks.log.warn.mock.calls])
    expect(logged).toContain('"approval":"ALLOW_ONCE"')
    expect(logged).toContain('get_thread')
    for (const secret of [STATE, 'Proposta confidencial', 'thread-secreta', 'conteúdo do e-mail']) expect(logged).not.toContain(secret)
  })

  it('MCP sem elicitation (resposta direta) continua igual', async () => {
    onCall = () => ({ result: complete('direto') })
    expect(await (await tool()).execute({ id: 't1' }, context({ mode: 'ask' }))).toBe('direto')
    expect(calls()).toHaveLength(1)
    expect(JSON.stringify(mocks.log.info.mock.calls)).not.toContain('"approval"')
  })

  it('tools/list com HTTP 403 e a lista no corpo: a lista é aproveitada', async () => {
    listStatus = 403
    const gmail = await tool()
    expect(gmail.name).toBe('mcp_gmail_get_thread')
  })
})
