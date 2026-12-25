"use client"

import { useMemo } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { CircleDot, Cpu, Flag, Stethoscope } from "lucide-react"
import { CadastroMultiSelect } from "@/components/list/CadastroMultiSelect"
import { CadastroSearchPicker } from "@/components/list/CadastroSearchPicker"
import { FilterGroup } from "@/components/list/FilterGroup"
import { InfiniteListView } from "@/components/list/InfiniteListView"
import { ListFilters } from "@/components/list/ListFilters"
import { fadeUp } from "@/components/motion/presets"
import { PresetDateRangeFilter } from "@/components/ui/preset-date-range-filter"
import { useEpicGallery } from "@/features/epics/hooks/useEpicGraph"
import { useUrlFilters } from "@/hooks/useUrlFilters"
import { DEFAULT_RUN_FILTERS, ENGINE_OPTIONS, hasRunFilters, RUN_FILTER_SCHEMA, RUN_STATUS_OPTIONS, toRunListParams, type RunFilters } from "../../filters"
import { useRunPages } from "../../hooks/usePrognostic"
import { CyclesCard } from "../cycles/CyclesCard"
import { HealthCard } from "../HealthList"
import { MonitorCard } from "../monitor/MonitorCard"
import { RunList } from "./RunList"

/** Aba Análises: todas as análises, com os filtros na URL. Com um épico escolhido, mostra a situação das entregas dele. */
export function RunsTab({ onNew }: { onNew: (epicId: string) => void }) {
    const [filters, setFilters, resetFilters] = useUrlFilters(DEFAULT_RUN_FILTERS, RUN_FILTER_SCHEMA)
    const params = useMemo(() => toRunListParams(filters), [filters])
    const query = useRunPages(params)
    const gallery = useEpicGallery()
    const epics = useMemo(() => (gallery.data?.items ?? []).map(({ id, code, title }) => ({ value: id, label: `${code} · ${title}` })), [gallery.data])
    const archived = gallery.data?.items.find(({ id }) => id === filters.epico)?.status === "archived"
    const pages = query.data?.pages ?? []
    const items = pages.flatMap((page) => page.items)
    const total = pages[0]?.total ?? 0
    const change = (next: Partial<RunFilters>) => setFilters((previous) => ({ ...previous, ...next }))
    return (
        <div className="space-y-4">
            <ListFilters
                total={total}
                onClear={resetFilters}
                search={{ value: filters.q, onChange: (q) => change({ q }), placeholder: "Código ou título do épico", label: "Busca" }}
                secondary={
                    <>
                        <FilterGroup label="Motor" className="min-w-[160px] flex-1">
                            <CadastroMultiSelect icon={Cpu} searchable aria-label="Motor" placeholder="Todos" options={ENGINE_OPTIONS} selected={filters.motores} onSelect={(values) => change({ motores: values as RunFilters["motores"] })} />
                        </FilterGroup>
                        <FilterGroup label="Período" className="min-w-[220px] flex-[1.5]">
                            <PresetDateRangeFilter startDate={filters.inicio} endDate={filters.fim} onChange={({ startDate, endDate }) => change({ inicio: startDate, fim: endDate })} />
                        </FilterGroup>
                    </>
                }
            >
                <FilterGroup label="Épico" className="min-w-[200px] flex-1">
                    {/* Um épico por vez: a situação das entregas abaixo é a dele. */}
                    <CadastroSearchPicker aria-label="Épico" icon={Flag} options={epics} selected={filters.epico ? [filters.epico] : []} onSelect={(values) => change({ epico: values.at(-1) ?? "" })} />
                </FilterGroup>
                <FilterGroup label="Situação" className="min-w-[160px] flex-1">
                    <CadastroMultiSelect icon={CircleDot} searchable aria-label="Situação" placeholder="Todas" options={RUN_STATUS_OPTIONS} selected={filters.estados} onSelect={(values) => change({ estados: values as RunFilters["estados"] })} />
                </FilterGroup>
            </ListFilters>
            <AnimatePresence initial={false} mode="wait">
                {filters.epico && (
                    <motion.div key={filters.epico} variants={fadeUp} initial="hidden" animate="visible" exit="exit" className="space-y-4">
                        <MonitorCard epicId={filters.epico} archived={archived} />
                        <HealthCard epicId={filters.epico} />
                        <CyclesCard epicId={filters.epico} />
                    </motion.div>
                )}
            </AnimatePresence>
            <InfiniteListView
                query={query}
                count={items.length}
                total={total}
                filtering={hasRunFilters(filters)}
                onClearFilters={resetFilters}
                labels={{
                    loading: "Carregando análises",
                    error: "Não foi possível carregar as análises",
                    filteredTitle: "Nenhuma análise com estes filtros",
                    filteredDescription: "Ajuste ou limpe os filtros para ver mais análises.",
                    loadingMore: "Carregando mais análises…",
                }}
                empty={{ icon: Stethoscope, title: "Nenhuma análise ainda", description: "Escolha um épico com entregas publicadas para começar.", actionLabel: "Nova análise", onAction: () => onNew("") }}
            >
                <RunList items={items} />
            </InfiniteListView>
        </div>
    )
}
