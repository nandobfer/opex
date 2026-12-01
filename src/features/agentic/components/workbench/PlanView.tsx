"use client"

import { useRef, useState } from "react"
import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { AnimatePresence, motion } from "framer-motion"
import { Markdown } from "@/components/ui/markdown"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PlanDecisions, usePlanTargetScroll } from "@/features/sentinel-agent/components/workbench/PlanDecisions"
import { useSentinelNav } from "@/features/sentinel-agent/components/workbench/SentinelNav"
import type { PlanVersionDto, WorkbenchDto } from "../../types"

/**
 * Versões do plano (a mais recente por padrão) com o pedido que originou cada uma e, no fim, as decisões do
 * Agente Sentinela daquela versão (OPE-232). "Ver no plano" troca para a versão do item e rola até o trecho.
 */
export function PlanView({ plans, workbench }: { plans: PlanVersionDto[]; workbench?: WorkbenchDto }) {
    // A versão escolhida no seletor; `nonce` diz de qual "Ver no plano" ela veio (um clique novo volta a mandar).
    const [picked, setPicked] = useState<{ version: number; nonce: number | null } | null>(null)
    const nav = useSentinelNav()
    const container = useRef<HTMLDivElement>(null)
    const target = nav?.planTarget ?? null
    const version = target && picked?.nonce !== target.nonce ? target.version : (picked?.version ?? null)
    const plan = plans.find((item) => item.version === version) ?? plans.at(-1)
    usePlanTargetScroll(container, plan?.version ?? 0)
    if (!plan) return null
    return (
        <div ref={container} className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">Gerado em {format(new Date(plan.createdAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}</p>
                {plans.length > 1 && (
                    <Select value={String(plan.version)} onValueChange={(value) => setPicked({ version: Number(value), nonce: target?.nonce ?? null })}>
                        <SelectTrigger className="w-40" aria-label="Versão do plano">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {[...plans].reverse().map((item) => (
                                <SelectItem key={item.version} value={String(item.version)}>
                                    Versão {item.version}
                                    {item.version === plans.length ? " (atual)" : ""}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                )}
            </div>
            <AnimatePresence mode="wait" initial={false}>
                <motion.div key={plan.version} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.18 }} className="space-y-3">
                    {plan.feedback && (
                        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
                            <p className="mb-1 text-xs font-medium text-primary">Pedido que originou esta versão</p>
                            <p className="whitespace-pre-wrap text-muted-foreground">{plan.feedback}</p>
                        </div>
                    )}
                    <Markdown>{plan.text}</Markdown>
                    {workbench && <PlanDecisions workbench={workbench} version={plan.version} />}
                </motion.div>
            </AnimatePresence>
        </div>
    )
}
