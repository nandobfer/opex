"use client"

import type { ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Route, X } from "lucide-react"
import { listItem } from "@/components/motion/presets"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"
import { ATTENTION_LABELS, type AttentionItem } from "../../execution/attention"
import { INELIGIBLE_LABELS } from "../../execution/eligibility"
import type { EpicExecutionDto } from "../../execution/types"
import { recommendationReason, type EpicPlanning } from "../../graph/planning"
import type { GraphNodeDto } from "../../graph/types"
import type { EpicWaves } from "../../graph/waves"
import { PanelSkeleton } from "../graph/panel/PanelFields"
import { MissingEstimates } from "./MissingEstimates"

export interface NextDeliveriesProps {
    nodes: readonly GraphNodeDto[]
    execution: EpicExecutionDto | undefined
    planning: EpicPlanning
    waves: EpicWaves
    attention: readonly AttentionItem[]
    criticalShown: boolean
    onCritical: () => void
    onNavigate: (key: string) => void
    onAttention: (item: AttentionItem) => void
    onClose: () => void
}

const NEXT_MAX = 20
const count = (value: number) => (value === 1 ? "1 entrega" : `${value} entregas`)

function Section({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
    return (
        <section aria-label={title} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{title}</h3>
                {extra}
            </div>
            {children}
        </section>
    )
}

interface Entry {
    key: string
    id: string
    label: string
    title?: string
    detail: string
}

function Entries({ items, ordered = false, tone, onNavigate }: { items: readonly Entry[]; ordered?: boolean; tone?: "warning"; onNavigate: (key: string) => void }) {
    const List = ordered ? "ol" : "ul"
    return (
        <List className="space-y-1">
            <AnimatePresence initial={false}>
                {items.map((item, index) => (
                    <motion.li key={item.id} variants={listItem} initial="hidden" animate="visible" exit="exit">
                        <button type="button" className="flex w-full gap-2 rounded-md border bg-background px-2.5 py-2 text-left hover:border-primary/50" onClick={() => onNavigate(item.key)}>
                            {ordered && <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{index + 1}</span>}
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm">
                                    <span className="font-mono text-xs font-semibold text-primary">{item.label}</span> {item.title}
                                </span>
                                <span className={cn("block text-xs", tone === "warning" ? "text-warning" : "text-muted-foreground")}>{item.detail}</span>
                            </span>
                        </button>
                    </motion.li>
                ))}
            </AnimatePresence>
        </List>
    )
}

function Body({ nodes, execution, planning, waves, attention, criticalShown, onCritical, onNavigate, onAttention }: Omit<NextDeliveriesProps, "onClose">) {
    if (!execution) return <PanelSkeleton />
    const byKey = new Map(nodes.map((node) => [node.key, node]))
    const situation = new Map(execution.tasks.map((task) => [task.taskId, task]))
    const eligible = new Set(execution.eligible)
    const pending = planning.order.flatMap((key) => byKey.get(key) ?? [])
    const entry = (node: GraphNodeDto, detail: string): Entry => ({ key: node.key, id: node.key, label: node.label, title: node.title, detail })
    const ready = pending.filter((node) => node.task && eligible.has(node.task.id)).map((node) => entry(node, recommendationReason(node, planning)))
    const next = pending.flatMap((node): Entry[] => {
        const reason = node.task && situation.get(node.task.id)?.ineligible
        if (!reason || reason === "not_counted" || reason === "finished" || reason === "workbench") return []
        return [entry(node, node.blockers.length ? `Espera ${node.blockers.map((item) => item.label).join(", ")}` : INELIGIBLE_LABELS[reason])]
    })
    const { criticalPath, bottlenecks, plans } = planning
    return (
        <div className="space-y-5">
            {attention.length > 0 && (
                <Section title={`Precisa de mim (${attention.length})`}>
                    <Entries tone="warning" onNavigate={(key) => attention.filter((item) => item.key === key).slice(0, 1).forEach(onAttention)} items={attention.map((item) => ({ key: item.key, id: `${item.key}:${item.kind}`, label: item.label, title: ATTENTION_LABELS[item.kind], detail: item.detail }))} />
                </Section>
            )}
            <Section title="Podem começar agora">{ready.length ? <Entries ordered items={ready} onNavigate={onNavigate} /> : <p className="text-sm text-muted-foreground">Nenhuma entrega disponível agora.</p>}</Section>
            {next.length > 0 && (
                <Section title="Em seguida">
                    <Entries items={next.slice(0, NEXT_MAX)} onNavigate={onNavigate} />
                    {next.length > NEXT_MAX && <p className="text-xs text-muted-foreground">E mais {count(next.length - NEXT_MAX)}.</p>}
                </Section>
            )}
            {criticalPath.keys.length > 1 && (
                <Section
                    title="Caminho crítico"
                    extra={
                        <Button type="button" variant="outline" size="sm" className="h-8" aria-pressed={criticalShown} onClick={onCritical}>
                            <Route className="h-3.5 w-3.5" aria-hidden /> {criticalShown ? "Tirar destaque" : "Destacar"}
                        </Button>
                    }
                >
                    <p className="text-sm">{criticalPath.keys.map((key) => byKey.get(key)?.label ?? key).join(" → ")}</p>
                    <p className="text-xs text-muted-foreground">
                        {criticalPath.hours !== null
                            ? `${criticalPath.hours.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h estimadas em sequência. Atrasar uma delas atrasa o épico.`
                            : `Maior sequência: ${count(criticalPath.keys.length)}. ${criticalPath.missingEstimates === 1 ? "Falta a estimativa de 1 entrega" : `Faltam as estimativas de ${criticalPath.missingEstimates} entregas`} para calcular em horas.`}
                    </p>
                    {criticalPath.hours === null && <MissingEstimates nodes={pending} />}
                </Section>
            )}
            {bottlenecks.length > 0 && (
                <Section title="Gargalos">
                    <Entries onNavigate={onNavigate} items={bottlenecks.flatMap((key) => (byKey.has(key) ? [entry(byKey.get(key)!, `Segura ${count(plans.get(key)!.direct.length + plans.get(key)!.indirect.length)}`)] : []))} />
                </Section>
            )}
            {waves.waves.length > 0 && (
                <Section title="Ondas">
                    <ul className="space-y-1 text-sm">
                        {waves.waves.map((wave) => {
                            const outside = [...new Set(wave.keys.flatMap((key) => waves.conditions.get(key) ?? []))]
                            return (
                                <li key={wave.number} className="flex flex-wrap justify-between gap-x-2">
                                    <span>Onda {wave.number}</span>
                                    <span className="tabular-nums text-muted-foreground">
                                        {wave.keys.filter((key) => byKey.get(key)?.delivered).length} de {count(wave.keys.length)}
                                    </span>
                                    {outside.length > 0 && <span className="w-full text-xs text-warning">Também depende de fora do épico: {outside.join(", ")}</span>}
                                </li>
                            )
                        })}
                    </ul>
                </Section>
            )}
        </div>
    )
}

/** Próximas entregas ao lado do canvas. */
export function NextDeliveriesPanel({ onClose, ...body }: NextDeliveriesProps) {
    return (
        <motion.aside
            aria-label="Próximas entregas"
            initial={{ x: 24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 24, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="absolute inset-y-0 right-0 z-10 flex w-[min(380px,90%)] flex-col border-l bg-card shadow-xl"
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return
                event.preventDefault()
                onClose()
            }}
        >
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
                <h2 className="text-base font-semibold">Próximas entregas</h2>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Fechar próximas entregas" onClick={onClose}>
                    <X className="h-4 w-4" aria-hidden />
                </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
                <Body {...body} />
            </div>
        </motion.aside>
    )
}

/** No celular, folha que sobe de baixo. */
export function NextDeliveriesDrawer({ onClose, ...body }: NextDeliveriesProps) {
    return (
        <Sheet open onOpenChange={(open) => !open && onClose()}>
            <SheetContent className="flex h-[75dvh] flex-col gap-0 overflow-hidden p-0">
                <SheetTitle className="shrink-0 py-3 pl-3 pr-12 text-base font-semibold">Próximas entregas</SheetTitle>
                <SheetDescription className="sr-only">Ordem recomendada, caminho crítico e ondas do épico</SheetDescription>
                <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
                    <Body {...body} />
                </div>
            </SheetContent>
        </Sheet>
    )
}
