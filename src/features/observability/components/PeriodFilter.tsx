"use client"

import type { FocusEvent } from "react"
import { toast } from "sonner"
import { FilterGroup } from "@/components/list/FilterGroup"
import { Input } from "@/components/ui/input"
import { OptionTabs } from "@/components/ui/option-tabs"
import { DAY_MS, HOUR_MS, OBSERVABILITY_PERIODS, type ObservabilityPeriod } from "../constants"
import { hasInterval, type ProjectFilters } from "../filters"
import { fromInputMoment, toInputMoment } from "../format"

const CUSTOM = "intervalo"
const PERIOD_OPTIONS: { value: ObservabilityPeriod | typeof CUSTOM; label: string }[] = [...OBSERVABILITY_PERIODS.map((value) => ({ value, label: value.replace("d", " dias").replace("h", " h") })), { value: CUSTOM, label: "Intervalo" }]

interface PeriodFilterProps {
    filters: ProjectFilters
    onChange: (patch: Partial<ProjectFilters>) => void
}

/** Período até agora ou um intervalo no passado. Escolher um trecho do gráfico preenche o intervalo. */
export function PeriodFilter({ filters, onChange }: PeriodFilterProps) {
    const custom = hasInterval(filters)
    const pick = (value: ObservabilityPeriod | typeof CUSTOM) => {
        if (value !== CUSTOM) return onChange({ periodo: value, de: "", ate: "" })
        if (custom) return
        const hour = Math.floor(Date.now() / HOUR_MS) * HOUR_MS
        onChange({ de: new Date(hour - DAY_MS).toISOString(), ate: new Date(hour).toISOString() })
    }
    const commit = (field: "de" | "ate") => (event: FocusEvent<HTMLInputElement>) => {
        const input = event.currentTarget
        const saved = toInputMoment(filters[field])
        if (input.value === saved) return
        const next = { de: filters.de, ate: filters.ate, [field]: fromInputMoment(input.value) ?? "" }
        if (next.de && next.ate && next.de < next.ate) return onChange(next)
        input.value = saved
        toast.error("O início deve ser antes do fim")
    }
    return (
        <>
            <FilterGroup label="Período" className="min-w-[280px] flex-[2]">
                <OptionTabs aria-label="Período" options={PERIOD_OPTIONS} value={custom ? CUSTOM : filters.periodo} onChange={pick} className="h-10 overflow-x-auto" />
            </FilterGroup>
            {custom &&
                (["de", "ate"] as const).map((field) => (
                    <FilterGroup key={field} label={field === "de" ? "Início" : "Fim"} className="min-w-[200px] flex-1">
                        {/* Gravado ao sair do campo: cada tecla de uma data pela metade seria outra consulta. */}
                        <Input key={filters[field]} type="datetime-local" aria-label={field === "de" ? "Início do intervalo" : "Fim do intervalo"} defaultValue={toInputMoment(filters[field])} onBlur={commit(field)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} className="bg-transparent" />
                    </FilterGroup>
                ))}
        </>
    )
}
