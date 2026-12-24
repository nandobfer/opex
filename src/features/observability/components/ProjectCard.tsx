"use client"

import { ItemNameLink } from "@/components/list/ItemNameLink"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { observabilityProjectPath } from "../constants"
import { formatMoment } from "../format"
import type { ProjectDto, SignalDto, SignalState } from "../types"
import { PROJECT_CARD_HEIGHT } from "./layout"

const SIGNALS: Record<SignalState, { label: string; dot: string }> = {
    ok: { label: "Em dia", dot: "bg-(--chart-positive-1)" },
    partial: { label: "Parcial", dot: "bg-(--chart-negative-3)" },
    missing: { label: "Não encontrado", dot: "bg-(--chart-negative-2)" },
    unavailable: { label: "Fora do ar", dot: "bg-(--chart-negative-1)" },
    unchecked: { label: "Não verificado", dot: "bg-muted-foreground" },
}

function Signal({ name, signal }: { name: string; signal: SignalDto }) {
    const { label, dot } = SIGNALS[signal.state]
    return (
        <div className="space-y-0.5">
            <dt className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">{name}</span>
                <Badge variant="outline" className="gap-1.5 whitespace-nowrap font-medium">
                    <span className={cn("h-1.5 w-1.5 rounded-full", dot)} aria-hidden /> {label}
                </Badge>
            </dt>
            <dd className="text-xs text-muted-foreground" title={signal.checkedAt ? `Verificado em ${formatMoment(signal.checkedAt)}` : undefined}>
                {signal.message}
            </dd>
        </div>
    )
}

/** Um projeto e a situação de cada fonte, em separado: cadastro não comprova coleta. */
export function ProjectCard({ project }: { project: ProjectDto }) {
    const { id, name, mapped, release } = project
    return (
        <Card className={PROJECT_CARD_HEIGHT}>
            <CardHeader className="pb-2">
                <CardTitle className="text-base">{mapped ? <ItemNameLink href={observabilityProjectPath(id)}>{name}</ItemNameLink> : name}</CardTitle>
                <CardDescription className="text-xs">
                    {release ? (
                        <>
                            No ar: <span className="font-mono">{release.label}</span>, desde {formatMoment(release.startedAt.at(-1) ?? null)}
                        </>
                    ) : mapped ? (
                        "Nenhuma versão registrada no Opex"
                    ) : (
                        "Alvo encontrado no Prometheus, ainda sem métricas mapeadas"
                    )}
                </CardDescription>
            </CardHeader>
            <CardContent className="pt-2">
                <dl className="space-y-3 text-sm">
                    <Signal name="Métricas (Prometheus)" signal={project.prometheus} />
                    <Signal name="Visitas (Umami)" signal={project.umami} />
                    <Signal name="Instrumentação" signal={project.instrumentation} />
                    <Signal name="Histórico" signal={project.collection} />
                </dl>
            </CardContent>
        </Card>
    )
}
