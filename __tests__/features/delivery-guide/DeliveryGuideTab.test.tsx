/** @vitest-environment happy-dom */
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { framerMotionMock } from '../../helpers/framer-motion'

const mocks = vi.hoisted(() => ({ query: {} as Record<string, unknown>, mutate: vi.fn(), refetch: vi.fn(), pending: false }))
vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/lib/api', () => ({ apiErrorMessage: (_error: unknown, fallback: string) => fallback }))
vi.mock('@/features/delivery-guide/hooks/useDeliveryGuide', () => ({
  useDeliveryGuide: () => ({ ...mocks.query, refetch: mocks.refetch }),
  useGenerateDeliveryGuide: () => ({ mutate: mocks.mutate, isPending: mocks.pending }),
}))

import { DeliveryGuideTab } from '@/features/delivery-guide/components/DeliveryGuideTab'
import type { DeliveryGuideDto } from '@/features/delivery-guide/types'
import type { WorkbenchDto } from '@/features/agentic/types'

const workbench = (patch: Partial<WorkbenchDto> = {}) => ({ id: 'w1', kind: 'repo', stage: 'preview', previewUrl: 'http://h:4015', previewHealthy: true, guideTicket: 1, ...patch }) as unknown as WorkbenchDto
const guide = (patch: Partial<DeliveryGuideDto> = {}): DeliveryGuideDto => ({
  state: 'done',
  ticket: 1,
  previous: false,
  onPreview: true,
  checking: false,
  omitted: 0,
  items: [
    { title: 'Exportar tarefas', where: 'Tarefas, botão “Exportar” no topo', requirements: ['Uma tarefa criada'], steps: ['Clique em Exportar'], expected: 'O arquivo baixa', previewPath: '/tarefas' },
    { title: 'Rotina nova', where: 'Integrações', requirements: [], steps: ['Abra Crons'], expected: 'A rotina aparece', previewPath: null },
  ],
  error: null,
  model: null,
  startedAt: null,
  finishedAt: null,
  canGenerate: false,
  ...patch,
})
const show = (dto: DeliveryGuideDto | undefined, bench = workbench(), query: Record<string, unknown> = {}) => {
  mocks.query = { data: dto, isError: false, ...query }
  return render(<DeliveryGuideTab workbench={bench} />)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.pending = false
})
afterEach(cleanup)

