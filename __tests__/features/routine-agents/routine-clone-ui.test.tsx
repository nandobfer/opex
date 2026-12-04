/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'

/** Diálogo "Clonar" do agente rotineiro (OPE-252): nome enumerado, nome repetido recusado na hora e o 409 no campo. */

const mocks = vi.hoisted(() => ({
  preview: { data: { suggestedName: 'Garimpeiro 2', takenNameKeys: ['garimpeiro', 'garimpeiro 3'], secretNames: ['API_KEY'] } as unknown, isLoading: false, isError: false },
  clone: vi.fn(),
  refetch: vi.fn(),
}))
vi.mock('framer-motion', () => framerMotionMock())
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/features/routine-agents/hooks/useRoutineAgents', () => ({
  useRoutineClonePreview: () => ({ ...mocks.preview, error: null, refetch: mocks.refetch }),
  useCloneRoutineAgent: () => ({ mutate: mocks.clone, isPending: false }),
}))

import { RoutineCloneDialog } from '@/features/routine-agents/components/clone/RoutineCloneDialog'
import type { RoutineAgentDto } from '@/features/routine-agents/types'

const AGENT = { id: 'a'.repeat(24), name: 'Garimpeiro', title: 'Agente Garimpeiro' } as RoutineAgentDto
const nameField = () => screen.getByLabelText('Nome do agente novo') as HTMLInputElement
const cloneButton = () => screen.getByRole('button', { name: 'Clonar' }) as HTMLButtonElement

beforeEach(() => {
  vi.clearAllMocks()
  mocks.preview = { data: { suggestedName: 'Garimpeiro 2', takenNameKeys: ['garimpeiro', 'garimpeiro 3'], secretNames: ['API_KEY'] }, isLoading: false, isError: false }
})
afterEach(() => cleanup())

describe('diálogo Clonar', () => {
  it('vem com o nome sugerido, lista os segredos a preencher e envia o nome editado', async () => {
    const onOpen = vi.fn()
    render(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} onOpen={onOpen} />)
    expect(nameField().value).toBe('Garimpeiro 2')
    expect(screen.getByTestId('routine-clone-secrets').textContent).toContain('API_KEY')
    expect(screen.getByText(/nasce pausado/)).toBeTruthy()
    fireEvent.change(nameField(), { target: { value: 'Caçador' } })
    fireEvent.click(cloneButton())
    await waitFor(() => expect(mocks.clone).toHaveBeenCalled())
    expect(mocks.clone.mock.calls[0]![0]).toEqual({ id: AGENT.id, input: { name: 'Caçador' }, onOpen })
    const onCloned = vi.fn()
    cleanup()
    mocks.clone.mockImplementation((input: { onCloned?: (agent: unknown) => void }) => input.onCloned?.({ id: 'novo' }))
    render(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} onCloned={onCloned} />)
    fireEvent.click(cloneButton())
    await waitFor(() => expect(onCloned).toHaveBeenCalledWith({ id: 'novo' }))
  })

  it('nome já usado (sem diferenciar acentos e maiúsculas) mostra o erro na hora e não deixa seguir', async () => {
    render(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    fireEvent.change(nameField(), { target: { value: 'GARIMPÉIRO 3' } })
    await waitFor(() => expect(screen.getByText('Já existe um agente rotineiro com esse nome')).toBeTruthy())
    expect(cloneButton().disabled).toBe(true)
    fireEvent.submit(nameField().closest('form')!)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(mocks.clone).not.toHaveBeenCalled()
  })

  it('o 409 da API (corrida) vira erro no campo', async () => {
    mocks.clone.mockImplementation((_input: unknown, options: { onError: (error: unknown) => void }) =>
      options.onError({ isAxiosError: true, response: { status: 409, data: { success: false, error: 'Já existe', code: 'ROUTINE_AGENT_NAME_TAKEN' } } }),
    )
    render(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    fireEvent.click(cloneButton())
    await waitFor(() => expect(screen.getByText('Já existe um agente rotineiro com esse nome')).toBeTruthy())
  })

  it('F3: uma nova sugestão da prévia não apaga o nome digitado; com o campo intacto, a sugestão nova entra', async () => {
    const view = render(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    fireEvent.change(nameField(), { target: { value: 'Caçador' } })
    mocks.preview = { data: { suggestedName: 'Garimpeiro 4', takenNameKeys: ['garimpeiro', 'garimpeiro 2', 'garimpeiro 3', 'cacador'], secretNames: [] }, isLoading: false, isError: false }
    view.rerender(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    expect(nameField().value).toBe('Caçador')
    // O valor do dono é revalidado contra os nomes da prévia nova.
    await waitFor(() => expect(screen.getByText('Já existe um agente rotineiro com esse nome')).toBeTruthy())
    cleanup()
    mocks.preview = { data: { suggestedName: 'Garimpeiro 2', takenNameKeys: ['garimpeiro'], secretNames: [] }, isLoading: false, isError: false }
    const intact = render(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    mocks.preview = { data: { suggestedName: 'Garimpeiro 3', takenNameKeys: ['garimpeiro', 'garimpeiro 2'], secretNames: [] }, isLoading: false, isError: false }
    intact.rerender(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    await waitFor(() => expect(nameField().value).toBe('Garimpeiro 3'))
  })

  it('F3: a releitura falha e depois volta: o nome digitado sobrevive ao erro e à nova tentativa', async () => {
    const view = render(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    fireEvent.change(nameField(), { target: { value: 'Caçador' } })
    // Falha na releitura com a última prévia válida ainda em cache.
    mocks.preview = { ...mocks.preview, isError: true }
    view.rerender(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    expect(nameField().value).toBe('Caçador')
    expect(screen.getByRole('alert').textContent).toContain('Não foi possível atualizar a prévia')
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(mocks.refetch).toHaveBeenCalled()
    mocks.preview = { data: { suggestedName: 'Garimpeiro 4', takenNameKeys: ['garimpeiro', 'garimpeiro 2', 'garimpeiro 3'], secretNames: [] }, isLoading: false, isError: false }
    view.rerender(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    expect(screen.queryByRole('alert')).toBeNull()
    await waitFor(() => expect(nameField().value).toBe('Caçador'))
  })

  it('falha ao preparar a prévia mostra o erro com "Tentar novamente"', () => {
    mocks.preview = { data: undefined, isLoading: false, isError: true }
    render(<RoutineCloneDialog agent={AGENT} open onClose={() => {}} />)
    expect(screen.getByText('Não foi possível preparar o clone')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/ }))
    expect(mocks.refetch).toHaveBeenCalled()
  })
})
