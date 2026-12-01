// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/** Revisão humana (OPE-232, D5): os trechos de nota alta que o dono deve ler, na mesa e na descrição do PR. */

vi.mock('framer-motion', () => framerMotionMock())

import { HumanReviewCard } from '@/features/sentinel-agent/components/workbench/HumanReviewCard'
import type { HumanReviewItem } from '@/features/sentinel-agent/types'

const items: HumanReviewItem[] = [
  { file: 'src/lib/auth/session.ts', lines: 'L40–92', score: 95, reason: 'Muda permissão', deviation: true },
  { file: 'src/app/api/x/route.ts', lines: 'L10–12', score: 75, reason: null, deviation: false },
]

describe('Revisão humana', () => {
  it('lista arquivo, linhas, nota e motivo, marcando o desvio aprovado', () => {
    render(<HumanReviewCard items={items} />)
    expect(screen.getByLabelText('Revisão humana')).toBeTruthy()
    expect(screen.getByText('src/lib/auth/session.ts')).toBeTruthy()
    expect(screen.getByText('L40–92')).toBeTruthy()
    expect(screen.getByText('95%')).toBeTruthy()
    expect(screen.getByText('Muda permissão')).toBeTruthy()
    expect(screen.getByText('desvio aprovado')).toBeTruthy()
  })

  it('sem trechos, não renderiza nada', () => {
    const { container } = render(<HumanReviewCard items={[]} />)
    expect(container.innerHTML).toBe('')
  })
})
