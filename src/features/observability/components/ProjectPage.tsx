"use client"

import type { ComponentType } from "react"
import { AnimatePresence } from "framer-motion"
import { Activity, Archive } from "lucide-react"
import { FormNotice } from "@/components/form-page/FormNotice"
import { AgentPageFrame } from "@/components/list/AgentPageFrame"
import { useUrlFilters } from "@/hooks/useUrlFilters"
import { OBSERVABILITY_PATH, OBSERVABILITY_TABS, TAB_LABELS, type ObservabilityTab } from "../constants"
import { formatMoment } from "../format"
import { DEFAULT_PAGE_STATE, DEFAULT_PROJECT_FILTERS, hasFilters, PAGE_SCHEMA, toReadFilters, type PageState } from "../filters"
import { useObservabilityOptions, useObservabilityRealtime } from "../hooks/useObservability"
import { useProjectRegistration } from "../hooks/useObservabilityProjects"
import { useOperationDetail } from "../hooks/useOperationDetail"
import { AssociationsTab } from "./AssociationsTab"
import { CompareTab } from "./CompareTab"
import { EvidenceTab } from "./EvidenceTab"
import { OperationDetailDialog } from "./OperationDetail"
import { OperationsTab } from "./OperationsTab"
import { OverviewTab } from "./OverviewTab"
import { useProjectActions } from "./ProjectActions"
import { ProjectFiltersBar } from "./ProjectFiltersBar"
import type { ProjectTabProps } from "./tab"

const TABS: Record<ObservabilityTab, ComponentType<ProjectTabProps>> = { geral: OverviewTab, operacoes: OperationsTab, comparar: CompareTab, evidencias: EvidenceTab, associacoes: AssociationsTab }
const TAB_OPTIONS = OBSERVABILITY_TABS.map((value) => ({ value, label: TAB_LABELS[value] }))

/** `/observabilidade/[projeto]`: abas, filtros e detalhe, todos na URL. */
export function ProjectPage({ project, name: initialName, archivedAt: initialArchivedAt }: { project: string; name: string; archivedAt: string | null }) {
    const [state, setState] = useUrlFilters(DEFAULT_PAGE_STATE, PAGE_SCHEMA)
    const { operation, open, close } = useOperationDetail()
    const options = useObservabilityOptions(project, state.ambiente).data
    useObservabilityRealtime(project)
    const detail = useProjectRegistration(project).data
    const { name, archivedAt } = detail ?? { name: initialName, archivedAt: initialArchivedAt }
    const archived = archivedAt !== null
    const { actions, menuActions, restore, dialog } = useProjectActions(project, name, detail)
    const patch = (change: Partial<PageState>) => setState((current) => ({ ...current, ...change }))
    // Outro filtro ou outra aba começa da primeira página.
    const restart = (change: Partial<PageState>) => patch({ pagina: "1", ...change })
    const filters = toReadFilters(project, state)
    const range = (de: string, ate: string) => restart({ de, ate })
    const Tab = TABS[state.aba]

    return (
        <>
            <AgentPageFrame
                id={`observabilidade-${project}`}
                icon={Activity}
                title={name}
                description="Uso, erros e tempo de resposta por versão, operação e entrega."
                backHref={OBSERVABILITY_PATH}
                backLabel="Voltar aos projetos"
                actions={actions}
                menuActions={menuActions}
                notice={
                    <AnimatePresence initial={false}>
                        {archivedAt && (
                            <FormNotice key="archived" tone="warning" icon={Archive} role="status" actions={restore}>
                                Projeto arquivado em {formatMoment(archivedAt)}. O histórico continua disponível, sem medições novas.
                            </FormNotice>
                        )}
                    </AnimatePresence>
                }
                tabs={TAB_OPTIONS}
                tab={state.aba}
                onTabChange={(aba) => restart({ aba: aba as ObservabilityTab })}
                filters={<ProjectFiltersBar filters={state} options={options} onChange={restart} onClear={() => restart(DEFAULT_PROJECT_FILTERS)} />}
            >
                <Tab project={project} archived={archived} environment={state.ambiente} filters={filters} filtering={hasFilters(state)} view={state} onView={patch} options={options} onOpen={open} onRange={range} />
            </AgentPageFrame>
            <OperationDetailDialog project={project} archived={archived} operation={operation} filters={filters} options={options} onRange={range} onClose={close} />
            {dialog}
        </>
    )
}
