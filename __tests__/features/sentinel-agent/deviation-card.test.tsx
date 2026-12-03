// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useCallback, useState, type ReactNode } from 'react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Card de desvio (revisão adversária da OPE-232, F7): escolha feita e não salva aparece como "Não salvo" e bloqueia
 * "Aprovar e seguir" e "Enviar decisões ao planejador" — senão o servidor gravaria "Manter" contra a tela.
 */

vi.mock('framer-motion', () => framerMotionMock())
const mutation = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }))
vi.mock('@/features/sentinel-agent/hooks/useSentinel', () => ({ useSentinelWorkbenchAction: () => mutation }))

import { DeviationCard } from '@/features/sentinel-agent/components/workbench/DeviationCard'
import { SentinelActions } from '@/features/sentinel-agent/components/workbench/SentinelActions'
import { SentinelNavProvider } from '@/features/sentinel-agent/components/workbench/SentinelNav'
import type { WorkbenchDto } from '@/features/agentic/types'
import type { ReviewHunk } from '@/features/sentinel-agent/types'

const hunk: ReviewHunk = { id: 'H1', file: 'src/a.ts', oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, text: '+x', hash: 'x', score: 90, categories: [], topics: [], inPlan: 0.1, reason: null, forcedBy: null, cls: 'deviation', answer: null }
const workbench = { id: 'w1', taskId: 't1', stage: 'sentinel_blocked', runState: 'idle', plans: [{ version: 1 }], sentinel: { applies: true, triage: null, review: { id: 'r1', state: 'done', outcome: 'blocked', deviations: 1, pending: 1, changed: 0 } } } as unknown as WorkbenchDto

function Harness({ children }: { children: ReactNode }) {
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set())
  // Mesmo desenho do WorkbenchView: função estável e sem estado novo quando nada muda.
  const setUnsavedDeviation = useCallback((id: string, flag: boolean) => {
    setUnsaved((current) => {
      if (current.has(id) === flag) return current
      const next = new Set(current)
      if (flag) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const value = { workbench, planTarget: null, openPlan: () => undefined, unsavedDeviations: unsaved, setUnsavedDeviation }
  return <SentinelNavProvider value={value}>{children}</SentinelNavProvider>
}

const renderAll = (onAnswer = vi.fn()) =>
  render(
    <Harness>
      <DeviationCard hunk={hunk} threshold={70} interactive pending={false} onAnswer={onAnswer} />
      <SentinelActions workbench={workbench} actions={['sentinel-approve', 'sentinel-replan']} />
    </Harness>,
  )

describe('F7: decisão de desvio não salva', () => {
  it('"Outra resposta" digitada e não salva: selo "Não salvo" e "Aprovar e seguir" bloqueado', () => {
    const onAnswer = vi.fn()
    renderAll(onAnswer)
    expect(screen.getByRole('button', { name: /Aprovar e seguir/ }).hasAttribute('disabled')).toBe(false)
    fireEvent.click(screen.getByText('Outra resposta'))
    fireEvent.change(screen.getByLabelText('Outra resposta'), { target: { value: 'Faça diferente' } })
    expect(onAnswer).not.toHaveBeenCalled()
    expect(screen.getByText('Não salvo')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Aprovar e seguir/ }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: /Enviar decisões ao planejador/ }).hasAttribute('disabled')).toBe(true)
  })

  it('"Reverter ao plano" salva na hora; trocar de opção não leva o texto da anterior', () => {
    const onAnswer = vi.fn()
    renderAll(onAnswer)
    fireEvent.click(screen.getByText('Outra resposta'))
    fireEvent.change(screen.getByLabelText('Outra resposta'), { target: { value: 'Faça diferente' } })
    fireEvent.click(screen.getByText('Reverter ao plano'))
    expect(onAnswer).toHaveBeenCalledWith({ answer: 'revert', text: null })
    expect((screen.getByLabelText('Observação ao planejador') as HTMLTextAreaElement).value).toBe('')
  })
})

