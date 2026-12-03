// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Revisão humana (OPE-232, D5): os trechos de nota alta que o dono deve ler. OPE-249 (dono em 03/12/2026): na aba
 * Sentinela, só linguagem natural (sem arquivo nem linhas); na Saída da IA, o card curto de altura fixa.
 */

vi.mock('framer-motion', () => framerMotionMock())

import { HumanReviewCard } from '@/features/sentinel-agent/components/workbench/HumanReviewCard'
import type { HumanReviewItem } from '@/features/sentinel-agent/types'

const items: HumanReviewItem[] = [
  { file: 'src/lib/auth/session.ts', lines: 'L40–92', score: 95, reason: 'Muda permissão', deviation: true, approved: true, explanation: { planned: 'Nada.', changed: 'Passou a exigir o perfil.', effect: 'Quem não tem perfil perde o acesso.' } },
  { file: 'src/app/api/x/route.ts', lines: 'L10–12', score: 75, reason: 'Rota nova', deviation: false },
]

describe('Revisão humana', () => {
  it('lista nota, selo e linguagem natural (explicação ou motivo), sem arquivo nem linhas (OPE-249)', () => {
    const { container } = render(<HumanReviewCard items={items} />)
    expect(screen.getByLabelText('Revisão humana')).toBeTruthy()
    expect(screen.getByText('95%')).toBeTruthy()
    expect(screen.getByText('Passou a exigir o perfil. Efeito: Quem não tem perfil perde o acesso.')).toBeTruthy()
    expect(screen.getByText('Rota nova')).toBeTruthy()
    expect(screen.getByText('desvio aprovado')).toBeTruthy()
    expect(screen.getByText('previsto no plano')).toBeTruthy()
    for (const forbidden of ['src/lib/auth/session.ts', 'L40–92', 'src/app/api/x/route.ts', 'L10–12']) expect(container.textContent).not.toContain(forbidden)
  })

  it('F4: desvio sem aprovação do dono (ex.: Só sinalizar) aparece como "desvio sinalizado", não "aprovado"', () => {
    render(<HumanReviewCard items={[{ ...items[0]!, approved: false }]} />)
    expect(screen.getByText('desvio sinalizado')).toBeTruthy()
    expect(screen.queryByText('desvio aprovado')).toBeNull()
  })

  it('F3: o motivo de um trecho forçado por caminho não mostra o caminho da regra', () => {
    const { container } = render(<HumanReviewCard items={[{ ...items[1]!, reason: 'Caminho que sempre exige o dono (src/lib/auth/**) · Muda o login' }]} />)
    expect(screen.getByText('Caminho que sempre exige o dono · Muda o login')).toBeTruthy()
    expect(container.textContent).not.toContain('src/lib/auth')
  })

  it('sem trechos, não renderiza nada', () => {
    const { container } = render(<HumanReviewCard items={[]} />)
    expect(container.innerHTML).toBe('')
  })
})
