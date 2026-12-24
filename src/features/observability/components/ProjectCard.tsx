"use client"

import Link from "next/link"
import { Plus } from "lucide-react"
import { ItemNameLink } from "@/components/list/ItemNameLink"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { NEW_PROJECT_PATH, observabilityProjectPath } from "../constants"
import { formatMoment } from "../format"
import type { ProjectDto } from "../types"
import { PROJECT_CARD_HEIGHT } from "./layout"
import { SourceSignal } from "./SourceSignal"

/** Um projeto e a situação de cada fonte, em separado: cadastro não comprova coleta. */
export function ProjectCard({ project }: { project: ProjectDto }) {
    const { id, name, mapped, archivedAt, release } = project
    return (
        <Card className={PROJECT_CARD_HEIGHT}>
            <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                    <CardTitle className="min-w-0 text-base">{mapped ? <ItemNameLink href={observabilityProjectPath(id)}>{name}</ItemNameLink> : name}</CardTitle>
                    {archivedAt && <Badge variant="secondary">Arquivado</Badge>}
                    {!mapped && (
                        <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 bg-transparent">
                            <Link href={`${NEW_PROJECT_PATH}?alvo=${encodeURIComponent(id)}`} aria-label={`Cadastrar ${name}`}>
                                <Plus className="h-3.5 w-3.5" aria-hidden /> Cadastrar
                            </Link>
                        </Button>
                    )}
                </div>
                <CardDescription className="text-xs">
                    {archivedAt ? (
                        `Arquivado em ${formatMoment(archivedAt)}`
                    ) : release ? (
                        <>
                            No ar: <span className="font-mono">{release.label}</span>, desde {formatMoment(release.startedAt.at(-1) ?? null)}
                        </>
                    ) : mapped ? (
                        "Nenhuma versão registrada no Opex"
                    ) : (
                        "Alvo encontrado no Prometheus, ainda sem cadastro"
                    )}
                </CardDescription>
            </CardHeader>
            <CardContent className="pt-2">
                <dl className="space-y-3 text-sm">
                    <SourceSignal name="Métricas (Prometheus)" signal={project.prometheus} />
                    <SourceSignal name="Visitas (Umami)" signal={project.umami} />
                    <SourceSignal name="Versões e entregas" signal={project.deliveries} />
                    <SourceSignal name="Instrumentação" signal={project.instrumentation} />
                    <SourceSignal name="Histórico" signal={project.collection} />
                </dl>
            </CardContent>
        </Card>
    )
}
