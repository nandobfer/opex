"use client"

import { Link2Off } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { PAGE_SIZE } from "../constants"
import { formatCount } from "../format"
import { useObservabilityRead } from "../hooks/useObservability"
import { AssociationList } from "./AssociationList"
import { DeliveryLink, OperationLink } from "./links"
import { NewLinkCard } from "./NewLinkCard"
import { Pager } from "./Pager"
import { ReadView } from "./ReadView"
import { ReleaseChanges } from "./ReleaseChanges"
import type { ProjectTabProps } from "./tab"

const AssociationsSkeleton = () => (
    <div className="space-y-4" aria-label="Carregando as associações">
        <Skeleton className="h-4 w-72" />
        <Skeleton className="h-80 w-full" />
        <Skeleton className="h-48 w-full" />
    </div>
)

export function AssociationsTab({ project, filters, filtering, view, onView, options, onOpen }: ProjectTabProps) {
    const query = useObservabilityRead("associations", filters)
    return (
        <div className="space-y-4">
            <NewLinkCard project={project} options={options} />
            <ReadView query={query} skeleton={<AssociationsSkeleton />}>
                {({ items, changes, operations, linked }) => {
                    const page = Math.min(Number(view.pagina), Math.max(1, Math.ceil(items.length / PAGE_SIZE)))
                    return (
                        <>
                            {items.length > 0 ? (
                                <Card>
                                    <CardHeader className="pb-0">
                                        <CardTitle className="text-sm">Operações e entregas</CardTitle>
                                        <CardDescription className="text-xs">
                                            {formatCount(linked)} de {formatCount(operations)} operações têm entrega confirmada. Hipóteses não entram em nenhum total.
                                        </CardDescription>
                                    </CardHeader>
                                    <CardContent>
                                        <AssociationList
                                            project={project}
                                            items={items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
                                            title={({ operation, label, task }) => (
                                                <div className="flex flex-wrap items-baseline gap-x-2">
                                                    <OperationLink operation={operation} label={label} onOpen={onOpen} />
                                                    <span className="text-muted-foreground">em</span>
                                                    <DeliveryLink code={task.code} title={task.title} />
                                                    {task.epicCode && <span className="text-xs text-muted-foreground">Épico {task.epicCode}</span>}
                                                </div>
                                            )}
                                        />
                                        <Pager page={page} pageSize={PAGE_SIZE} total={items.length} onPage={(next) => onView({ pagina: String(next) })} />
                                    </CardContent>
                                </Card>
                            ) : (
                                <EmptyState icon={Link2Off} title="Nenhum vínculo" description={filtering ? "Nada com estes filtros. Limpe-os para ver todas as associações." : "As hipóteses aparecem quando uma operação nova surge junto de uma entrega. Você também pode vincular acima."} />
                            )}
                            <Card>
                                <CardHeader className="pb-2">
                                    <CardTitle className="text-sm">Versões e entregas</CardTitle>
                                    <CardDescription className="text-xs">Entregas comprovadas pelos commits de cada versão.</CardDescription>
                                </CardHeader>
                                <CardContent className="pt-2">
                                    <ReleaseChanges changes={changes} />
                                </CardContent>
                            </Card>
                        </>
                    )
                }}
            </ReadView>
        </div>
    )
}