/** Revisão adversária (plano v3, F1): o card acompanha a resposta salva (falha revertida, aprovação parcial, outra aba). */
describe('F1: card de desvio acompanha a resposta do servidor', () => {
  const card = (answer: ReviewHunk['answer'], onAnswer = vi.fn()) => <DeviationCard hunk={{ ...hunk, answer }} threshold={70} interactive pending={false} onAnswer={onAnswer} />

  it('"Manter" que falhou ao salvar volta a "Pede sua decisão" e libera as saídas', () => {
    const view = render(<Harness>{card(null)}</Harness>)
    fireEvent.click(screen.getByText('Manter a mudança'))
    // Resposta otimista no cache…
    view.rerender(<Harness>{card({ answer: 'keep', text: null, answeredAt: 'x' })}</Harness>)
    expect(screen.queryByText('Não salvo')).toBeNull()
    // …e a reversão do erro devolve o cache a "sem resposta".
    view.rerender(<Harness>{card(null)}</Harness>)
    expect(screen.queryByText('Não salvo')).toBeNull()
    expect(screen.getByText('Pede sua decisão')).toBeTruthy()
  })

  it('resposta gravada fora do card (aprovação parcial) aparece sem "Não salvo"', () => {
    const view = render(<Harness>{card(null)}</Harness>)
    view.rerender(<Harness>{card({ answer: 'keep', text: null, answeredAt: 'x' })}</Harness>)
    expect(screen.queryByText('Não salvo')).toBeNull()
    expect(screen.getAllByText('Manter a mudança').length).toBeGreaterThan(1)
  })

  it('rascunho não salvo de "Outra resposta" é preservado quando a resposta muda fora', () => {
    const view = render(<Harness>{card(null)}</Harness>)
    fireEvent.click(screen.getByText('Outra resposta'))
    fireEvent.change(screen.getByLabelText('Outra resposta'), { target: { value: 'Meu rascunho' } })
    view.rerender(<Harness>{card({ answer: 'keep', text: null, answeredAt: 'x' })}</Harness>)
    expect((screen.getByLabelText('Outra resposta') as HTMLTextAreaElement).value).toBe('Meu rascunho')
    expect(screen.getByText('Não salvo')).toBeTruthy()
  })
})

/**
 * OPE-238: a explicação do redator em destaque. OPE-249 (dono em 03/12/2026): o card é só linguagem natural — sem
 * arquivo, sem linhas e sem o código (P4: nem recolhido em "Ver código").
 */
