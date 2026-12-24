"use client"

import { useState, type MouseEvent } from "react"
import { ReferenceArea, type MouseHandlerDataParam } from "recharts"
import type { ChartRow, RangeSelect } from "./types"

type ChartMouseHandler = (state: MouseHandlerDataParam, event: MouseEvent<SVGGraphicsElement>) => void

const indexOf = ({ activeTooltipIndex }: MouseHandlerDataParam): number | null => {
    const index = activeTooltipIndex == null ? Number.NaN : Number(activeTooltipIndex)
    return Number.isInteger(index) ? index : null
}

/** Escolher um ponto (clique) ou um intervalo (arrastar) num gráfico. Sem `onSelect`, o gráfico não reage. */
export function useRangeSelection(data: readonly ChartRow[], xKey: string, onSelect: RangeSelect | undefined) {
    const [range, setRange] = useState<{ start: number; end: number } | null>(null)
    if (!onSelect) return { handlers: {}, area: null }
    const down: ChartMouseHandler = (state, event) => {
        const index = indexOf(state)
        if (index !== null && event.button === 0) setRange({ start: index, end: index })
    }
    const move: ChartMouseHandler = (state) => {
        const index = indexOf(state)
        if (range && index !== null && index !== range.end) setRange({ ...range, end: index })
    }
    const up: ChartMouseHandler = (state) => {
        if (!range) return
        const end = indexOf(state) ?? range.end
        setRange(null)
        onSelect(Math.min(range.start, end), Math.max(range.start, end))
    }
    const x = (index: number) => (data[index] as Record<string, string> | undefined)?.[xKey]
    return {
        handlers: { onMouseDown: down, onMouseMove: move, onMouseUp: up, onMouseLeave: () => setRange(null), className: "cursor-pointer select-none" },
        area: range && <ReferenceArea x1={x(range.start)} x2={x(range.end)} fill="var(--primary)" fillOpacity={0.2} />,
    }
}
