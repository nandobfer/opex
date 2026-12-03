"use client"

import { ScrollText } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { EnvironmentDeployProgressDto } from "../../types"
import { DeployProgress, type DeployProgressMeta } from "../DeployProgress"

/** `meta` da barra do card a partir da lista: o `serverNow` é o `checkedAt` e a diferença de relógio vem medida. */
export function listDeployMeta(progress: EnvironmentDeployProgressDto, serverNow: string, skewMs: number): DeployProgressMeta {
    return { type: "meta", startedAt: progress.startedAt, serverNow, estimateMs: progress.estimateMs, sampleSize: progress.sampleSize, initial: progress.initial, skewMs }
}

/**
 * Faixa "Implantando" do card (OPE-247): a mesma barra do modal do deploy (início e estimativa do servidor) e o atalho
 * Ver log, que abre o modal. Só existe enquanto o deploy está em andamento.
 */
export function EnvironmentDeployProgress({ meta, onOpen }: { meta: DeployProgressMeta; onOpen: () => void }) {
    return (
        <div className="flex flex-col gap-2 border-t border-primary/30 bg-primary/5 px-4 py-2 sm:flex-row sm:items-center" data-testid="environment-deploy-progress">
            <div className="min-w-0 flex-1">
                <DeployProgress meta={meta} label="Implantando" />
            </div>
            <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 gap-1.5 bg-transparent" onClick={onOpen}>
                <ScrollText className="h-3.5 w-3.5" aria-hidden /> Ver log
            </Button>
        </div>
    )
}