describe('OPE-238/OPE-249: explicação do desvio no card, sem arquivo/linha/código', () => {
  const explanation = { planned: 'O plano previa comparar só o refresh.', changed: 'Passou a comparar o token de acesso.', effect: 'Contas sem refresh deixam de ser deduplicadas.' }
  const withCode = { ...hunk, file: 'src/features/x/dedupe.ts', newStart: 399, newLines: 66, text: '+return a.access === b.access', reason: 'Muda a deduplicação' }

  it('com explicação: as três linhas rotuladas antes das opções, título "Desvio i de N" e nada de código', () => {
    const { container } = render(<Harness><DeviationCard hunk={{ ...withCode, explanation }} position={{ index: 3, total: 19 }} threshold={70} interactive pending={false} onAnswer={vi.fn()} /></Harness>)
    const labels = ['O plano previa', 'A implementação fez', 'Efeito'].map((label) => screen.getByText(label))
    expect(screen.getByText(explanation.effect)).toBeTruthy()
    const options = screen.getByRole('radiogroup', { name: 'Decisão sobre o desvio' })
    for (const label of labels) expect(label.compareDocumentPosition(options) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Desvio 3 de 19' })).toBeTruthy()
    const text = container.textContent ?? ''
    for (const forbidden of ['src/features/x/dedupe.ts', 'L399', '+return a.access === b.access']) expect(text).not.toContain(forbidden)
    expect(screen.queryByRole('button', { name: 'Ver código' })).toBeNull()
  })

  it('sem explicação (redator falhou ou conferência antiga): o motivo da nota no lugar, sem o diff', () => {
    for (const value of [null, undefined]) {
      const view = render(<Harness><DeviationCard hunk={{ ...withCode, explanation: value }} threshold={70} interactive pending={false} onAnswer={vi.fn()} /></Harness>)
      expect(screen.getByLabelText('Motivo da nota').textContent).toContain('Muda a deduplicação')
      expect(screen.queryByText('+return a.access === b.access')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Ver código' })).toBeNull()
      expect(screen.queryByText('O plano previa')).toBeNull()
      expect(view.container.textContent).not.toContain('src/features/x/dedupe.ts')
      view.unmount()
    }
  })

  it('F3 (rodada 2): motivo do modelo que cita caminho e linha não mostra nenhum dos dois, com e sem explicação', () => {
    const cited = { ...withCode, reason: 'Muda a validação em src/lib/auth/session.ts, linha 42' }
    for (const value of [explanation, null]) {
      const view = render(<Harness><DeviationCard hunk={{ ...cited, explanation: value }} threshold={70} interactive pending={false} onAnswer={vi.fn()} /></Harness>)
      expect(view.container.textContent).not.toContain('session.ts')
      expect(view.container.textContent).not.toContain('linha 42')
      expect(view.container.textContent).toContain('Muda a validação em um arquivo')
      view.unmount()
    }
  })

  it('F3/F8 (rodada 3): "arquivo:linha" não aparece no card e a rota HTTP citada continua', () => {
    const cited = { ...withCode, reason: 'Retira a validação do token em GET /api/v1/whoami e muda src/lib/auth/session.ts:42' }
    for (const value of [explanation, null]) {
      const view = render(<Harness><DeviationCard hunk={{ ...cited, explanation: value }} threshold={70} interactive pending={false} onAnswer={vi.fn()} /></Harness>)
      const text = view.container.textContent ?? ''
      expect(text).not.toContain('session.ts')
      expect(text).not.toContain(':42')
      expect(text).toContain('Retira a validação do token em GET /api/v1/whoami e muda um arquivo')
      view.unmount()
    }
  })

  it('F9 (rodada 4): motivo que cita outro arquivo sem extensão (com linha ou da rodada) não o mostra; a rota fica', () => {
    const cited = { ...withCode, reason: 'Remove a exclusão prevista em plugin-sdk/template/gitignore:3 e em docker/Dockerfile; libera GET /api/v1/whoami' }
    for (const value of [explanation, null]) {
      const view = render(<Harness><DeviationCard hunk={{ ...cited, explanation: value }} files={['src/features/x/dedupe.ts', 'docker/Dockerfile']} threshold={70} interactive pending={false} onAnswer={vi.fn()} /></Harness>)
      const text = view.container.textContent ?? ''
      for (const hidden of ['gitignore', 'Dockerfile', ':3']) expect(text).not.toContain(hidden)
      expect(text).toContain('Remove a exclusão prevista em um arquivo e em um arquivo; libera GET /api/v1/whoami')
      view.unmount()
    }
  })

  it('F10 (rodada 5): "gitignore:3" (arquivo da rodada, nome minúsculo sem extensão) não aparece; "template" solto fica', () => {
    const cited = { ...withCode, reason: 'Remove a exclusão prevista em gitignore:3 e muda o template do e-mail' }
    for (const value of [explanation, null]) {
      const view = render(<Harness><DeviationCard hunk={{ ...cited, explanation: value }} files={['plugin-sdk/template/gitignore', 'plugin-sdk/template']} threshold={70} interactive pending={false} onAnswer={vi.fn()} /></Harness>)
      const text = view.container.textContent ?? ''
      expect(text).not.toContain('gitignore')
      expect(text).toContain('Remove a exclusão prevista em um arquivo e muda o template do e-mail')
      view.unmount()
    }
  })

  it('F3: desvio forçado por caminho literal não mostra o caminho da regra, com e sem explicação', () => {
    const forced = { ...withCode, forcedBy: 'path' as const, reason: 'Caminho que sempre exige o dono (src/features/x/dedupe.ts) · Muda a deduplicação' }
    for (const value of [explanation, null]) {
      const view = render(<Harness><DeviationCard hunk={{ ...forced, explanation: value }} threshold={70} interactive pending={false} onAnswer={vi.fn()} /></Harness>)
      expect(view.container.textContent).not.toContain('src/features/x/dedupe.ts')
      expect(view.container.textContent).toContain('Caminho que sempre exige o dono · Muda a deduplicação')
      view.unmount()
    }
  })
})
