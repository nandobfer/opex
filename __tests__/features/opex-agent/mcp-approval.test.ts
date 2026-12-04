import { describe, expect, it } from 'vitest'
import {
  approvalButtons,
  approvalDto,
  approvalFailureOf,
  canonicalApprovalRequest,
  decideElicitation,
  googleProductOf,
  isMissingCapability,
  parseApprovalRequest,
  portalOptions,
  serverHandlesApproval,
  type McpApprovalChallenge,
} from '@/features/opex-agent/mcp-approval'

/**
 * Aprovações pedidas pelo servidor MCP (form elicitation, OPE-259): leitura do desafio, quem responde, opções do
 * portal, produtos do Google Workspace e erros do Google. Módulo puro.
 */

const googleParams = (values = ['ALLOW_ONCE', 'ALLOW_AUDIENCE_ALWAYS', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE'], names = ['Permitir uma vez', 'Sempre permitir para estes destinatários', 'Sempre permitir esta ferramenta', 'Não permitir']) => ({
  mode: 'form',
  message: '**Reunião**  \nVocê, ana@exemplo.com',
  requestedSchema: { type: 'object', required: ['approval_choice'], properties: { approval_choice: { type: 'string', title: 'Permitir que Opex use create_event?', enum: values, enumNames: names } } },
})

const challenge = (values?: string[]): McpApprovalChallenge => parseApprovalRequest(googleParams(values, values))!

describe('parseApprovalRequest', () => {
  it('lê enum/enumNames, a pergunta e a mensagem em Markdown', () => {
    const parsed = parseApprovalRequest(googleParams())
    expect(parsed?.field).toBe('approval_choice')
    expect(parsed?.question).toBe('Permitir que Opex use create_event?')
    expect(parsed?.message).toContain('**Reunião**')
    expect(parsed?.options.map((option) => [option.value, option.kind])).toEqual([
      ['ALLOW_ONCE', 'allow_once'],
      ['ALLOW_AUDIENCE_ALWAYS', 'allow_always'],
      ['ALLOW_TOOL_ALWAYS', 'allow_always'],
      ['DENY_ONCE', 'deny'],
    ])
    expect(parsed?.options[2].label).toBe('Sempre permitir esta ferramenta')
  })

  it('usa oneOf como reserva e rótulos padrão em pt-BR quando falta enumNames', () => {
    const parsed = parseApprovalRequest({ message: 'x', requestedSchema: { properties: { escolha: { oneOf: [{ const: 'ALLOW_ONCE' }, { const: 'DENY_ONCE', title: 'Recusar' }] } } } })
    expect(parsed?.field).toBe('escolha')
    expect(parsed?.options.map((option) => option.label)).toEqual(['Permitir uma vez', 'Recusar'])
  })

  it('texto além do limite de exibição: o card marca o corte e tira as opções "Sempre…"', () => {
    const long = parseApprovalRequest({ ...googleParams(), message: 'x'.repeat(8_001) })
    expect(long?.truncated).toBe(true)
    expect(long?.options.map((option) => option.value)).toEqual(['ALLOW_ONCE', 'DENY_ONCE'])
    const longLabel = parseApprovalRequest(googleParams(undefined, ['Permitir uma vez', 'y'.repeat(201), 'Sempre', 'Não permitir']))
    expect(longLabel?.options.some((option) => option.kind === 'allow_always')).toBe(false)
    expect(parseApprovalRequest(googleParams())?.truncated).toBeUndefined()
  })

  it('pedido cortado que só oferece opções "Sempre…" não vira card sem ações: é recusado como não suportado', () => {
    const only = parseApprovalRequest({ ...googleParams(['ALLOW_TOOL_ALWAYS'], ['Sempre permitir esta ferramenta']), message: 'x'.repeat(8_001) })
    expect(only).toBeNull()
    expect(decideElicitation(only, { mode: 'ask' })).toEqual({ type: 'decline' })
  })

  it('a forma canônica cobre o pedido integral e não depende da ordem das chaves', () => {
    const a = canonicalApprovalRequest({ mode: 'form', message: 'm', requestedSchema: { type: 'object', properties: { p: { enum: ['A'] } } } })
    const b = canonicalApprovalRequest({ requestedSchema: { properties: { p: { enum: ['A'] } }, type: 'object' }, message: 'm', mode: 'form' })
    expect(a).toBe(b)
    expect(canonicalApprovalRequest({ message: `${'x'.repeat(9_000)}a` })).not.toBe(canonicalApprovalRequest({ message: `${'x'.repeat(9_000)}b` }))
  })

  it('formulário com vários campos, texto livre ou modo url não é aprovação', () => {
    expect(parseApprovalRequest({ message: 'x', requestedSchema: { properties: { a: { enum: ['x'] }, b: { enum: ['y'] } } } })).toBeNull()
    expect(parseApprovalRequest({ message: 'x', requestedSchema: { properties: { nome: { type: 'string' } } } })).toBeNull()
    expect(parseApprovalRequest({ ...googleParams(), mode: 'url' })).toBeNull()
    expect(parseApprovalRequest(null)).toBeNull()
  })
})

