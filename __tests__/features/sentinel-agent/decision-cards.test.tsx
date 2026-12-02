// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

/** Cards de decisão do Agente Sentinela (OPE-232, D2/D8): escolha única, múltipla, livre, "Outra resposta" e "Ver no plano". */

import { framerMotionMock } from '../../helpers/framer-motion'

vi.mock('framer-motion', () => framerMotionMock())

const nav = vi.hoisted(() => ({ openPlan: vi.fn() }))
vi.mock('@/features/sentinel-agent/components/workbench/SentinelNav', () => ({ useSentinelNav: () => ({ workbench: null, planTarget: null, openPlan: nav.openPlan }) }))

import { DecisionCard } from '@/features/sentinel-agent/components/workbench/DecisionCard'
import type { PlanDecision, PlanItem } from '@/features/sentinel-agent/types'

const item = (overrides: Partial<PlanItem> = {}): PlanItem => ({
  id: 'I1',
  excerpt: 'A rota `src/app/api/x/route.ts` exige o escopo `api:v1:x`.',
  summary: 'Escopo da rota',
  start: 10,
  end: 70,
  heading: '3. Abordagem',
  hash: 'h1',
  score: 85,
  categories: ['publicContract'],
  topics: [],
  paths: ['src/app/api/x/route.ts'],
  reason: 'Muda o contrato público',
  forcedBy: null,
  decision: null,
  decidedIn: null,
  ...overrides,
})

const decision = (overrides: Partial<PlanDecision> = {}): PlanDecision => ({
  id: 'd-I1',
  question: 'Qual escopo a rota deve exigir?',
  context: null,
  kind: 'single',
  options: [
    { id: 'o1', label: 'api:v1:x', description: 'Só esta rota' },
    { id: 'o2', label: 'api:v1:*', description: null },
  ],
  recommendedIds: ['o1'],
  answer: { optionIds: ['o1'], otherText: null, freeText: null, source: 'recommended', answeredAt: null },
  status: 'answered',
  reusedFrom: null,
  ...overrides,
})

const renderCard = (card: PlanDecision, overrides: Partial<PlanItem> = {}, onAnswer = vi.fn(), onOpenPlan: (() => void) | null = () => nav.openPlan({})) =>
  render(<DecisionCard item={item(overrides)} decision={card} threshold={70} interactive pending={false} onAnswer={onAnswer} onOpenPlan={onOpenPlan} />)

