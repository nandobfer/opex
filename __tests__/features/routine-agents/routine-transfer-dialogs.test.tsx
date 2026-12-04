/** @vitest-environment happy-dom */
import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { framerMotionMock } from '../../helpers/framer-motion'
import { ROUTINE_IMPORT_EXAMPLE, type RoutineImportItemDto } from '@/features/routine-agents/transfer'

/**
 * Diálogos do Exportar / Importar dos agentes rotineiros (OPE-257): o seletor com "Todos" e o JSON que acompanha a
 * escolha; o Importar valida na tela, mostra os cards desmarcados com o nome final e só grava com a confirmação.
 */

type Callbacks = { onSuccess?: (data: unknown) => void; onError?: (error: unknown) => void }

const mocks = vi.hoisted(() => ({
  exportIds: [] as string[][],
  exportPlaceholder: false,
  exportSkipped: [] as { id: string; name: string; reason: string }[],
  current: null as unknown as { id: string; name: string; title: string; status: string }[],
  archived: null as unknown as { id: string; name: string; title: string; status: string }[] | 'error',
  refetchArchived: vi.fn(),
  previewMutate: vi.fn(),
  importMutate: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: vi.fn(), info: vi.fn() } }))
vi.mock('@/features/routine-agents/hooks/useRoutineAgents', () => ({
  useRoutineAgents: (filter: string) => {
    const rows = filter === 'archived' ? mocks.archived : mocks.current
    if (rows === 'error') return { isLoading: false, isError: true, isSuccess: false, data: undefined, refetch: mocks.refetchArchived }
    return { isLoading: false, isError: false, isSuccess: true, data: rows, refetch: vi.fn() }
  },
}))
vi.mock('@/features/routine-agents/hooks/useRoutineAgentsTransfer', () => ({
  useRoutineAgentsExport: (ids: string[]) => {
    mocks.exportIds.push([...ids])
    return { data: ids.length ? { json: JSON.stringify({ agents: ids }), count: ids.length, skipped: mocks.exportSkipped } : undefined, isLoading: false, isPlaceholderData: mocks.exportPlaceholder, isError: false, error: null, refetch: vi.fn() }
  },
  usePreviewRoutineImport: () => ({ mutate: mocks.previewMutate, reset: vi.fn(), isPending: false }),
  useImportRoutineAgents: () => ({ mutate: mocks.importMutate, reset: vi.fn(), isPending: false }),
  importErrorCode: () => null,
  importPartialResult: () => null,
}))

import { RoutineExportDialog } from '@/features/routine-agents/components/transfer/RoutineExportDialog'
import { RoutineImportDialog } from '@/features/routine-agents/components/transfer/RoutineImportDialog'
import { RoutineMissingSecretsNotice, routineSecretsOrigin } from '@/features/routine-agents/components/clone/RoutineMissingSecretsNotice'

const items: RoutineImportItemDto[] = [
  { key: 0, name: 'Garimpeiro', finalName: 'Garimpeiro 2', status: 'exists', existing: { id: 'a1', title: 'Agente Garimpeiro', archived: false }, engine: 'opex', model: 'anthropic/claude', scheduledDisabled: 1, webhook: false, secretNames: ['LINKEDIN_TOKEN'], changes: [], warnings: [] },
  { key: 1, name: 'Leitor', finalName: 'Leitor', status: 'new', existing: null, engine: 'opencode', model: 'openai/gpt-5', scheduledDisabled: 0, webhook: true, secretNames: [], changes: [], warnings: ['O modelo do OpenCode no host não é conferido na importação'] },
]
const fileText = JSON.stringify({ $schema: 'opex-routine-agents', version: 1, agents: [{ name: 'Garimpeiro', objective: 'x', engine: 'opencode', opencode: { model: 'm' } }, { name: 'Leitor', objective: 'y', engine: 'opencode', opencode: { model: 'openai/gpt-5' } }] })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.exportIds = []
  mocks.exportPlaceholder = false
  mocks.exportSkipped = []
  mocks.current = [
    { id: 'a1', name: 'Garimpeiro', title: 'Agente Garimpeiro', status: 'active' },
    { id: 'a2', name: '', title: 'Agente rotineiro (gerando nome…)', status: 'active' },
  ]
  mocks.archived = [{ id: 'a3', name: 'Antigo', title: 'Agente Antigo', status: 'archived' }]
  mocks.previewMutate.mockImplementation((_file: unknown, callbacks: Callbacks) => callbacks.onSuccess?.({ items }))
})
afterEach(cleanup)

