"use client"

import { useRef } from "react"
import { ChartNoAxesColumn } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { VirtualStack } from "@/components/list/VirtualStack"
import { isActiveStatus } from "../../constants"
import type { RunDetailDto } from "../../types"
import { FactItem } from "./FactItem"

/** Todas as medições lidas pela análise, inclusive as que não viraram achado. */
export function MetricsTab({ run }: { run: RunDetailDto }) {
    const scrollRef = useRef<HTMLDivElement>(null)
    if (run.facts.length === 0) return <EmptyState icon={ChartNoAxesColumn} title="Nenhuma medição" description={isActiveStatus(run.status) ? "As medições aparecem conforme são lidas." : "Não havia medições no período para as entregas escolhidas."} />
    const codes = new Map(run.scope.deliveries.map(({ taskId, code }) => [taskId, code]))
    return (
        <div ref={scrollRef} className="max-h-[70vh] overflow-y-auto rounded-xl border bg-card px-4 sm:px-5">
            <VirtualStack
                className="divide-y"
                count={run.facts.length}
                scrollRef={scrollRef}
                estimateSize={92}
                getKey={(index) => run.facts[index]!.id}
                renderItem={(index) => {
                    const fact = run.facts[index]!
                    return <FactItem fact={fact} code={fact.taskId ? codes.get(fact.taskId) : undefined} expired={run.expiredFacts[fact.id]} />
                }}
            />
        </div>
    )
}
