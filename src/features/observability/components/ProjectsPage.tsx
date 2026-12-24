"use client"

import Link from "next/link"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { Activity, Archive, Plus } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Button } from "@/components/ui/button"
import { OptionTabs } from "@/components/ui/option-tabs"
import { Skeleton } from "@/components/ui/skeleton"
import { urlFilterCodecs, useUrlFilters, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import { NEW_PROJECT_PATH } from "../constants"
import { useObservabilityRead, useObservabilityRealtime } from "../hooks/useObservability"
import { PROJECT_CARD_HEIGHT, PROJECT_GRID } from "./layout"
import { ProjectCard } from "./ProjectCard"
import { ReadView } from "./ReadView"

interface ListState {
    situacao: "ativos" | "arquivados"
}
const DEFAULT_STATE: ListState = { situacao: "ativos" }
const STATE_SCHEMA: UrlFilterSchema<ListState> = { situacao: urlFilterCodecs.string(["ativos", "arquivados"]) }

const ProjectsSkeleton = () => (
    <div className={PROJECT_GRID} aria-label="Carregando os projetos">
        {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className={`${PROJECT_CARD_HEIGHT} w-full`} />
        ))}
    </div>
)

const AddProject = () => (
    <Button asChild className="h-9 gap-1.5 self-start sm:self-auto">
        <Link href={NEW_PROJECT_PATH}>
            <Plus className="h-4 w-4" aria-hidden /> Adicionar projeto
        </Link>
    </Button>
)

/** `/observabilidade`: projetos cadastrados e descobertos, com a situação de cada fonte. */
export function ProjectsPage() {
    const reduceMotion = useReducedMotion()
    const [{ situacao }, setState] = useUrlFilters(DEFAULT_STATE, STATE_SCHEMA)
    const query = useObservabilityRead("projects")
    useObservabilityRealtime()
    const archived = situacao === "arquivados"
    const count = (wanted: boolean) => (query.data ? ` (${query.data.data.filter(({ archivedAt }) => (archivedAt !== null) === wanted).length})` : "")
    return (
        <motion.section initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-4">
            <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                    <h1 className="text-lg font-semibold md:text-2xl">Observabilidade</h1>
                    <p className="mt-1 text-sm text-muted-foreground">Uso, erros e tempo de resposta dos seus projetos, por versão e entrega.</p>
                </div>
                <AddProject />
            </header>
            <OptionTabs
                aria-label="Situação dos projetos"
                options={[
                    { value: "ativos", label: `Ativos${count(false)}` },
                    { value: "arquivados", label: `Arquivados${count(true)}` },
                ]}
                value={situacao}
                onChange={(next) => setState({ situacao: next })}
            />
            <ReadView query={query} skeleton={<ProjectsSkeleton />} bare>
                {(projects) => {
                    const shown = projects.filter(({ archivedAt }) => (archivedAt !== null) === archived)
                    return (
                        <AnimatePresence mode="wait" initial={false}>
                            <motion.div key={situacao} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
                                {shown.length > 0 ? (
                                    <div className={PROJECT_GRID}>
                                        {shown.map((project) => (
                                            <ProjectCard key={project.id} project={project} />
                                        ))}
                                    </div>
                                ) : archived ? (
                                    <EmptyState icon={Archive} title="Nenhum projeto arquivado" description="Arquive um projeto na página dele quando não quiser mais medir." />
                                ) : (
                                    <EmptyState icon={Activity} title="Nenhum projeto" description="Cadastre um alvo que o Prometheus já coleta.">
                                        <AddProject />
                                    </EmptyState>
                                )}
                            </motion.div>
                        </AnimatePresence>
                    )
                }}
            </ReadView>
        </motion.section>
    )
}