describe('decideElicitation', () => {
  it('auto responde só "Permitir uma vez" — nunca uma opção persistente', () => {
    expect(decideElicitation(challenge(), { mode: 'auto' })).toEqual({ type: 'accept', value: 'ALLOW_ONCE' })
    // Sem ALLOW_ONCE entre as opções, o Opex não escolhe sozinho: vira card.
    expect(decideElicitation(challenge(['ALLOW_TOOL_ALWAYS', 'DENY_ONCE']), { mode: 'auto' })).toEqual({ type: 'ask' })
  })

  it('ask vira card; answer responde a escolha ainda oferecida', () => {
    expect(decideElicitation(challenge(), { mode: 'ask' })).toEqual({ type: 'ask' })
    expect(decideElicitation(challenge(), { mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS' })).toEqual({ type: 'accept', value: 'ALLOW_TOOL_ALWAYS' })
    expect(decideElicitation(challenge(['ALLOW_ONCE', 'DENY_ONCE']), { mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS' })).toEqual({ type: 'error', reason: 'option_unavailable' })
  })

  it('answer com o card vinculado: mesmo enum com outro alcance (mensagem ou rótulo) não é aceito', () => {
    const seen = challenge()
    expect(decideElicitation(challenge(), { mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS', expected: seen })).toEqual({ type: 'accept', value: 'ALLOW_TOOL_ALWAYS' })
    expect(decideElicitation({ ...challenge(), message: `${seen.message}\nbia@exemplo.com` }, { mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS', expected: seen })).toEqual({ type: 'error', reason: 'challenge_changed' })
    const relabeled = { ...challenge(), options: challenge().options.map((option) => (option.value === 'ALLOW_TOOL_ALWAYS' ? { ...option, label: 'Sempre para estes proprietários' } : option)) }
    expect(decideElicitation(relabeled, { mode: 'answer', choice: 'ALLOW_TOOL_ALWAYS', expected: seen })).toEqual({ type: 'error', reason: 'challenge_changed' })
  })

  it('formulário que o Opex não preenche é recusado', () => {
    expect(decideElicitation(null, { mode: 'auto' })).toEqual({ type: 'decline' })
  })
})

describe('opções e botões do card', () => {
  it('portal (D2) só vê "Permitir uma vez" e "Não permitir"', () => {
    expect(portalOptions(challenge().options).map((option) => option.value)).toEqual(['ALLOW_ONCE', 'DENY_ONCE'])
  })

  it('"Permitir uma vez" é o principal, os "Sempre…" vão para o menu e "Não permitir" fica separado', () => {
    const { primary, more, deny } = approvalButtons(challenge().options)
    expect(primary?.value).toBe('ALLOW_ONCE')
    expect(more.map((option) => option.value)).toEqual(['ALLOW_AUDIENCE_ALWAYS', 'ALLOW_TOOL_ALWAYS'])
    expect(deny?.value).toBe('DENY_ONCE')
    expect(approvalButtons(challenge(['ALLOW_ONCE', 'DENY_ONCE']).options).more).toEqual([])
  })
})

describe('Google Workspace', () => {
  it('reconhece os hosts *mcp.googleapis.com e people.googleapis.com', () => {
    expect(serverHandlesApproval('https://gmailmcp.googleapis.com/mcp/v1')).toBe(true)
    expect(serverHandlesApproval('https://people.googleapis.com/mcp/v1')).toBe(true)
    expect(serverHandlesApproval('https://mcp.linear.app/mcp')).toBe(false)
    expect(serverHandlesApproval('https://evilmcp.googleapis.com.example.com/mcp')).toBe(false)
    expect(serverHandlesApproval('')).toBe(false)
  })

  it('mapeia o produto pelo host', () => {
    expect(googleProductOf('https://gmailmcp.googleapis.com/mcp/v1')).toEqual({ name: 'Gmail', key: 'gmail' })
    expect(googleProductOf('https://calendarmcp.googleapis.com/mcp/v1')?.key).toBe('calendar')
    expect(googleProductOf('https://novomcp.googleapis.com/mcp/v1')?.key).toBe('workspace')
    expect(googleProductOf('https://mcp.linear.app/mcp')).toBeNull()
    const dto = approvalDto({ name: 'Gmail', url: 'https://gmailmcp.googleapis.com/mcp/v1' }, 'get_thread', challenge())
    expect(dto).toMatchObject({ mcp: 'Gmail', product: 'Gmail', productKey: 'gmail', tool: 'get_thread', choice: null })
  })

  it('lê UserDeniedAction e AdminPolicyBlock pelo _meta ou pelo texto', () => {
    const meta = (reason: string) => ({ resultType: 'complete', isError: true, content: [{ type: 'text', text: 'x' }], _meta: { 'google.com/error': { details: [{ reason }] } } })
    expect(approvalFailureOf(meta('UserDeniedAction'))).toBe('denied')
    expect(approvalFailureOf(meta('AdminPolicyBlock'))).toBe('admin_block')
    expect(approvalFailureOf({ isError: true, content: [{ type: 'text', text: 'Action canceled. The user declined the confirmation request.' }] })).toBe('denied')
    expect(approvalFailureOf({ isError: true, content: [{ type: 'text', text: 'Your administrator has blocked third-party agents from performing this action.' }] })).toBe('admin_block')
    expect(approvalFailureOf({ isError: true, content: [{ type: 'text', text: 'Not found' }] })).toBeNull()
    expect(approvalFailureOf({ isError: false, content: [] })).toBeNull()
  })

  it('reconhece o -32021 MissingRequiredClientCapability na cadeia de causas', () => {
    expect(isMissingCapability(Object.assign(new Error('x'), { code: -32021 }))).toBe(true)
    expect(isMissingCapability(new Error('falhou', { cause: Object.assign(new Error('y'), { code: -32021 }) }))).toBe(true)
    expect(isMissingCapability(new Error('timeout'))).toBe(false)
  })
})
