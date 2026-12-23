import type { ReactNode } from "react"
import { RepoIndexProvider } from "@/features/github/components/RepoIndexProvider"
import { CentralColorsProvider } from "@/features/agentic/components/CentralColorsProvider"
import { WorkbenchProgressProvider } from "@/features/agentic/components/WorkbenchProgressProvider"
import { TimerProvider } from "@/features/time/components/TimerProvider"
import { EpicsProvider } from "@/features/epics/components/EpicsProvider"
import { TaskTaxonomyProvider } from "@/features/tasks/components/TaskTaxonomyProvider"

/**
 * Tarefas, página da tarefa e Horas agênticas compartilham os períodos ativos (somente leitura), o
 * índice de repositórios do GitHub, as cores das centrais (repositório na cor dela) e os épicos.
 */
export default function TarefasLayout({ children }: { children: ReactNode }) {
    return (
        <TimerProvider>
            <WorkbenchProgressProvider>
                <RepoIndexProvider enabled>
                    <CentralColorsProvider>
                        <TaskTaxonomyProvider>
                            <EpicsProvider>{children}</EpicsProvider>
                        </TaskTaxonomyProvider>
                    </CentralColorsProvider>
                </RepoIndexProvider>
            </WorkbenchProgressProvider>
        </TimerProvider>
    )
}
