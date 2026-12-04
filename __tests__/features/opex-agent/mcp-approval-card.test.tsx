/** @vitest-environment happy-dom */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'
import type { McpApprovalDto } from '@/features/opex-agent/mcp-approval'
import type { OpexPart } from '@/features/opex-agent/types'
import type { RoutinePendingActionDto } from '@/features/routine-agents/types'

/**
 * Card de aprovação do servidor MCP (OPE-259): botão dividido com "Permitir uma vez" e o menu "Sempre…", "Não
 * permitir" separado, clique único com o enum e o uso no chat e na execução do rotineiro.
 */

vi.mock('framer-motion', () => framerMotionMock())
// Menu aberto (o Radix não abre por evento sintético no happy-dom): cada item vira um botão.
vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div role="menu">{children}</div>,
  DropdownMenuItem: ({ children, onSelect }: { children: React.ReactNode; onSelect?: () => void }) => (
    <button type="button" role="menuitem" onClick={() => onSelect?.()}>
      {children}
    </button>
  ),
}))

import { McpApprovalCard } from '@/features/opex-agent/components/McpApprovalCard'
import { OpexToolCard } from '@/features/opex-agent/components/chat/OpexToolCard'
import { RoutinePendingAction } from '@/features/routine-agents/components/runs/RoutinePendingAction'
import { portalOptions } from '@/features/opex-agent/mcp-approval'

const approval = (values: [string, string][] = [['ALLOW_ONCE', 'Permitir uma vez'], ['ALLOW_AUDIENCE_ALWAYS', 'Sempre permitir para estes destinatários'], ['ALLOW_TOOL_ALWAYS', 'Sempre permitir esta ferramenta'], ['DENY_ONCE', 'Não permitir']]): McpApprovalDto => ({
  mcp: 'Gmail',
  product: 'Gmail',
  productKey: 'gmail',
  tool: 'send_message',
  message: '**Proposta**  \nPara: ana@exemplo.com',
  question: 'Permitir que Opex use send_message para estes destinatários?',
  options: values.map(([value, label]) => ({ value, label, kind: value === 'ALLOW_ONCE' ? 'allow_once' : value.startsWith('DENY') ? 'deny' : 'allow_always' })),
  choice: null,
})

afterEach(cleanup)

describe('McpApprovalCard', () => {
  it('mostra produto, ferramenta, mensagem em Markdown e a pergunta; o menu tem só as opções "Sempre…"', () => {
    render(<McpApprovalCard approval={approval()} pending onDecide={vi.fn()} />)
    expect(screen.getByText('Gmail')).toBeTruthy()
    expect(screen.getByText('send_message')).toBeTruthy()
    expect(screen.getByText('Proposta').tagName).toBe('STRONG')
    expect(screen.getByText('Permitir que Opex use send_message para estes destinatários?')).toBeTruthy()
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Sempre permitir para estes destinatários', 'Sempre permitir esta ferramenta'])
    expect(screen.getByRole('button', { name: 'Mais opções de permissão' })).toBeTruthy()
  })

  it('clique único: cada botão envia o enum da opção', () => {
    const onDecide = vi.fn()
    render(<McpApprovalCard approval={approval()} pending onDecide={onDecide} />)
    fireEvent.click(screen.getByRole('button', { name: /Permitir uma vez/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sempre permitir esta ferramenta' }))
    fireEvent.click(screen.getByRole('button', { name: /Não permitir/ }))
    expect(onDecide.mock.calls).toEqual([['ALLOW_ONCE'], ['ALLOW_TOOL_ALWAYS'], ['DENY_ONCE']])
  })

  it('só "Permitir uma vez" e "Não permitir" (ex.: lixeira ou portal): dois botões, sem menu', () => {
    render(<McpApprovalCard approval={{ ...approval(), options: portalOptions(approval().options) }} pending onDecide={vi.fn()} />)
    expect(screen.queryByRole('menuitem')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mais opções de permissão' })).toBeNull()
    expect(screen.getByRole('button', { name: /Permitir uma vez/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Não permitir/ })).toBeTruthy()
  })

  it('decidido: some com os botões e mostra a situação com a escolha', () => {
    render(<McpApprovalCard approval={{ ...approval(), choice: 'ALLOW_TOOL_ALWAYS' }} pending={false} decidedText="Permitido" />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Permitido: Sempre permitir esta ferramenta')).toBeTruthy()
  })
})

describe('uso no chat e na execução', () => {
  it('chat: a confirmação com aprovação mostra o card e decide com a escolha (negar vira cancel)', () => {
    const onDecide = vi.fn()
    const part = { type: 'tool', id: 'c1', name: 'mcp_gmail_send_message', label: 'Gmail · send_message', state: 'done', input: null, output: null, error: null, durationMs: 10, confirmation: { actionId: 'a1', summary: 'Gmail · send_message', status: 'pending', error: null, approval: approval() } } as unknown as Extract<OpexPart, { type: 'tool' }>
    render(<OpexToolCard part={part} onDecide={onDecide} />)
    expect(screen.queryByRole('button', { name: /Confirmar/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sempre permitir esta ferramenta' }))
    fireEvent.click(screen.getByRole('button', { name: /Não permitir/ }))
    expect(onDecide.mock.calls).toEqual([
      ['a1', 'confirm', 'ALLOW_TOOL_ALWAYS'],
      ['a1', 'cancel', 'DENY_ONCE'],
    ])
  })

  it('rotineiro: a pendente com aprovação mostra o card; permitir envia a escolha e negar recusa', () => {
    const onResolve = vi.fn()
    const action: RoutinePendingActionDto = { id: 'p1', summary: 'Gmail · send_message', kind: 'tool', toolLabel: 'Gmail · send_message', input: '{"to":"ana"}', requestedAt: '2026-12-04T10:00:00.000Z', resolvedAt: null, resolution: null, approval: approval() }
    render(<RoutinePendingAction action={action} pending={false} onResolve={onResolve} />)
    expect(screen.getByText('Aguardando sua aprovação')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Confirmar/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Permitir uma vez/ }))
    fireEvent.click(screen.getByRole('button', { name: /Não permitir/ }))
    expect(onResolve.mock.calls).toEqual([['confirm', 'ALLOW_ONCE'], ['reject', undefined]])
  })
})
