"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { motion } from "framer-motion"
import { FilterX, Github, Target } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { CadastroSearchPicker } from "@/components/list/CadastroSearchPicker"
import { FilterGroup } from "@/components/list/FilterGroup"
import { ListFilters } from "@/components/list/ListFilters"
import { listContainer } from "@/components/motion/presets"
import { Button } from "@/components/ui/button"
import { OptionTabs } from "@/components/ui/option-tabs"
import { usePersistentState } from "@/hooks/usePersistentState"
import { apiErrorMessage } from "@/lib/api"
import { EPIC_NEW_PATH } from "../../constants"
import { DEFAULT_GALLERY_FILTERS, EPIC_GALLERY_FILTERS_KEY, EPIC_GALLERY_STATUS_LABELS, EPIC_GALLERY_STATUSES, epicGalleryFiltersSchema, filterGallery, hasGalleryFilters, type EpicGalleryFilters } from "../../gallery-filters"
import { useEpicGallery, useEpicGraphRealtime } from "../../hooks/useEpicGraph"
import { EpicGalleryCard } from "./EpicGalleryCard"
import { EpicGalleryCardsSkeleton } from "./EpicGallerySkeleton"
import { GALLERY_GRID_CLASS } from "./gallery-layout"

/** Cartões por vez: cada um desenha o próprio grafo. */
const PAGE = 24
const STATUS_OPTIONS = EPIC_GALLERY_STATUSES.map((value) => ({ value, label: EPIC_GALLERY_STATUS_LABELS[value] }))

/** Galeria de épicos: a terceira visualização de Tarefas, só na área do dono. */
export function EpicGallery() {
    const router = useRouter()
    const { value: filters, setValue: setFilters, reset } = usePersistentState<EpicGalleryFilters>(EPIC_GALLERY_FILTERS_KEY, epicGalleryFiltersSchema, DEFAULT_GALLERY_FILTERS)
    const [limit, setLimit] = useState(PAGE)
    const query = useEpicGallery()
    useEpicGraphRealtime()

    const items = useMemo(() => query.data?.items ?? [], [query.data])
    const shown = useMemo(() => filterGallery(items, filters), [items, filters])
    const projects = useMemo(() => {
        const byId = new Map(items.map((item) => [item.projectId, { value: item.projectId, label: item.repo ?? item.projectName ?? "Sem repositório" }]))
        return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))
    }, [items])
    const set = <K extends keyof EpicGalleryFilters>(key: K, value: EpicGalleryFilters[K]) => {
        setLimit(PAGE)
        setFilters((prev) => ({ ...prev, [key]: value }))
    }
    const filtering = hasGalleryFilters(filters)
    const rest = shown.length - limit

    return (
        <div className="space-y-4">
            <ListFilters total={shown.length} search={{ value: filters.search, onChange: (value) => set("search", value), placeholder: "Código ou título do épico" }} onClear={reset}>
                <FilterGroup label="Repositório" className="min-w-[180px] flex-1">
                    <CadastroSearchPicker icon={Github} aria-label="Repositório" options={projects} selected={filters.projects} onSelect={(values) => set("projects", values)} pluralNoun="repositórios" searchPlaceholder="Buscar repositório..." />
                </FilterGroup>
                <FilterGroup label="Situação" className="min-w-[260px] flex-1">
                    <OptionTabs aria-label="Situação do épico" options={STATUS_OPTIONS} value={filters.status} onChange={(value) => set("status", value)} className="h-10 bg-transparent ring-1 ring-border" />
                </FilterGroup>
            </ListFilters>

            {query.isLoading ? (
                <EpicGalleryCardsSkeleton />
            ) : query.isError && !query.data ? (
                <ErrorState title="Não foi possível carregar os épicos" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
            ) : shown.length === 0 ? (
                items.length === 0 ? (
                    <EmptyState icon={Target} title="Nenhum épico ainda" description="Agrupe tarefas que dependem umas das outras num épico para ver o caminho até a entrega." actionLabel="Novo épico" onAction={() => router.push(EPIC_NEW_PATH)} />
                ) : (
                    <EmptyState
                        icon={FilterX}
                        title={filtering ? "Nenhum épico com estes filtros" : "Nenhum épico em andamento"}
                        description={filtering ? "Ajuste ou limpe os filtros para ver mais épicos." : "Os épicos concluídos continuam disponíveis em Todos."}
                        actionLabel={filtering ? "Limpar filtros" : "Ver todos"}
                        onAction={filtering ? reset : () => set("status", "all")}
                    />
                )
            ) : (
                <>
                    <motion.ul variants={listContainer} initial="hidden" animate="visible" className={GALLERY_GRID_CLASS} aria-label="Épicos">
                        {shown.slice(0, limit).map((epic) => (
                            <EpicGalleryCard key={epic.id} epic={epic} />
                        ))}
                    </motion.ul>
                    {rest > 0 && (
                        <Button type="button" variant="outline" className="w-full" onClick={() => setLimit((value) => value + PAGE)}>
                            Mostrar mais {Math.min(rest, PAGE)}
                        </Button>
                    )}
                </>
            )}
        </div>
    )
}