describe('Exportar agentes rotineiros (OPE-257)', () => {
  it('abre com o seletor aberto e o estado vazio; "Todos" marca os exportáveis (o sem nome fica bloqueado) e o JSON acompanha', () => {
    render(<RoutineExportDialog open onOpenChange={vi.fn()} />)
    // O gatilho do seletor e o estado vazio no lugar do JSON.
    expect(screen.getAllByText('Escolha os agentes')).toHaveLength(2)
    expect(screen.queryByLabelText('JSON dos agentes rotineiros')).toBeNull()
    expect((screen.getByRole('button', { name: /Copiar/ }) as HTMLButtonElement).disabled).toBe(true)
    const list = screen.getByRole('listbox', { name: 'Agentes rotineiros' })
    expect(within(list).getByRole('option', { name: /Agente rotineiro \(gerando nome…\)/ }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(within(list).getByRole('option', { name: /Todos \(2\)/ }))
    expect(mocks.exportIds.at(-1)).toEqual(['a1', 'a3'])
    expect((screen.getByLabelText('JSON dos agentes rotineiros') as HTMLTextAreaElement).value).toContain('a3')
    expect(screen.getByText(/os valores não vão no arquivo/)).toBeTruthy()
    fireEvent.click(within(list).getByRole('option', { name: /Todos \(2\)/ }))
    expect(mocks.exportIds.at(-1)).toEqual([])
  })

  it('com a resposta da escolha atual ainda pendente, o JSON anterior não fica copiável', () => {
    mocks.exportPlaceholder = true
    render(<RoutineExportDialog open onOpenChange={vi.fn()} initialIds={['a1']} />)
    expect(screen.queryByLabelText('JSON dos agentes rotineiros')).toBeNull()
    expect(screen.getByLabelText('Carregando o JSON')).toBeTruthy()
    expect((screen.getByRole('button', { name: /Copiar/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('acima de 200 agentes, "Todos" fica bloqueado com o motivo e a escolha para no teto, sem cortar em silêncio', () => {
    mocks.current = Array.from({ length: 201 }, (_, index) => ({ id: `x${index}`, name: `Agente ${index}`, title: `Agente ${index}`, status: 'active' }))
    mocks.archived = []
    render(<RoutineExportDialog open onOpenChange={vi.fn()} initialIds={Array.from({ length: 200 }, (_, index) => `x${index}`)} />)
    expect(screen.getByText(/Até 200 agentes por arquivo/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Escolher os agentes a exportar' }))
    const list = screen.getByRole('listbox', { name: 'Agentes rotineiros' })
    const all = within(list).getByRole('option', { name: /Todos \(201\)/ })
    expect(all.hasAttribute('disabled')).toBe(true)
    expect(all.getAttribute('title')).toContain('exporte em lotes')
    fireEvent.change(screen.getByLabelText('Buscar agente rotineiro'), { target: { value: 'Agente 200' } })
    const last = within(list).getByRole('option', { name: /^Agente 200$/ })
    expect(last.getAttribute('title')).toContain('Limite de 200 agentes por arquivo')
    fireEvent.click(last)
    expect(mocks.exportIds.at(-1)).toHaveLength(200)
  })

  it('falha na lista de arquivados aparece no seletor com "Tentar novamente" e bloqueia "Todos"', () => {
    mocks.archived = 'error'
    render(<RoutineExportDialog open onOpenChange={vi.fn()} />)
    const alert = screen.getAllByRole('alert').find((node) => node.textContent?.includes('arquivados'))!
    expect(alert.textContent).toContain('Não foi possível carregar os agentes arquivados')
    fireEvent.click(within(alert).getByRole('button', { name: 'Tentar novamente' }))
    expect(mocks.refetchArchived).toHaveBeenCalled()
    const all = within(screen.getByRole('listbox', { name: 'Agentes rotineiros' })).getByRole('option', { name: /Todos/ })
    expect(all.hasAttribute('disabled')).toBe(true)
    fireEvent.click(all)
    expect(mocks.exportIds.at(-1)).toEqual([])
  })

  it('muitos agentes fora do arquivo rolam numa lista de altura limitada; o JSON e Copiar continuam disponíveis', () => {
    mocks.exportSkipped = Array.from({ length: 30 }, (_, index) => ({ id: `l${index}`, name: `Legado ${index}`, reason: 'Escolha o provedor; Escolha o modelo' }))
    render(<RoutineExportDialog open onOpenChange={vi.fn()} initialIds={['a1']} />)
    expect(screen.getByTestId('routine-export-skipped').textContent).toContain('30 agentes ficaram fora do arquivo')
    const list = screen.getByRole('list', { name: 'Agentes fora do arquivo' })
    expect(list.children).toHaveLength(30)
    expect(list.classList.contains('overflow-y-auto')).toBe(true)
    expect(list.classList.contains('max-h-24')).toBe(true)
    const copy = screen.getByRole('button', { name: /Copiar/ }) as HTMLButtonElement
    expect(copy.disabled).toBe(false)
    // Janela baixa: o diálogo cabe na altura da tela, o corpo (seletor, avisos, omitidos e JSON) rola e o rodapé com
    // Copiar fica fora da área rolável, sempre visível.
    const body = document.querySelector('[data-slot="json-export-body"]') as HTMLElement
    expect(body.classList.contains('overflow-y-auto')).toBe(true)
    expect(body.classList.contains('min-h-0')).toBe(true)
    expect(body.contains(screen.getByTestId('routine-export-skipped'))).toBe(true)
    expect(body.contains(screen.getByLabelText('JSON dos agentes rotineiros'))).toBe(true)
    expect(body.contains(copy)).toBe(false)
    expect(screen.getByRole('dialog').className).toContain('max-h-[90dvh]')
  })

  it('saindo da página do agente, abre com ele já marcado', () => {
    render(<RoutineExportDialog open onOpenChange={vi.fn()} initialIds={['a1']} />)
    expect(mocks.exportIds[0]).toEqual(['a1'])
    expect((screen.getByLabelText('JSON dos agentes rotineiros') as HTMLTextAreaElement).value).toContain('a1')
  })
})

describe('aviso dos segredos do importado (OPE-257)', () => {
  it('diz que veio de um arquivo JSON e lista os nomes a preencher; o clone mantém o texto dele', () => {
    const view = render(<RoutineMissingSecretsNotice names={['LINKEDIN_TOKEN']} origin={routineSecretsOrigin({ clonedFrom: null, importedFrom: { name: 'Garimpeiro' } })} />)
    expect(screen.getByTestId('routine-missing-secrets').textContent).toContain('Importado de um arquivo JSON')
    expect(screen.getByText('LINKEDIN_TOKEN')).toBeTruthy()
    view.unmount()
    render(<RoutineMissingSecretsNotice names={['X_TOKEN']} origin={routineSecretsOrigin({ clonedFrom: { name: 'Original' }, importedFrom: null })} />)
    expect(screen.getByTestId('routine-missing-secrets').textContent).toContain('Clonado de "Original"')
  })
})

const pasteAndRead = (text: string) => {
  fireEvent.click(screen.getByRole('radio', { name: 'Colar texto' }))
  fireEvent.change(screen.getByLabelText('JSON dos agentes rotineiros a importar'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Ler agentes' }))
}

describe('Importar agentes rotineiros (OPE-257)', () => {
  it('JSON inválido lista os erros por campo e não consulta o servidor', () => {
    render(<RoutineImportDialog open onOpenChange={vi.fn()} />)
    pasteAndRead(JSON.stringify({ agents: [{ name: 'Leitor', objective: 'x', triggers: [{ id: 't', enabled: true, kind: 'interval', every: 5, unit: 'minutes', from: '10:00', to: '09:00' }] }] }))
    expect(screen.getByRole('alert').textContent).toContain('agents[0].triggers[0].to')
    expect(mocks.previewMutate).not.toHaveBeenCalled()
  })

  it('arquivo sem agentes mostra "Nenhum agente no arquivo"', () => {
    render(<RoutineImportDialog open onOpenChange={vi.fn()} />)
    pasteAndRead(JSON.stringify({ agents: [] }))
    expect(screen.getByText('Nenhum agente no arquivo')).toBeTruthy()
    expect(mocks.previewMutate).not.toHaveBeenCalled()
  })

  it('a revisão mostra os cards desmarcados com o nome final; Importar exige a seleção e a confirmação e envia o nome final', () => {
    const onImported = vi.fn()
    mocks.importMutate.mockImplementation((_body: unknown, callbacks: Callbacks) => callbacks.onSuccess?.({ created: [{ id: 'n1', name: 'Garimpeiro 2' }], failed: [] }))
    render(<RoutineImportDialog open onOpenChange={vi.fn()} onImported={onImported} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Colar texto' }))
    // O exemplo mostrado é o mínimo válido (coberto literalmente em transfer.test.ts).
    expect(screen.getByLabelText('JSON dos agentes rotineiros a importar').getAttribute('placeholder')).toBe(ROUTINE_IMPORT_EXAMPLE)
    pasteAndRead(fileText)
    expect(mocks.previewMutate).toHaveBeenCalledTimes(1)
    const finals = screen.getAllByTestId('routine-import-final-name').map((node) => node.textContent)
    expect(finals[0]).toContain('Será criado como Garimpeiro 2')
    expect(finals[0]).toContain('no arquivo: «Garimpeiro»')
    expect(screen.getByText(/1 gatilho agendado será desligado/)).toBeTruthy()
    expect(screen.getByText(/a URL do webhook muda/)).toBeTruthy()
    const submit = () => screen.getByRole('button', { name: /Importar \d+ agente/ }) as HTMLButtonElement
    expect(submit().disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar o agente Garimpeiro 2 para importar' }))
    expect(submit().textContent).toContain('Importar 1 agente')
    expect(submit().disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Entendo que os agentes serão criados'))
    expect(submit().disabled).toBe(false)
    fireEvent.click(submit())
    expect(mocks.importMutate).toHaveBeenCalledWith(
      expect.objectContaining({ total: 2, items: [expect.objectContaining({ key: 0, name: 'Garimpeiro 2', agent: expect.objectContaining({ name: 'Garimpeiro' }) })] }),
      expect.anything(),
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith('1 agente importado: o provisionamento começou', undefined)
    expect(onImported).toHaveBeenCalled()
  })
})
