/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AxiosError, AxiosHeaders } from 'axios'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Seção Murais do editor do agente rotineiro (OPE-256): skeleton, erro com Tentar novamente, vazio com "Novo mural",
 * selos, criar, ao menos um agente no seletor, confirmação ao tirar o próprio agente, exclusão com a contagem de agentes
 * e voltar o layout a uma revisão com confirmação.
 */

const mocks = vi.hoisted(() => ({
  murals: { data: [] as unknown[] | undefined, isLoading: false, isError: false, refetch: vi.fn() },
  revisions: [] as unknown[],
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  reorder: vi.fn(),
  restore: vi.fn(),
}))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock('@/features/routine-agents/hooks/useRoutineAgents', () => ({
  useRoutineAgents: () => ({
    data: [
      { id: 'a'.repeat(24), title: 'Agente Candidatador', status: 'active' },
      { id: 'b'.repeat(24), title: 'Agente Acompanhador', status: 'active' },
    ],
  }),
}))
// Só as consultas e mutações são mockadas: os extratores do 409 (`isAccessChanged`, `accessChangedAgentIds`) são os reais.
vi.mock('@/features/routine-agents/hooks/useRoutineMurals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoutineMurals: () => mocks.murals,
  useCreateRoutineMural: () => ({ mutate: mocks.create, isPending: false }),
  useUpdateRoutineMural: () => ({ mutate: mocks.update, isPending: false }),
  useDeleteRoutineMural: () => ({ mutate: mocks.remove, isPending: false }),
  useReorderRoutineMurals: () => ({ mutate: mocks.reorder, isPending: false }),
  useRoutineMuralRevisions: () => ({ data: mocks.revisions, isLoading: false, isError: false, refetch: vi.fn() }),
  useRestoreRoutineMuralRevision: () => ({ mutate: mocks.restore, isPending: false }),
}))

/** Erro Axios 409 como o da API: `code` e `details` em `response.data`. */
function accessChangedError(agentIds?: string[]) {
  const data = { success: false, error: 'Os agentes com acesso a este mural mudaram', code: 'MURAL_ACCESS_CHANGED', ...(agentIds ? { details: { agentIds } } : {}) }
  return new AxiosError('Request failed with status code 409', 'ERR_BAD_REQUEST', undefined, undefined, { status: 409, statusText: 'Conflict', data, headers: {}, config: { headers: new AxiosHeaders() } })
}

import { RoutineMuralsSection } from '@/features/routine-agents/components/editor/murals/RoutineMuralsSection'
import type { MuralSummaryDto } from '@/features/routine-agents/murals/types'

const A = 'a'.repeat(24)
const B = 'b'.repeat(24)
const M1 = '1'.repeat(24)
const agent = { id: A, title: 'Agente Candidatador' }

const mural = (extra: Partial<MuralSummaryDto> = {}): MuralSummaryDto => ({
  id: M1,
  name: 'Candidaturas',
  description: 'Kanban das candidaturas',
  order: 0,
  access: [
    { agentId: A, name: 'Agente Candidatador', archived: false },
    { agentId: B, name: 'Agente Acompanhador', archived: false },
  ],
  revision: 3,
  layoutRevision: 2,
  layoutEmpty: false,
  dataBytes: 10,
  layoutSizes: { html: 10, css: 0, js: 5 },
  createdBy: { kind: 'agent', agentId: A, agentName: 'Agente Candidatador', runId: 'r1', sessionId: null },
  lastChange: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.murals = { data: [], isLoading: false, isError: false, refetch: vi.fn() }
  mocks.revisions = []
})
afterEach(() => cleanup())

describe('estados', () => {
  it('carregando: skeleton com as linhas', () => {
    mocks.murals = { data: undefined, isLoading: true, isError: false, refetch: vi.fn() }
    render(<RoutineMuralsSection agent={agent} />)
    expect(screen.getByTestId('murals-section-skeleton').querySelectorAll('li')).toHaveLength(2)
  })

  it('erro: Tentar novamente relê', () => {
    mocks.murals = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() }
    render(<RoutineMuralsSection agent={agent} />)
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/ }))
    expect(mocks.murals.refetch).toHaveBeenCalled()
  })

  it('vazio: "Novo mural" abre o formulário e cria com o agente da tela marcado', async () => {
    render(<RoutineMuralsSection agent={agent} />)
    expect(screen.getByText('Nenhum mural neste agente')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Novo mural/ }))
    fireEvent.change(screen.getByLabelText('Nome (rótulo da aba)'), { target: { value: 'Candidaturas' } })
    fireEvent.click(screen.getByRole('button', { name: 'Criar mural' }))
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ nome: 'Candidaturas', descricao: '', agentIds: [A] }, expect.anything()))
  })
})

