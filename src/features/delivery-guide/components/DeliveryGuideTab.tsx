"use client"

import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, Loader2 } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { DURATION, listContainer } from "@/components/motion/presets"
import { Button } from "@/components/ui/button"
import { apiErrorMessage } from "@/lib/api"
import type { WorkbenchDto } from "@/features/agentic/types"
import { useDeliveryGuide, useGenerateDeliveryGuide } from "../hooks/useDeliveryGuide"
import type { DeliveryGuideDto } from "../types"
import { deliveryGuideTabLabel, deliveryGuideTabVisible, guideItemLink } from "../view-state"
import { DeliveryGuideItemCard, GUIDE_LIST_CLASS } from "./DeliveryGuideItemCard"
import { DeliveryGuideNotice, DeliveryGuideSkeleton } from "./DeliveryGuideStates"

/** Rótulo e visibilidade da aba "Entregue (N)" na faixa da mesa. */
export function useDeliveryGuideTab(workbench: WorkbenchDto): { visible: boolean; label: string } {
    const guide = useDeliveryGuide(workbench.id).data
    return { visible: deliveryGuideTabVisible(workbench.stage, guide), label: deliveryGuideTabLabel(guide) }
}

/** Aba "Entregue": o que mudou nesta versão da mesa, onde encontrar e como conferir. */
export function DeliveryGuideTab({ workbench }: { workbench: WorkbenchDto }) {
    const query = useDeliveryGuide(workbench.id)
    const generate = useGenerateDeliveryGuide(workbench.id)
    const guide = query.data
    return (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <AnimatePresence mode="wait" initial={false}>
                <motion.div key={guide ? `${guide.state}-${guide.startedAt ?? ""}` : query.isError ? "error" : "loading"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DURATION.fast }}>
                    {!guide ? (
                        query.isError ? (
                            <EmptyState icon={AlertTriangle} title="Não foi possível carregar o guia" description={apiErrorMessage(query.error, "Tente de novo em instantes")} actionLabel="Tentar novamente" onAction={() => void query.refetch()} />
                        ) : (
                            <DeliveryGuideSkeleton />
                        )
                    ) : guide.state === "generating" ? (
                        <div className="space-y-3">
                            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                                <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden /> Gerando o guia desta versão. A prévia e o Pull Request seguem sem esperar.
                            </p>
                            <DeliveryGuideSkeleton />
                        </div>
                    ) : guide.state === "done" ? (
                        <ReadyGuide guide={guide} workbench={workbench} onGenerate={() => generate.mutate()} pending={generate.isPending} />
                    ) : (
                        <DeliveryGuideNotice guide={guide} onGenerate={() => generate.mutate()} pending={generate.isPending} />
                    )}
                </motion.div>
            </AnimatePresence>
        </div>
    )
}

function ReadyGuide({ guide, workbench, onGenerate, pending }: { guide: DeliveryGuideDto; workbench: WorkbenchDto; onGenerate: () => void; pending: boolean }) {
    const links = guide.items.map((item) => guideItemLink(item, guide, workbench))
    return (
        <div className="space-y-3">
            {guide.previous && (
                <div role="status" className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                        <p className="font-medium text-foreground">Guia da versão anterior</p>
                        <p className="break-words text-muted-foreground">{guide.error ? `Não foi possível conferir a versão atual: ${guide.error}` : "O código está mudando. O guia novo substitui este na próxima prévia ou no Pull Request."}</p>
                    </div>
                    {guide.canGenerate && (
                        <Button size="sm" variant="outline" className="shrink-0" onClick={onGenerate} disabled={pending}>
                            Tentar novamente
                        </Button>
                    )}
                </div>
            )}
            {workbench.kind === "plugin" && links.some(Boolean) && <p className="text-xs text-muted-foreground">Para ver esta versão do plugin, ligue a prévia dele antes de abrir a tela.</p>}
            <motion.ul variants={listContainer} initial="hidden" animate="visible" className={GUIDE_LIST_CLASS} aria-label="Mudanças entregues">
                {guide.items.map((item, index) => (
                    <DeliveryGuideItemCard key={item.title} item={item} link={links[index] ?? null} />
                ))}
            </motion.ul>
            <p className="text-xs text-muted-foreground">“Entregue” é a versão desta mesa, não a publicação em produção. O guia foi escrito a partir do código e descreve o resultado esperado; ele não comprova que os passos foram testados.</p>
        </div>
    )
}
