"use client"

import { AlertTriangle, ClipboardCheck, ClipboardList } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Skeleton } from "@/components/ui/skeleton"
import type { DeliveryGuideDto } from "../types"
import { GUIDE_ITEM_CLASS, GUIDE_LIST_CLASS } from "./DeliveryGuideItemCard"

/** Carregamento e geração: mesma moldura dos itens prontos. */
export function DeliveryGuideSkeleton() {
    return (
        <div className={GUIDE_LIST_CLASS} aria-hidden>
            {[0, 1].map((key) => (
                <div key={key} className={GUIDE_ITEM_CLASS}>
                    <div className="space-y-1">
                        <Skeleton className="h-4 w-24" />
                        <Skeleton className="h-5 w-2/3" />
                    </div>
                    <div className="space-y-1">
                        <Skeleton className="h-4 w-28" />
                        <Skeleton className="h-5 w-full" />
                    </div>
                    <div className="space-y-1">
                        <Skeleton className="h-4 w-28" />
                        <Skeleton className="h-5 w-5/6" />
                        <Skeleton className="h-5 w-3/4" />
                    </div>
                </div>
            ))}
        </div>
    )
}

/** Estados sem lista de mudanças: ainda sem guia, nenhuma mudança, falha ou geração interrompida. */
export function DeliveryGuideNotice({ guide, onGenerate, pending }: { guide: DeliveryGuideDto; onGenerate: () => void; pending: boolean }) {
    const action = guide.canGenerate ? { onAction: pending ? undefined : onGenerate } : {}
    if (guide.state === "empty") return <EmptyState icon={ClipboardCheck} title="Nenhuma mudança para conferir" description="Esta versão do código é igual à branch de origem." />
    if (guide.state === "none") return <EmptyState icon={ClipboardList} title="Esta mesa ainda não tem guia" description="O guia é gerado quando a prévia ou o Pull Request começa." {...action} actionLabel="Gerar guia" />
    return <EmptyState icon={AlertTriangle} title={guide.state === "interrupted" ? "A geração do guia foi interrompida" : "O guia não foi gerado"} description={`${guide.error ? `${guide.error}. ` : ""}A prévia e o Pull Request não dependem dele.`} {...action} actionLabel="Tentar novamente" />
}
