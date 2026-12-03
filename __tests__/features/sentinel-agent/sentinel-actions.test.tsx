// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Barra de ações do Agente Sentinela (OPE-232): "Implementar" é da ActionBar (D7 — a guarda é do servidor e do
 * `sentinelImplementBlockReason`), e aqui ficam "Aplicar decisões e revisar o plano" (só com alguma resposta
 * diferente), "Aprovar e seguir" (só com todos "Manter") e "Enviar decisões ao planejador" (D10).
 */

const mutation = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }))
vi.mock('@/features/sentinel-agent/hooks/useSentinel', () => ({ useSentinelWorkbenchAction: () => mutation }))
vi.mock('framer-motion', () => framerMotionMock())

import { SentinelActions } from '@/features/sentinel-agent/components/workbench/SentinelActions'
import type { WorkbenchDto } from '@/features/agentic/types'
import type { WorkbenchSentinelDto } from '@/features/sentinel-agent/types'

const workbench = (sentinel: WorkbenchSentinelDto | null, stage = 'plan_review'): WorkbenchDto =>
  ({ id: 'w1', taskId: 't1', stage, runState: 'idle', plans: [{ version: 1 }, { version: 2 }], sentinel }) as unknown as WorkbenchDto

const triage = (pending: number, differs: number): WorkbenchSentinelDto => ({ applies: true, executions: { triage: true, review: true }, triage: { id: 'tr2', planVersion: 2, state: 'done', outcome: 'review', total: 3, pending, differs }, review: null })
const review = (changed: number, pending = 0): WorkbenchSentinelDto => ({ applies: true, executions: { triage: true, review: true }, triage: null, review: { id: 'r1', state: 'done', outcome: 'blocked', deviations: 2, pending, changed } })

describe('ações do Sentinela em "Plano pronto"', () => {
  it('com pendência: o progresso aparece e "Aplicar" (ícone) fica bloqueado com o motivo', () => {
    mutation.mutate.mockClear()
    render(<SentinelActions workbench={workbench(triage(1, 0))} actions={['sentinel-apply']} />)
    expect(screen.getByText('2 de 3 decididas')).toBeTruthy()
    const apply = screen.getByRole('button', { name: 'Aplicar decisões e revisar o plano' })
    expect(apply.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(apply)
    expect(mutation.mutate).not.toHaveBeenCalled()
  })

  it('todas respondidas e uma diferente do plano: "Aplicar" libera e pede a ação', () => {
    mutation.mutate.mockClear()
    render(<SentinelActions workbench={workbench(triage(0, 1))} actions={['sentinel-apply']} />)
    const apply = screen.getByRole('button', { name: 'Aplicar decisões e revisar o plano' })
    expect(apply.hasAttribute('aria-disabled')).toBe(false)
    fireEvent.click(apply)
    expect(mutation.mutate).toHaveBeenCalledWith({ action: 'sentinel-apply' })
  })

  it('OPE-245 (D6/D7): título "Decisões do Agente Sentinela" e "Aplicar" só como ícone no canto, na linha do título', () => {
    render(<SentinelActions workbench={workbench(triage(0, 1))} actions={['sentinel-apply']} />)
    const title = screen.getByText('Decisões do Agente Sentinela')
    const apply = screen.getByRole('button', { name: 'Aplicar decisões e revisar o plano' })
    expect(apply.textContent?.trim()).toBe('')
    expect(title.parentElement!.contains(apply)).toBe(true)
    expect(title.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText(/Aplicar decisões e revisar o plano/)).toBeNull()
  })

  it('triagem de versão anterior não governa a barra', () => {
    const stale = { applies: true, executions: { triage: true, review: true }, triage: { ...triage(1, 0).triage!, planVersion: 1 }, review: null }
    render(<SentinelActions workbench={workbench(stale)} actions={['sentinel-apply']} />)
    expect(screen.queryByTestId('sentinel-actions')).toBeNull()
  })
})

describe('ações do Sentinela em "Desvios para decidir"', () => {
  it('todos "Manter": "Aprovar e seguir" libera; "Enviar ao planejador" fica desabilitado', () => {
    render(<SentinelActions workbench={workbench(review(0), 'sentinel_blocked')} actions={['sentinel-approve', 'sentinel-replan']} />)
    expect(screen.getByRole('button', { name: /Aprovar e seguir/ }).hasAttribute('disabled')).toBe(false)
    expect(screen.getByRole('button', { name: /Enviar decisões ao planejador/ }).hasAttribute('disabled')).toBe(true)
  })

  it('alguma resposta difere: "Aprovar e seguir" fica desabilitado e "Enviar" libera', () => {
    render(<SentinelActions workbench={workbench(review(1), 'sentinel_blocked')} actions={['sentinel-approve', 'sentinel-replan']} />)
    expect(screen.getByRole('button', { name: /Aprovar e seguir/ }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: /Enviar decisões ao planejador/ }).hasAttribute('disabled')).toBe(false)
  })

  it('desvio sem resposta: "Aprovar e seguir" ainda libera (os sem resposta ficam "Manter"), mas "Enviar" não', () => {
    render(<SentinelActions workbench={workbench(review(0, 1), 'sentinel_blocked')} actions={['sentinel-approve', 'sentinel-replan']} />)
    expect(screen.getByRole('button', { name: /Aprovar e seguir/ }).hasAttribute('disabled')).toBe(false)
    expect(screen.getByRole('button', { name: /Enviar decisões ao planejador/ }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText('1 de 2 decididos')).toBeTruthy()
  })

  it('"Aprovar e seguir" pede confirmação antes de executar a ação', () => {
    mutation.mutate.mockClear()
    render(<SentinelActions workbench={workbench(review(0), 'sentinel_blocked')} actions={['sentinel-approve']} />)
    fireEvent.click(screen.getByRole('button', { name: /Aprovar e seguir/ }))
    expect(mutation.mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /^Aprovar e seguir$/ }))
    expect(mutation.mutate).toHaveBeenCalledWith({ action: 'sentinel-approve' })
  })
})

