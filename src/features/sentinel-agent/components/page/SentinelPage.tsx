"use client"

import { useMemo } from "react"
import { CircleDot, ListChecks, ShieldCheck } from "lucide-react"
import { CadastroMultiSelect } from "@/components/list/CadastroMultiSelect"
import { FilterGroup } from "@/components/list/FilterGroup"
import { InfiniteListView } from "@/components/list/InfiniteListView"
import { ListFilters } from "@/components/list/ListFilters"
import { PresetDateRangeFilter } from "@/components/ui/preset-date-range-filter"
import { useUrlFilters } from "@/hooks/useUrlFilters"
import { AgentPage, type AgentPageTab } from "@/features/agent-metrics/components/AgentPage"
import { CentralFilter } from "@/features/adversarial-agent/components/page/CentralFilter"
import { DEFAULT_EVALUATION_FILTERS, EVALUATION_FILTER_SCHEMA, EVALUATION_KIND_OPTIONS, EVALUATION_OUTCOME_OPTIONS, hasEvaluationFilters, toEvaluationListParams, type EvaluationFilters } from "../../filters"
import { useEvaluationPages, useSentinelRealtime, useSentinelSettings } from "../../hooks/useSentinel"
import { CalibrationSection } from "../calibration/CalibrationSection"
import { EvaluationList } from "./EvaluationList"

/** Aba "Avaliações": triagens e conferências de todas as mesas, com os filtros na URL, rolagem infinita e tempo real. */
function EvaluationsTab() {
    const [filters, setFilters, resetFilters] = useUrlFilters(DEFAULT_EVALUATION_FILTERS, EVALUATION_FILTER_SCHEMA)
    const params = useMemo(() => toEvaluationListParams(filters), [filters])
    const query = useEvaluationPages(params)
    const pages = query.data?.pages ?? []
    const items = pages.flatMap((page) => page.items)
    const total = pages[0]?.total ?? 0
    return (
        <div className="space-y-4">
            <ListFilters
                total={total}
                onClear={resetFilters}
                search={{ value: filters.q, onChange: (q) => setFilters((prev) => ({ ...prev, q })), placeholder: "Código ou título da tarefa", label: "Busca" }}
                secondary={
                    <>
                        <CentralFilter centrals={pages[0]?.centrals ?? []} selected={filters.centrals} onSelect={(values) => setFilters((prev) => ({ ...prev, centrals: values }))} />
                        <FilterGroup label="Período" className="min-w-[220px] flex-[1.5]">
                            <PresetDateRangeFilter startDate={filters.from} endDate={filters.to} onChange={(next) => setFilters((prev) => ({ ...prev, from: next.startDate, to: next.endDate }))} />
                        </FilterGroup>
                    </>
                }
            >
                <FilterGroup label="Tipo" className="min-w-[160px] flex-1">
                    <CadastroMultiSelect icon={ListChecks} aria-label="Tipo" placeholder="Todos" options={[...EVALUATION_KIND_OPTIONS]} selected={filters.kinds} onSelect={(values) => setFilters((prev) => ({ ...prev, kinds: values as EvaluationFilters["kinds"] }))} />
                </FilterGroup>
                <FilterGroup label="Desfecho" className="min-w-[160px] flex-1">
                    <CadastroMultiSelect icon={CircleDot} aria-label="Desfecho" placeholder="Todos" options={[...EVALUATION_OUTCOME_OPTIONS]} selected={filters.outcomes} onSelect={(values) => setFilters((prev) => ({ ...prev, outcomes: values as EvaluationFilters["outcomes"] }))} />
                </FilterGroup>
            </ListFilters>
            <InfiniteListView
                query={query}
                count={items.length}
                total={total}
                filtering={hasEvaluationFilters(filters)}
                onClearFilters={resetFilters}
                labels={{
                    loading: "Carregando avaliações",
                    error: "Não foi possível carregar as avaliações",
                    filteredTitle: "Nenhuma avaliação com estes filtros",
                    filteredDescription: "Ajuste ou limpe os filtros para ver mais avaliações.",
                    loadingMore: "Carregando mais avaliações…",
                }}
                empty={{ icon: ShieldCheck, title: "Nenhuma avaliação ainda", description: "As triagens aparecem quando um plano fica pronto, e as conferências ao fim de cada implementação, com o Agente Sentinela ativo." }}
            >
                <EvaluationList items={items} />
            </InfiniteListView>
        </div>
    )
}

const TABS: AgentPageTab[] = [
    { value: "avaliacoes", label: "Avaliações", render: () => <EvaluationsTab /> },
    { value: "calibracao", label: "Calibração", render: () => <CalibrationSection /> },
]

/**
 * Agente Sentinela (`/agente-sentinela`, OPE-232, D3): **Visão geral** (métricas), **Avaliações** (triagens e
 * conferências de todas as mesas, com filtros) e **Calibração** (D4). A configuração fica em Integrações › Agentes ›
 * Sentinela. Não é o agente rotineiro "Sentinela" (`/agentes-rotineiros/<id>`).
 */
export function SentinelPage() {
    useSentinelRealtime()
    const settings = useSentinelSettings()
    const availability = settings.data?.availability
    return <AgentPage agent="sentinela" tabs={TABS} availabilityReason={availability && !availability.available ? availability.reason : null} />
}
