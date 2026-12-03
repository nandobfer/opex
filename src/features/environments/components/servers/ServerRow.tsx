"use client"

import { formatDistanceToNow } from "date-fns"
import { ptBR } from "date-fns/locale"
import { CheckCircle2, CircleDashed, XCircle } from "lucide-react"
import { ItemNameLink } from "@/components/list/ItemNameLink"
import { TableAction } from "@/components/list/TableAction"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { environmentServerPath } from "../../constants"
import { environmentCountLabel, READINESS_LABELS, READINESS_VARIANTS, serverAddress } from "../../server-view"
import type { EnvironmentServerDto } from "../../types"

/** Colunas da linha (o skeleton usa as mesmas). */
export const SERVER_ROW_CLASS = "flex flex-col gap-2 py-3 md:grid md:grid-cols-[minmax(0,1fr)_14rem_8rem_2.5rem] md:items-center md:gap-4"

function LastTest({ server }: { server: EnvironmentServerDto }) {
    const test = server.lastTest
    if (!test) {
        return (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CircleDashed className="h-3.5 w-3.5" aria-hidden /> Nunca testado
            </span>
        )
    }
    const Icon = test.ok ? CheckCircle2 : XCircle
    return (
        <span className="flex min-w-0 items-center gap-1.5 text-xs" title={test.message}>
            <Icon className={`h-3.5 w-3.5 shrink-0 ${test.ok ? "text-success" : "text-destructive"}`} aria-hidden />
            <span className="truncate">
                {test.ok ? "Conectou" : "Falhou"} {formatDistanceToNow(new Date(test.at), { addSuffix: true, locale: ptBR })}
            </span>
        </span>
    )
}

/** Linha de um servidor: o nome leva ao formulário; host, usuário, a conexão pelo último teste, quantos ambientes e Remover. */
export function ServerRow({ server, onDelete }: { server: EnvironmentServerDto; onDelete: () => void }) {
    return (
        <div className={SERVER_ROW_CLASS} data-testid={`server-row-${server.id}`}>
            <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <ItemNameLink href={environmentServerPath(server.id)}>{server.name}</ItemNameLink>
                    {server.isDefault ? <Badge variant="secondary">Padrão</Badge> : null}
                    {server.readiness !== "ready" ? <Badge variant={READINESS_VARIANTS[server.readiness]}>{READINESS_LABELS[server.readiness]}</Badge> : null}
                </div>
                <p className="truncate font-mono text-xs text-muted-foreground">{serverAddress(server)}</p>
                {server.reason ? <p className="text-xs text-warning">{server.reason}</p> : null}
            </div>
            <LastTest server={server} />
            <span className="text-xs text-muted-foreground" title={server.environments.map((env) => env.name).join(", ") || undefined}>
                {environmentCountLabel(server.environmentCount)}
            </span>
            <span className="flex justify-end">
                <TableAction type="delete" onClick={onDelete} disabled={server.isDefault} disabledReason={server.isDefault ? "O Servidor do Opex não pode ser removido" : undefined} />
            </span>
        </div>
    )
}

export function ServerRowsSkeleton({ rows = 2 }: { rows?: number }) {
    return (
        <ul className="divide-y" aria-label="Carregando os servidores">
            {Array.from({ length: rows }, (_, index) => (
                <li key={index} className={SERVER_ROW_CLASS} data-testid="server-row-skeleton">
                    <div className="space-y-2">
                        <div className="flex items-center gap-2">
                            <Skeleton className="h-5 w-40" />
                            <Skeleton className="h-5 w-16" />
                        </div>
                        <Skeleton className="h-3 w-56" />
                    </div>
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-4 w-20" />
                    <Skeleton className="h-8 w-8 justify-self-end" />
                </li>
            ))}
        </ul>
    )
}
