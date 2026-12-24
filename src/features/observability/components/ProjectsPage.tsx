"use client"

import { motion, useReducedMotion } from "framer-motion"
import { Activity } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { CadastroHeader } from "@/components/list/CadastroHeader"
import { Skeleton } from "@/components/ui/skeleton"
import { useObservabilityRead, useObservabilityRealtime } from "../hooks/useObservability"
import { PROJECT_CARD_HEIGHT, PROJECT_GRID } from "./layout"
import { ProjectCard } from "./ProjectCard"
import { ReadView } from "./ReadView"

const ProjectsSkeleton = () => (
    <div className={PROJECT_GRID} aria-label="Carregando os projetos">
        {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className={`${PROJECT_CARD_HEIGHT} w-full`} />
        ))}
    </div>
)

/** `/observabilidade`: projetos cadastrados e descobertos, com a situação de cada fonte. */
export function ProjectsPage() {
    const reduceMotion = useReducedMotion()
    const query = useObservabilityRead("projects")
    useObservabilityRealtime()
    return (
        <motion.section initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-4">
            <CadastroHeader title="Observabilidade" description="Uso, erros e tempo de resposta dos seus projetos, por versão e entrega." />
            <ReadView query={query} skeleton={<ProjectsSkeleton />} bare>
                {(projects) =>
                    projects.length > 0 ? (
                        <div className={PROJECT_GRID}>
                            {projects.map((project) => (
                                <ProjectCard key={project.id} project={project} />
                            ))}
                        </div>
                    ) : (
                        <EmptyState icon={Activity} title="Nenhum projeto" description="Os projetos aparecem quando o Prometheus encontra um alvo deles." />
                    )
                }
            </ReadView>
        </motion.section>
    )
}
