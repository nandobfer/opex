/** @vitest-environment happy-dom */

import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RangeSelect } from '@/components/metrics/charts/types'
import type { SeriesPointDto } from '@/features/observability/types'

/** Escolher um trecho do gráfico (OPE-276): do gesto ao intervalo consultado. */

const charts = vi.hoisted(() => ({ select: null as RangeSelect | null, rows: [] as { errors: number | null }[] }))
vi.mock('framer-motion', async () => (await import('../../helpers/framer-motion')).framerMotionMock())
vi.mock('@/components/metrics/charts/BarsChart', () => ({
  BarsChart: ({ onSelectRange, data }: { onSelectRange: RangeSelect; data: { errors: number | null }[] }) => {
    Object.assign(charts, { select: onSelectRange, rows: data })
    return null
  },
}))
const toast = vi.hoisted(() => ({ info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/metrics/charts/TrendLineChart', () => ({ TrendLineChart: () => null }))

import { useRangeSelection } from '@/components/metrics/charts/use-range-selection'
import { SeriesCharts } from '@/features/observability/components/SeriesCharts'

afterEach(cleanup)

describe('gesto no gráfico', () => {
  const rows = ['13h', '14h', '15h', '16h'].map((at) => ({ at }))
  const setup = (onSelect?: RangeSelect) => renderHook(() => useRangeSelection(rows, 'at', onSelect))
  type Handlers = Record<'onMouseDown' | 'onMouseMove' | 'onMouseUp', (state: object, event: object) => void> & { onMouseLeave: () => void }
  const fire = (hook: ReturnType<typeof setup>, name: keyof Handlers, index?: number | string, button = 0) => act(() => (hook.result.current.handlers as Handlers)[name]({ activeTooltipIndex: index }, { button }))

  it('o clique escolhe um ponto; arrastar, em qualquer direção, um intervalo', () => {
    const onSelect = vi.fn()
    const hook = setup(onSelect)
    // O recharts entrega o índice como texto.
    fire(hook, 'onMouseDown', '1')
    fire(hook, 'onMouseUp', '1')
    expect(onSelect).toHaveBeenLastCalledWith(1, 1)
    fire(hook, 'onMouseDown', 3)
    fire(hook, 'onMouseMove', 1)
    expect(hook.result.current.area).toMatchObject({ props: { x1: '16h', x2: '14h' } })
    fire(hook, 'onMouseUp', 1)
    expect(onSelect).toHaveBeenLastCalledWith(1, 3)
    expect(hook.result.current.area).toBeNull()
  })

  it('sair do gráfico, clicar fora dos pontos ou com outro botão não escolhe nada', () => {
    const onSelect = vi.fn()
    const hook = setup(onSelect)
    fire(hook, 'onMouseDown', 1)
    fire(hook, 'onMouseLeave')
    fire(hook, 'onMouseUp', 2)
    fire(hook, 'onMouseDown')
    fire(hook, 'onMouseUp', 2)
    fire(hook, 'onMouseDown', 1, 2)
    fire(hook, 'onMouseUp', 1)
    expect(onSelect).not.toHaveBeenCalled()
    expect(setup().result.current.handlers).toEqual({})
  })
})

describe('intervalo do trecho', () => {
  const point = (at: string, change: Partial<SeriesPointDto> = {}): SeriesPointDto => ({ at, until: new Date(Date.parse(at) + 3_600_000).toISOString(), count: 5, errors: 1, errorRate: 0.2, averageMs: 10, p95Ms: null, coverage: 'ok', beyondCut: false, ...change })
  const show = (points: SeriesPointDto[]) => {
    const onRange = vi.fn()
    render(<SeriesCharts points={points} resolution="hour" onRange={onRange} />)
    return onRange
  }

  it('vai do começo do primeiro ponto ao fim do último, que na hora corrente é até onde a fonte foi lida', () => {
    const onRange = show([point('2026-12-22T16:00:00.000Z'), point('2026-12-22T17:00:00.000Z'), point('2026-12-22T18:00:00.000Z', { until: '2026-12-22T18:20:00.000Z' })])
    charts.select!(1, 1)
    expect(onRange).toHaveBeenLastCalledWith('2026-12-22T17:00:00.000Z', '2026-12-22T18:00:00.000Z')
    charts.select!(1, 2)
    expect(onRange).toHaveBeenLastCalledWith('2026-12-22T17:00:00.000Z', '2026-12-22T18:20:00.000Z')
  })

  it('ponto ainda sem medições avisa em vez de abrir um intervalo vazio', () => {
    const at = '2026-12-22T18:00:00.000Z'
    const onRange = show([point('2026-12-22T17:00:00.000Z'), point(at, { until: at })])
    charts.select!(1, 1)
    expect(onRange).not.toHaveBeenCalled()
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('ainda não tem medições'))
    charts.select!(0, 1)
    expect(onRange).toHaveBeenLastCalledWith('2026-12-22T17:00:00.000Z', at)
  })

  it('ponto que conta medições posteriores ao corte avisa em vez de abrir um intervalo que as omitiria', () => {
    const onRange = show([point('2026-12-22T17:00:00.000Z'), point('2026-12-22T18:00:00.000Z', { until: '2026-12-22T18:15:00.000Z', beyondCut: true })])
    for (const [first, last] of [[1, 1], [0, 1]] as const) charts.select!(first, last)
    expect(onRange).not.toHaveBeenCalled()
    expect(toast.info).toHaveBeenLastCalledWith(expect.stringContaining('gravação deste trecho está incompleta'))
    charts.select!(0, 0)
    expect(onRange).toHaveBeenCalledOnce()
  })

  it('erro desconhecido fica vazio, não zero', () => {
    show([point('2026-12-22T16:00:00.000Z', { errors: null, errorRate: null })])
    expect(charts.rows[0]!.errors).toBeNull()
  })
})