describe('lista', () => {
  it('selos "Criado por" e "Compartilhado com N" (sem contar o próprio agente)', () => {
    mocks.murals.data = [mural()]
    render(<RoutineMuralsSection agent={agent} />)
    expect(screen.getByTestId('mural-created-by').textContent).toBe('Criado por Agente Candidatador')
    expect(screen.getByTestId('mural-shared').textContent).toContain('Compartilhado com 1')
    expect(screen.getByRole('button', { name: 'Arrastar o mural Candidaturas' })).toBeTruthy()
  })

  it('com um só agente, ele não pode ser desmarcado no seletor', () => {
    mocks.murals.data = [mural({ access: [{ agentId: A, name: 'Agente Candidatador', archived: false }] })]
    render(<RoutineMuralsSection agent={agent} />)
    expect(screen.queryByTestId('mural-shared')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Editar o mural Candidaturas' }))
    fireEvent.click(screen.getByRole('button', { name: /Agentes com acesso/ }))
    const option = within(screen.getByRole('listbox')).getByRole('option', { name: /Agente Candidatador/ })
    expect(option.getAttribute('aria-disabled')).toBe('true')
  })

  it('tirar o próprio agente pede confirmação antes de salvar', async () => {
    mocks.murals.data = [mural()]
    render(<RoutineMuralsSection agent={agent} />)
    fireEvent.click(screen.getByRole('button', { name: 'Editar o mural Candidaturas' }))
    fireEvent.click(screen.getByRole('button', { name: /Agentes com acesso/ }))
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Agente Candidatador/ }))
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar mural' }))
    await screen.findByText('Tirar o mural "Candidaturas" deste agente?')
    expect(mocks.update).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Tirar deste agente' }))
    expect(mocks.update).toHaveBeenCalledWith({ muralId: M1, input: { agentIds: [B], agentIdsEsperados: [A, B] } }, expect.anything())
  })

  it('revisão adversarial F3: mudar só o nome envia só o nome (não repõe a lista de agentes vista ao abrir)', async () => {
    mocks.murals.data = [mural()]
    render(<RoutineMuralsSection agent={agent} />)
    fireEvent.click(screen.getByRole('button', { name: 'Editar o mural Candidaturas' }))
    fireEvent.change(screen.getByLabelText('Nome (rótulo da aba)'), { target: { value: 'Kanban' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar mural' }))
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ muralId: M1, input: { nome: 'Kanban' } }, expect.anything()))
  })

  it('revisão adversarial F7: conflito de acesso mostra os acessos atuais, trava o salvar até recarregar e mantém a descrição', async () => {
    mocks.murals.data = [mural()]
    mocks.update.mockImplementationOnce((_input: unknown, options: { onError?: (error: unknown) => void }) => options.onError?.(accessChangedError()))
    const view = render(<RoutineMuralsSection agent={agent} />)
    fireEvent.click(screen.getByRole('button', { name: 'Editar o mural Candidaturas' }))
    fireEvent.change(screen.getByLabelText('Descrição'), { target: { value: 'Descrição nova' } })
    fireEvent.click(screen.getByRole('button', { name: /Agentes com acesso/ }))
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Agente Acompanhador/ }))
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar mural' }))
    await screen.findByTestId('mural-access-conflict')
    // Outra sessão tirou o Acompanhador: a lista relida chega ao formulário aberto.
    mocks.murals.data = [mural({ access: [{ agentId: A, name: 'Agente Candidatador', archived: false }] })]
    view.rerender(<RoutineMuralsSection agent={agent} />)
    expect(screen.getByTestId('mural-access-conflict').textContent).toContain('Agora: Agente Candidatador.')
    expect((screen.getByRole('button', { name: 'Salvar mural' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Recarregar acessos atuais' }))
    await waitFor(() => expect(screen.queryByTestId('mural-access-conflict')).toBeNull())
    expect((screen.getByLabelText('Descrição') as HTMLTextAreaElement).value).toBe('Descrição nova')
    // O dono revisa: adiciona o Acompanhador de novo sobre a base atual.
    fireEvent.click(screen.getByRole('button', { name: /Agentes com acesso/ }))
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Agente Acompanhador/ }))
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar mural' }))
    await waitFor(() => expect(mocks.update).toHaveBeenLastCalledWith({ muralId: M1, input: { descricao: 'Descrição nova', agentIds: [A, B], agentIdsEsperados: [A] } }, expect.anything()))
  })

  it('revisão adversarial F8: recarregar logo após o 409, com a lista ainda antiga no cache, usa os acessos devolvidos pelo 409', async () => {
    mocks.murals.data = [mural()]
    mocks.update.mockImplementationOnce((_input: unknown, options: { onError?: (error: unknown) => void }) => options.onError?.(accessChangedError([A])))
    render(<RoutineMuralsSection agent={agent} />)
    fireEvent.click(screen.getByRole('button', { name: 'Editar o mural Candidaturas' }))
    fireEvent.change(screen.getByLabelText('Nome (rótulo da aba)'), { target: { value: 'Kanban' } })
    fireEvent.click(screen.getByRole('button', { name: /Agentes com acesso/ }))
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Agente Acompanhador/ }))
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar mural' }))
    // A releitura ainda não chegou: o cache continua com A e B, mas o aviso já mostra o estado do servidor.
    expect((await screen.findByTestId('mural-access-conflict')).textContent).toContain('Agora: Agente Candidatador.')
    fireEvent.click(screen.getByRole('button', { name: 'Recarregar acessos atuais' }))
    fireEvent.click(screen.getByRole('button', { name: /Agentes com acesso/ }))
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Agente Acompanhador/ }))
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar mural' }))
    await waitFor(() => expect(mocks.update).toHaveBeenLastCalledWith({ muralId: M1, input: { nome: 'Kanban', agentIds: [A, B], agentIdsEsperados: [A] } }, expect.anything()))
  })

  it('excluir pede confirmação dizendo quantos agentes perdem o mural', async () => {
    mocks.murals.data = [mural()]
    render(<RoutineMuralsSection agent={agent} />)
    fireEvent.click(screen.getByRole('button', { name: 'Excluir o mural Candidaturas' }))
    expect((await screen.findByText(/Ele some de 2 agentes/)).textContent).toContain('histórico do layout')
    fireEvent.click(screen.getByRole('button', { name: 'Excluir mural' }))
    expect(mocks.remove).toHaveBeenCalledWith({ muralId: M1, agentIdsEsperados: [A, B] }, expect.anything())
  })

  it('histórico: voltar a uma versão pede confirmação', async () => {
    mocks.murals.data = [mural()]
    mocks.revisions = [
      { layoutRevision: 2, by: { kind: 'owner', via: 'opex' }, at: '2026-12-02T10:00:00.000Z', sizes: { html: 10, css: 0, js: 5 }, restoredFrom: null, current: true },
      { layoutRevision: 1, by: null, at: '2026-12-01T10:00:00.000Z', sizes: { html: 8, css: 0, js: 0 }, restoredFrom: null, current: false },
    ]
    render(<RoutineMuralsSection agent={agent} />)
    fireEvent.click(screen.getByRole('button', { name: 'Histórico do layout do mural Candidaturas' }))
    const history = screen.getByTestId('mural-history')
    expect(history.textContent).toContain('Pelo Agente Opex')
    expect(history.textContent).toContain('Por autor não registrado')
    const back = within(history).getAllByRole('button', { name: /Voltar a esta versão/ })
    expect(back).toHaveLength(1)
    fireEvent.click(back[0]!)
    await screen.findByText('Voltar o layout de "Candidaturas" à versão 1?')
    fireEvent.click(screen.getAllByRole('button', { name: 'Voltar a esta versão' }).at(-1)!)
    expect(mocks.restore).toHaveBeenCalledWith({ muralId: M1, revision: 1 }, expect.anything())
  })
})
