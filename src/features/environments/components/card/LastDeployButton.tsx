"use client"

import { formatDistanceToNow } from "date-fns"
import { ptBR } from "date-fns/locale"
import { CheckCircle2, Loader2, XCircle } from "lucide-react"
import type { PortalDeploySummaryDto } from "../../types"

const LAST_DEPLOY = {
    success: { icon: CheckCircle2, text: "ok", className: "text-success" },
    failed: { icon: XCircle, text: "com falha", className: "text-destructive" },
    running: { icon: Loader2, text: "em andamento", className: "animate-spin text-primary" },
} as const

/** Rodapé do card (dono e portal, OPE-265): o último deploy (ícone, "há 2 horas", ref @ commit); o clique abre o modal. */
export function LastDeployButton({ deploy, onOpen }: { deploy: Pick<PortalDeploySummaryDto, "id" | "status" | "startedAt" | "ref" | "commit"> | null; onOpen: (deployId: string) => void }) {
    if (!deploy) return <span>Nenhum deploy ainda</span>
    const status = LAST_DEPLOY[deploy.status]
    const Icon = status.icon
    return (
        <button type="button" onClick={() => onOpen(deploy.id)} className="inline-flex min-w-0 items-center gap-1.5 rounded-sm text-left underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Icon className={`h-3.5 w-3.5 shrink-0 ${status.className}`} aria-hidden />
            <span className="truncate">
                Último deploy {status.text} {formatDistanceToNow(new Date(deploy.startedAt), { addSuffix: true, locale: ptBR })}
                {deploy.ref ? ` · ${deploy.ref}` : ""}
                {deploy.commit ? ` @ ${deploy.commit.slice(0, 8)}` : ""}
            </span>
        </button>
    )
}