describe('OPE-235: triagem que falhou em "Plano pronto"', () => {
  const failed = (planVersion = 2): WorkbenchSentinelDto => ({ applies: true, executions: { triage: true, review: true }, triage: { id: 'tr2', planVersion, state: 'failed', outcome: 'failed', total: 0, pending: 0, differs: 0 }, review: null })
  const planActions = ['implement', 'revise-plan', 'sentinel-apply', 'sentinel-retriage'] as const

  it('mostra "Tentar a triagem novamente" e o clique pede a ação sem confirmação', () => {
    mutation.mutate.mockClear()
    render(<SentinelActions workbench={workbench(failed())} actions={[...planActions]} />)
    expect(screen.getByText('A triagem do Agente Sentinela falhou nesta versão do plano')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Tentar a triagem novamente/ }))
    expect(mutation.mutate).toHaveBeenCalledWith({ action: 'sentinel-retriage' })
  })

  it('triagem concluída ou de outra versão: sem o botão', () => {
    const { unmount } = render(<SentinelActions workbench={workbench({ ...failed(), triage: { ...failed().triage!, state: 'done', outcome: 'no-decisions' } })} actions={[...planActions]} />)
    expect(screen.queryByRole('button', { name: /Tentar a triagem novamente/ })).toBeNull()
    unmount()
    render(<SentinelActions workbench={workbench(failed(1))} actions={[...planActions]} />)
    expect(screen.queryByTestId('sentinel-actions')).toBeNull()
  })
})

describe('avaliação interrompida', () => {
  it('"Seguir sem o Sentinela" aparece quando a etapa oferece a ação', () => {
    render(<SentinelActions workbench={workbench(null, 'plan_triage')} actions={['sentinel-skip']} />)
    expect(screen.getByText('A avaliação do Agente Sentinela foi interrompida')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Seguir sem o Sentinela/ })).toBeTruthy()
  })
})
