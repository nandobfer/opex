"use client"

import { useMemo, useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { PanelsTopLeft, Plus } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { SortableList } from "@/components/ui/sortable-list"
import type { MuralOwnerFormInput } from "../../../murals/schemas"
import type { MuralSummaryDto } from "../../../murals/types"
import type { RoutineAgentDto } from "../../../types"
import { useRoutineAgents } from "../../../hooks/useRoutineAgents"
import { useCreateRoutineMural, useDeleteRoutineMural, useReorderRoutineMurals, useRoutineMurals, useUpdateRoutineMural } from "../../../hooks/useRoutineMurals"
import type { RoutineAgentOption } from "../../RoutineAgentPicker"
import { MuralForm } from "./MuralForm"
import { MuralRow, type MuralRowPanel } from "./MuralRow"
import { RoutineMuralsSectionSkeleton } from "./RoutineMuralsSectionSkeleton"
import { MURAL_ROW, MURALS_LIST, MURALS_SECTION, MURALS_SECTION_HEADER } from "./murals-section-layout"

/** Agentes para o seletor: os atuais e, nos murais, os arquivados que já têm acesso. */
export function muralAgentOptions(agents: readonly Pick<RoutineAgentDto, "id" | "title" | "status">[], murals: readonly Pick<MuralSummaryDto, "access">[]): RoutineAgentOption[] {
    const options = new Map<string, RoutineAgentOption>(agents.map((agent) => [agent.id, { id: agent.id, title: agent.title, archived: agent.status === "archived" }]))
    for (const mural of murals) for (const agent of mural.access) if (!options.has(agent.agentId)) options.set(agent.agentId, { id: agent.agentId, title: agent.name, archived: agent.archived })
    return [...options.values()]
}

/**
 * Seção Murais do editor do agente rotineiro (OPE-256): os murais a que o agente tem acesso, na ordem das abas dele
 * (arrastar reordena só neste agente), com criar, editar (nome, descrição e agentes com acesso), histórico do layout e
 * excluir. Cada ação salva na hora (como o Provisionamento), fora do "Salvar" do agente.
 */
export function RoutineMuralsSection({ agent }: { agent: Pick<RoutineAgentDto, "id" | "title"> }) {
    const reduced = useReducedMotion()
    const murals = useRoutineMurals(agent.id)
    const agents = useRoutineAgents("current")
    const create = useCreateRoutineMural(agent.id)
    const update = useUpdateRoutineMural(agent.id)
    const remove = useDeleteRoutineMural(agent.id)
    const reorder = useReorderRoutineMurals(agent.id)
    const [creating, setCreating] = useState(false)
    const [panel, setPanel] = useState<{ id: string; panel: MuralRowPanel } | null>(null)
    const [deleting, setDeleting] = useState<MuralSummaryDto | null>(null)
    const [leaving, setLeaving] = useState<{ mural: MuralSummaryDto; values: MuralOwnerFormInput } | null>(null)
    const list = useMemo(() => murals.data ?? [], [murals.data])
    const options = useMemo(() => muralAgentOptions(agents.data ?? [{ id: agent.id, title: agent.title, status: "active" }], list), [agents.data, agent.id, agent.title, list])

    const save = (mural: MuralSummaryDto, values: MuralOwnerFormInput) => update.mutate({ muralId: mural.id, input: values }, { onSuccess: () => setPanel(null) })
    const submitEdit = (mural: MuralSummaryDto, values: MuralOwnerFormInput) => {
        // Tirar o próprio agente da tela: confirma antes (o mural sai daqui e continua nos outros).
        if (!values.agentIds.includes(agent.id)) setLeaving({ mural, values })
        else save(mural, values)
    }
    const newForm = (
        <MuralForm idPrefix="mural-new" initial={{ nome: "", descricao: "", agentIds: [agent.id] }} agents={options} pending={create.isPending} submitLabel="Criar mural" onSubmit={(values) => create.mutate(values, { onSuccess: () => setCreating(false) })} onCancel={() => setCreating(false)} />
    )

    return (
        <div className={MURALS_SECTION}>
            <div className={MURALS_SECTION_HEADER}>
                <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-semibold">Murais</p>
                    <p className="text-xs text-muted-foreground">Cada mural é uma aba na página dos agentes com acesso. Arraste para mudar a ordem das abas deste agente.</p>
                </div>
                {!creating && list.length > 0 && (
                    <Button type="button" size="sm" className="gap-1.5" onClick={() => setCreating(true)}>
                        <Plus className="h-4 w-4" aria-hidden /> Novo mural
                    </Button>
                )}
            </div>
            <AnimatePresence initial={false}>
                {creating && (
                    <motion.div key="new" initial={reduced ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                        <div className={MURAL_ROW} data-testid="mural-new-form">
                            <p className="mb-3 text-xs font-semibold">Novo mural (nasce vazio: o agente escreve o layout na próxima execução, ou peça ao Agente Opex ou ao Maddox)</p>
                            {newForm}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
            {murals.isLoading ? (
                <RoutineMuralsSectionSkeleton />
            ) : murals.isError ? (
                <ErrorState title="Não foi possível carregar os murais" onRetry={() => void murals.refetch()} />
            ) : list.length === 0 ? (
                !creating && (
                    <EmptyState icon={PanelsTopLeft} title="Nenhum mural neste agente" description="Crie um mural para o agente mostrar informações numa aba da página dele, ou compartilhe com outros agentes.">
                        <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => setCreating(true)}>
                            <Plus className="h-4 w-4" aria-hidden /> Novo mural
                        </Button>
                    </EmptyState>
                )
            ) : (
                <SortableList
                    items={list}
                    getId={(mural) => mural.id}
                    onReorder={(next) => reorder.mutate(next.map((mural) => mural.id))}
                    handleLabel={(mural) => `Arrastar o mural ${mural.name}`}
                    className={MURALS_LIST}
                    itemClassName={MURAL_ROW}
                    renderItem={(mural, { handle }) => (
                        <MuralRow
                            mural={mural}
                            agentId={agent.id}
                            handle={handle}
                            panel={panel?.id === mural.id ? panel.panel : null}
                            agents={options}
                            pending={update.isPending}
                            onPanel={(next) => setPanel(next ? { id: mural.id, panel: next } : null)}
                            onSave={(values) => submitEdit(mural, values)}
                            onDelete={() => setDeleting(mural)}
                        />
                    )}
                />
            )}
            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => !open && setDeleting(null)}
                title={`Excluir o mural "${deleting?.name ?? ""}"?`}
                description={`Ele some ${deleting && deleting.access.length === 1 ? "de 1 agente" : `de ${deleting?.access.length ?? 0} agentes`}, e os dados, os erros e o histórico do layout são apagados. Não dá para desfazer.`}
                items={deleting?.access.map((item) => item.name) ?? []}
                confirmLabel="Excluir mural"
                variant="destructive"
                pending={remove.isPending}
                onConfirm={() => deleting && remove.mutate(deleting.id, { onSettled: () => setDeleting(null) })}
            />
            <ConfirmDialog
                open={leaving !== null}
                onOpenChange={(open) => !open && setLeaving(null)}
                title={`Tirar o mural "${leaving?.mural.name ?? ""}" deste agente?`}
                description={`O mural sai das abas de ${agent.title} e do catálogo dele a partir da próxima execução. Ele continua nos outros agentes com acesso${leaving ? ` (${leaving.values.agentIds.length})` : ""}.`}
                confirmLabel="Tirar deste agente"
                pending={update.isPending}
                onConfirm={() => leaving && update.mutate({ muralId: leaving.mural.id, input: leaving.values }, { onSettled: () => setLeaving(null), onSuccess: () => setPanel(null) })}
            />
        </div>
    )
}