describe('aba "Entregue"', () => {
  it('mostra cada mudança com onde encontrar, o que precisa, os passos e o resultado esperado', () => {
    show(guide())
    expect(screen.getAllByText('Onde encontrar')).toHaveLength(2)
    expect(screen.getAllByText('Como conferir')).toHaveLength(2)
    expect(screen.getByText('Uma tarefa criada')).toBeTruthy()
    expect(screen.getByText('O arquivo baixa')).toBeTruthy()
    expect(screen.getByText(/não comprova que os passos foram testados/)).toBeTruthy()
  })

  it('"Abrir na prévia" só no item com rota confirmada', () => {
    show(guide())
    const links = screen.getAllByRole('link', { name: /Abrir na prévia/ })
    expect(links).toHaveLength(1)
    expect(links[0]!.getAttribute('href')).toBe('http://h:4015/tarefas')
  })

  it('versão anterior: avisa, mantém os itens e tira o botão', () => {
    show(guide({ previous: true }), workbench({ stage: 'implementing' }))
    expect(screen.getByText('Guia da versão anterior')).toBeTruthy()
    expect(screen.getByText('Exportar tarefas')).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('prévia nova ainda não conferida: avisa e não abre a prévia com o caminho antigo', () => {
    show(guide({ previous: true, checking: true }))
    expect(screen.getByText('Guia da versão anterior')).toBeTruthy()
    expect(screen.getByText(/está sendo conferida/)).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a mesa já trouxe a prévia nova e a resposta do guia ainda é a antiga: avisa e tira o botão até a releitura', () => {
    // Guia conferido na V1 (`previous: false` no cache); a mesma tela recebe a mesa com a V2 publicada.
    const view = show(guide(), workbench({ stage: 'building', guideTicket: 1 }))
    view.rerender(<DeliveryGuideTab workbench={workbench({ guideTicket: 2 })} />)
    expect(screen.getByText('Guia da versão anterior')).toBeTruthy()
    expect(screen.getByText(/está sendo conferida/)).toBeTruthy()
    expect(screen.getByText('Exportar tarefas')).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
    // A releitura confirma o guia da V2.
    mocks.query = { data: guide({ ticket: 2 }), isError: false }
    view.rerender(<DeliveryGuideTab workbench={workbench({ guideTicket: 2 })} />)
    expect(screen.queryByText('Guia da versão anterior')).toBeNull()
    expect(screen.getAllByRole('link', { name: /Abrir na prévia/ })).toHaveLength(1)
  })

  it('o guia novo chegou antes da mesa: não abre a prévia antiga com o caminho novo', () => {
    show(guide({ ticket: 2 }), workbench({ guideTicket: 1 }))
    expect(screen.getByText('Exportar tarefas')).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('"nenhuma mudança" de uma versão anterior à da mesa não vale para a nova', () => {
    show(guide({ state: 'empty', items: [] }), workbench({ guideTicket: 2 }))
    expect(screen.queryByText('Nenhuma mudança para conferir')).toBeNull()
    // Conferir não é gerar.
    expect(screen.queryByText(/Gerando o guia/)).toBeNull()
    expect(screen.getByText(/está sendo conferida/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('código mudou depois do guia: mantém os itens, tira o link e oferece gerar novamente', () => {
    show(guide({ previous: true, canGenerate: true }))
    expect(screen.getByText('O código mudou depois deste guia. Ele não é refeito sozinho.')).toBeTruthy()
    expect(screen.getByText('Exportar tarefas')).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Gerar novamente' }))
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
  })

  it('"nenhuma mudança" com código alterado depois: avisa e oferece gerar novamente', () => {
    show(guide({ state: 'empty', items: [], previous: true, canGenerate: true }))
    expect(screen.queryByText('Nenhuma mudança para conferir')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Gerar novamente' }))
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
  })

  it('dois itens de mesmo título aparecem os dois', () => {
    const [entry] = guide().items
    show(guide({ items: [entry!, { ...entry!, where: 'Orçamentos' }] }))
    expect(screen.getAllByText('Exportar tarefas')).toHaveLength(2)
    expect(screen.getByText('Orçamentos')).toBeTruthy()
  })

  it('geração interrompida: oferece tentar de novo', () => {
    show(guide({ state: 'interrupted', items: [], canGenerate: true }))
    expect(screen.getByText('A geração do guia foi interrompida')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy()
  })

  it('guia incompleto: diz quantas mudanças ficaram de fora e tenta de novo', () => {
    show(guide({ omitted: 1, canGenerate: true }))
    expect(screen.getByText('Guia incompleto')).toBeTruthy()
    expect(screen.getByText(/Uma mudança ficou de fora/)).toBeTruthy()
    expect(screen.getByText('Exportar tarefas')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
  })

  it('gerando: não mostra itens antigos', () => {
    show(guide({ state: 'generating', items: [] }))
    expect(screen.getByRole('status').textContent).toContain('Gerando o guia')
  })

  it('falha: mostra o motivo e tenta de novo', () => {
    show(guide({ state: 'failed', items: [], error: 'sem crédito', canGenerate: true }))
    expect(screen.getByText(/sem crédito/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
  })

  it('sem guia e sem mudanças', () => {
    const view = show(guide({ state: 'none', items: [], canGenerate: true }))
    expect(screen.getByRole('button', { name: 'Gerar guia' })).toBeTruthy()
    view.unmount()
    show(guide({ state: 'empty', items: [] }))
    expect(screen.getByText('Nenhuma mudança para conferir')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('erro ao carregar oferece nova leitura', () => {
    show(undefined, workbench(), { isError: true })
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it('plugin: abre a tela dele e avisa que a prévia precisa estar ligada', () => {
    show(guide(), workbench({ kind: 'plugin', previewUrl: '/dashboard' } as Partial<WorkbenchDto>))
    expect(screen.getAllByRole('link')).toHaveLength(2)
    expect(screen.getByText(/ligue a prévia dele/)).toBeTruthy()
  })
})
