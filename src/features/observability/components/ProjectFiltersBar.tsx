"use client"

import { useMemo } from "react"
import { Boxes, Flag, GitCommitHorizontal, ListChecks, Zap } from "lucide-react"
import { CadastroSearchPicker } from "@/components/list/CadastroSearchPicker"
import { FilterGroup } from "@/components/list/FilterGroup"
import { ListFilters } from "@/components/list/ListFilters"
import { OptionTabs } from "@/components/ui/option-tabs"
import { ENVIRONMENT_LABELS, OBSERVABILITY_PERIODS } from "../constants"
import type { ProjectFilters } from "../filters"
import { formatMoment } from "../format"
import type { ObservabilityOptionsDto } from "../types"
import { FILTER_FIELD } from "./layout"

const PERIOD_OPTIONS = OBSERVABILITY_PERIODS.map((value) => ({ value, label: value.replace("d", " dias").replace("h", " h") }))
const EMPTY: ObservabilityOptionsDto = { environments: ["production"], releases: [], features: [], operations: [], tasks: [], epics: [] }

interface ProjectFiltersBarProps {
    filters: ProjectFilters
    options: ObservabilityOptionsDto | undefined
    onChange: (patch: Partial<ProjectFilters>) => void
    onClear: () => void
}

/** Filtros da página do projeto. As opções vêm do catálogo do Opex, não das labels do Prometheus. */
export function ProjectFiltersBar({ filters, options = EMPTY, onChange, onClear }: ProjectFiltersBarProps) {
    const releases = useMemo(() => options.releases.map(({ id, label, current, startedAt }) => ({ value: id, label, description: `${current ? "No ar" : "Entrou no ar"} em ${formatMoment(startedAt.at(-1) ?? null)}` })), [options.releases])
    // Com funcionalidades escolhidas, só as operações delas.
    const operations = useMemo(() => options.operations.filter(({ feature, value }) => filters.funcionalidades.length === 0 || filters.funcionalidades.includes(feature) || filters.operacoes.includes(value)), [options.operations, filters.funcionalidades, filters.operacoes])
    const environments = options.environments.includes(filters.ambiente) ? options.environments : [...options.environments, filters.ambiente]

    return (
        <ListFilters
            onClear={onClear}
            secondary={
                <>
                    <FilterGroup label="Funcionalidade" className={FILTER_FIELD}>
                        <CadastroSearchPicker aria-label="Funcionalidade" icon={Boxes} placeholder="Todas" pluralNoun="funcionalidades" options={options.features} selected={filters.funcionalidades} onSelect={(funcionalidades) => onChange({ funcionalidades })} />
                    </FilterGroup>
                    <FilterGroup label="Operação" className={FILTER_FIELD}>
                        <CadastroSearchPicker aria-label="Operação" icon={Zap} placeholder="Todas" pluralNoun="operações" options={operations} selected={filters.operacoes} onSelect={(operacoes) => onChange({ operacoes })} />
                    </FilterGroup>
                    <FilterGroup label="Tarefa" className={FILTER_FIELD}>
                        <CadastroSearchPicker aria-label="Tarefa" icon={ListChecks} placeholder="Todas" pluralNoun="tarefas" options={options.tasks} selected={filters.tarefas} onSelect={(tarefas) => onChange({ tarefas })} />
                    </FilterGroup>
                    <FilterGroup label="Épico" className={FILTER_FIELD}>
                        <CadastroSearchPicker aria-label="Épico" icon={Flag} placeholder="Todos" pluralNoun="épicos" options={options.epics} selected={filters.epicos} onSelect={(epicos) => onChange({ epicos })} />
                    </FilterGroup>
                </>
            }
        >
            <FilterGroup label="Período" className="min-w-[280px] flex-[2]">
                <OptionTabs aria-label="Período" options={PERIOD_OPTIONS} value={filters.periodo} onChange={(periodo) => onChange({ periodo })} className="h-10 overflow-x-auto" />
            </FilterGroup>
            {environments.length > 1 && (
                <FilterGroup label="Ambiente" className="min-w-[280px] flex-[2]">
                    {/* As versões são de um ambiente só. */}
                    <OptionTabs aria-label="Ambiente" options={environments.map((value) => ({ value, label: ENVIRONMENT_LABELS[value] }))} value={filters.ambiente} onChange={(ambiente) => onChange({ ambiente, versoes: [] })} className="h-10 overflow-x-auto" />
                </FilterGroup>
            )}
            <FilterGroup label="Versão" className={FILTER_FIELD}>
                <CadastroSearchPicker aria-label="Versão" icon={GitCommitHorizontal} placeholder="Todas" pluralNoun="versões" options={releases} selected={filters.versoes} onSelect={(versoes) => onChange({ versoes })} />
            </FilterGroup>
        </ListFilters>
    )
}
