"use client"

import Link from "next/link"
import { motion } from "framer-motion"
import { ErrorState } from "@/components/feedback/ErrorState"
import { listContainer, listItem } from "@/components/motion/presets"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { formatMoment } from "@/features/observability/format"
import { taskPath } from "@/features/tasks/constants"
import { prognosticRunPath, RUN_STATUS_LABELS } from "../constants"
import { useEpicHealth } from "../hooks/usePrognostic"
import type { HealthDto } from "../types"
import { HealthBadge } from "./badges"

/** Situação atual de cada entrega do épico, com o último resultado válido. */
export function HealthCard({ epicId }: { epicId: string }) {
    const query = useEpicHealth(epicId)
    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">Situação das entregas</CardTitle>
            </CardHeader>
            <CardContent>
                {query.isLoading ? (
                    <div className="space-y-3" aria-label="Carregando a situação das entregas">
                        <Skeleton className="h-14 w-full" />
                        <Skeleton className="h-14 w-full" />
                    </div>
                ) : !query.data ? (
                    <ErrorState title="Não foi possível carregar a situação das entregas" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
                ) : query.data.length === 0 ? (
                    <p className="text-sm text-muted-foreground">O épico ainda não tem entregas.</p>
                ) : (
                    <motion.ul variants={listContainer} initial="hidden" animate="visible" className="max-h-[28rem] divide-y overflow-y-auto">
                        {query.data.map((item) => (
                            <HealthRow key={item.taskId} item={item} />
                        ))}
                    </motion.ul>
                )}
            </CardContent>
        </Card>
    )
}

function HealthRow({ item: { code, title, state, reason, result, lastAttempt } }: { item: HealthDto }) {
    return (
        <motion.li variants={listItem} className="space-y-1 py-3 text-sm first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
                <Link href={taskPath({ code })} className="min-w-0 break-words font-medium hover:underline">
                    <span className="font-mono text-xs text-muted-foreground">{code}</span> {title}
                </Link>
                <HealthBadge state={state} />
            </div>
            <p className="break-words text-muted-foreground">{reason}</p>
            {result && (
                <Link href={prognosticRunPath(result.runId)} className="block text-xs text-muted-foreground hover:underline">
                    Último resultado em {formatMoment(result.at)}
                </Link>
            )}
            {lastAttempt && (
                <Link href={prognosticRunPath(lastAttempt.runId)} className="block text-xs text-(--chart-negative-3) hover:underline">
                    A tentativa de {formatMoment(lastAttempt.at)} não trouxe resultado novo: {RUN_STATUS_LABELS[lastAttempt.status].toLowerCase()}
                </Link>
            )}
        </motion.li>
    )
}