describe('card de decisão', () => {
  it('pergunta, selos e trecho; a recomendada vem pré-selecionada como "Como no plano" (D8)', () => {
    renderCard(decision())
    expect(screen.getByRole('heading', { name: 'Qual escopo a rota deve exigir?' })).toBeTruthy()
    expect(screen.getByText('Como no plano')).toBeTruthy()
    expect(screen.getByText('Nota 85%')).toBeTruthy()
    expect(screen.getByText('Muda o contrato público')).toBeTruthy()
    expect(screen.getByText('3. Abordagem')).toBeTruthy()
    // A recomendada está marcada e com o selo.
    const radios = screen.getAllByRole('radio')
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    expect(screen.getByText('Recomendada')).toBeTruthy()
  })

  it('escolher outra opção envia a resposta na hora', () => {
    const onAnswer = vi.fn()
    renderCard(decision(), {}, onAnswer)
    fireEvent.click(screen.getAllByRole('radio')[1]!)
    expect(onAnswer).toHaveBeenCalledWith({ optionIds: ['o2'], otherText: null, freeText: null })
  })

  it('escolha múltipla: a lista inteira vai na resposta', () => {
    const onAnswer = vi.fn()
    renderCard(decision({ kind: 'multiple', recommendedIds: [], answer: { optionIds: ['o1'], otherText: null, freeText: null, source: 'owner', answeredAt: 'x' } }), {}, onAnswer)
    fireEvent.click(screen.getAllByRole('checkbox')[1]!)
    expect(onAnswer).toHaveBeenCalledWith({ optionIds: ['o1', 'o2'], otherText: null, freeText: null })
  })

  it('"Outra resposta": o texto vai em otherText; o plano fica como adotava', () => {
    const onAnswer = vi.fn()
    renderCard(decision(), {}, onAnswer)
    fireEvent.click(screen.getByText('Outra resposta'))
    fireEvent.change(screen.getByLabelText('Outra resposta'), { target: { value: 'Use um escopo próprio' } })
    fireEvent.click(screen.getByText('Salvar outra resposta'))
    expect(onAnswer).toHaveBeenCalledWith({ optionIds: [], otherText: 'Use um escopo próprio', freeText: null })
  })

  it('resposta livre fica pendente até o dono escrever e salvar', () => {
    const onAnswer = vi.fn()
    renderCard(decision({ kind: 'free', options: [], recommendedIds: [], answer: null, status: 'pending' }), {}, onAnswer)
    expect(screen.getByText('Pede sua decisão')).toBeTruthy()
    const button = screen.getByRole('button', { name: /Salvar resposta/ })
    expect(button.hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText('Sua resposta'), { target: { value: 'Seguir o padrão da tela' } })
    fireEvent.click(button)
    expect(onAnswer).toHaveBeenCalledWith({ optionIds: [], otherText: null, freeText: 'Seguir o padrão da tela' })
  })

  it('"Ver no plano" abre a aba do plano no trecho do item', () => {
    const onOpenPlan = vi.fn()
    renderCard(decision(), {}, vi.fn(), onOpenPlan)
    fireEvent.click(screen.getByText('Ver no plano'))
    expect(onOpenPlan).toHaveBeenCalled()
  })

  it('fora da etapa de espera, só leitura (sem "Outra resposta")', () => {
    render(<DecisionCard item={item()} decision={decision()} threshold={70} interactive={false} pending={false} onAnswer={vi.fn()} onOpenPlan={null} />)
    expect(screen.queryByText('Outra resposta')).toBeNull()
    expect(screen.getByText('Como no plano')).toBeTruthy()
  })
})

/** Revisão adversária (plano v3, F5): fechar a caixa de "Outra resposta" não apaga o texto salvo. */
describe('F5: "Outra resposta" salva na múltipla escolha', () => {
  const saved = decision({ kind: 'multiple', recommendedIds: [], answer: { optionIds: ['o1'], otherText: 'X', freeText: null, source: 'owner', answeredAt: 'x' } })

  it('Cancelar e marcar outra opção mantém o otherText salvo', () => {
    const onAnswer = vi.fn()
    renderCard(saved, {}, onAnswer)
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    fireEvent.click(screen.getAllByRole('checkbox')[1]!)
    expect(onAnswer).toHaveBeenCalledWith({ optionIds: ['o1', 'o2'], otherText: 'X', freeText: null })
  })

  it('Cancelar descarta só o rascunho: reabrir mostra o texto salvo', () => {
    renderCard(saved)
    fireEvent.change(screen.getByLabelText('Outra resposta'), { target: { value: 'rascunho' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    fireEvent.click(screen.getByText('Outra resposta'))
    expect((screen.getByLabelText('Outra resposta') as HTMLTextAreaElement).value).toBe('X')
  })

  it('a resposta mudou fora do card: o texto acompanha', () => {
    const view = render(<DecisionCard item={item()} decision={saved} threshold={70} interactive pending={false} onAnswer={vi.fn()} onOpenPlan={null} />)
    const next = decision({ kind: 'multiple', recommendedIds: [], answer: { optionIds: ['o1'], otherText: 'Y', freeText: null, source: 'owner', answeredAt: 'y' } })
    view.rerender(<DecisionCard item={item()} decision={next} threshold={70} interactive pending={false} onAnswer={vi.fn()} onOpenPlan={null} />)
    expect((screen.getByLabelText('Outra resposta') as HTMLTextAreaElement).value).toBe('Y')
  })
})
