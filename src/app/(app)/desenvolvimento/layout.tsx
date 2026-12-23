import type { ReactNode } from "react"
import { DevCenterRoute } from "@/features/agentic/components/dev-center/DevCenterRoute"
import { EpicsProvider } from "@/features/epics/components/EpicsProvider"
import { RepoIndexProvider } from "@/features/github/components/RepoIndexProvider"

/**
 * Central de desenvolvimento: distribui o índice de repositórios do GitHub (avatar das centrais) e os épicos (tarefas bloqueadas) e
 * renderiza a tela inteira no layout (a tarefa vem da URL por `useParams`), para trocar de tarefa não
 * remontar as colunas. As páginas filhas não renderizam nada.
 */
export default function DesenvolvimentoLayout({ children }: { children: ReactNode }) {
    return (
        <RepoIndexProvider enabled>
            <EpicsProvider>
                <DevCenterRoute />
                {children}
            </EpicsProvider>
        </RepoIndexProvider>
    )
}
