/** @vitest-environment happy-dom */

import { StrictMode, useState, type ReactNode } from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TelemetryClient } from '@nandobfer/integracoes/telemetria/browser'
import { NOOP_TELEMETRY_CLIENT } from '@nandobfer/integracoes/telemetria/browser'
import { TelemetryProvider } from '@nandobfer/integracoes/telemetria/react'
import { DEFAULT_TASK_FILTERS } from '@/features/tasks/filters'
import { SEARCH_SETTLE_MS, useTaskListTelemetry } from '@/features/tasks/hooks/useTaskListTelemetry'

/** Medições da tela de Tarefas: abertura e filtros, sem os valores filtrados. */

const interaction = { ok: vi.fn(), error: vi.fn(), cancel: vi.fn() }
const start = vi.fn(() => interaction)
const record = vi.fn()
const client = { ...NOOP_TELEMETRY_CLIENT, start, record } as unknown as TelemetryClient
const wrapper = ({ children }: { children: ReactNode }) => <TelemetryProvider client={client}>{children}</TelemetryProvider>

type List = { data?: unknown; isError: boolean; error: unknown }
const loaded: List = { data: {}, isError: false, error: null }
const loading: List = { data: undefined, isError: false, error: null }

function setup(list: List = loaded, props: { ready?: boolean; gallery?: boolean } = {}, options: { strict?: boolean } = {}) {
  return renderHook(
    (input: { list: List; ready: boolean; gallery: boolean }) => {
      const [filters, setFilters] = useState(DEFAULT_TASK_FILTERS)
      return { filters, setFilters, apply: useTaskListTelemetry({ ...input, filters, setFilters }) }
    },
    { initialProps: { list, ready: true, gallery: false, ...props }, wrapper: options.strict ? ({ children }) => <StrictMode>{wrapper({ children })}</StrictMode> : wrapper },
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('abertura da lista', () => {
  it('conclui quando a lista aparece e falha com o erro da consulta', () => {
    const view = setup(loading)
    expect(start).toHaveBeenCalledExactlyOnceWith('tasks.list.open', expect.objectContaining({ scope: 'page:/tarefas' }))
    expect(interaction.ok).not.toHaveBeenCalled()
    view.rerender({ list: loaded, ready: true, gallery: false })
    expect(interaction.ok).toHaveBeenCalled()

    const error = new Error('fora do ar')
    setup({ data: undefined, isError: true, error })
    expect(interaction.error).toHaveBeenCalledWith(error)
  })

  it('espera os filtros salvos e não mede quem entra pela galeria de épicos', () => {
    const view = setup(loading, { ready: false })
    expect(start).not.toHaveBeenCalled()
    view.rerender({ list: loading, ready: true, gallery: true })
    view.rerender({ list: loaded, ready: true, gallery: false })
    expect(start).not.toHaveBeenCalled()
  })

  it('sair antes de a lista aparecer cancela', () => {
    setup(loading).unmount()
    expect(interaction.cancel).toHaveBeenCalled()
  })
})

describe('filtros', () => {
  it('mede uma vez por filtro aplicado, sem o valor escolhido', () => {
    const { result } = setup()
    act(() => result.current.apply((prev) => ({ ...prev, priorities: ['high'] })))
    expect(result.current.filters.priorities).toEqual(['high'])
    expect(record).toHaveBeenCalledExactlyOnceWith('tasks.list.filter', { outcome: 'ok', durationMs: expect.any(Number) })
  })

  it('não conta de novo quando o React repete o atualizador (StrictMode)', () => {
    const { result } = setup(loaded, {}, { strict: true })
    record.mockClear()
    act(() => result.current.apply((prev) => ({ ...prev, priorities: ['high'] })))
    expect(record).toHaveBeenCalledExactlyOnceWith('tasks.list.filter', expect.objectContaining({ outcome: 'ok' }))
  })

  it('a digitação da busca conta uma vez, depois da pausa', () => {
    const { result } = setup()
    for (const search of ['p', 'pr', 'privado']) {
      act(() => result.current.apply((prev) => ({ ...prev, search })))
      act(() => vi.advanceTimersByTime(SEARCH_SETTLE_MS - 100))
    }
    expect(record).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(100))
    expect(record).toHaveBeenCalledOnce()
    expect(JSON.stringify(record.mock.calls)).not.toContain('privado')
  })

  it('não conta filtros restaurados, ordenação, visualização nem valor repetido', () => {
    const { result } = setup()
    act(() => result.current.setFilters((prev) => ({ ...prev, priorities: ['high'] })))
    act(() => result.current.apply((prev) => ({ ...prev, view: 'table' })))
    act(() => result.current.apply((prev) => ({ ...prev, priorities: ['high'] })))
    act(() => vi.runAllTimers())
    expect(record).not.toHaveBeenCalled()
  })

  it('"Mostrar arquivadas" espera a consulta e registra a categoria do erro', () => {
    const view = setup()
    act(() => view.result.current.apply((prev) => ({ ...prev, showArchived: true })))
    record.mockClear()
    view.rerender({ list: loading, ready: true, gallery: false })
    act(() => view.result.current.apply((prev) => ({ ...prev, showArchived: false })))
    expect(record).not.toHaveBeenCalled()
    view.rerender({ list: { data: undefined, isError: true, error: { response: { status: 503 } } }, ready: true, gallery: false })
    expect(record).toHaveBeenCalledExactlyOnceWith('tasks.list.filter', { outcome: 'error', errorType: 'server', durationMs: expect.any(Number) })
  })

  it('trocar de filtro antes da resposta, ou sair, cancela a medição anterior', () => {
    const view = setup(loading)
    act(() => view.result.current.apply((prev) => ({ ...prev, showArchived: true })))
    act(() => view.result.current.apply((prev) => ({ ...prev, priorities: ['high'] })))
    expect(record).toHaveBeenCalledExactlyOnceWith('tasks.list.filter', expect.objectContaining({ outcome: 'cancelled' }))
    view.unmount()
    expect(record).toHaveBeenCalledTimes(2)
  })
})
