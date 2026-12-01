"use client"

import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { CheckCircle2, CircleDashed, FileSearch, MessageSquarePlus, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { AgentQuestionOptions } from "@/components/agent-questions/AgentQuestionOptions"
import { cn } from "@/lib/utils"
import { answerDiffers } from "../../progress"
import type { DecisionAnswerInput } from "../../schemas"
import type { PlanDecision, PlanItem } from "../../types"
import { SentinelBadges } from "./SentinelBadges"

const EXCERPT_MAX = 320

/**
 * Card de uma decisão do dono (OPE-232): pergunta curta, selos (nota e motivo), o trecho do plano com "Ver no
 * plano", as opções como cards (escolha única ou múltipla, com a recomendada pré-selecionada — D8), "Outra
 * resposta" e a resposta livre. Cada escolha é salva na hora (`onAnswer`).
 */
export function DecisionCard({
    item,
    decision,
    threshold,
    interactive,
    pending,
    onAnswer,
    onOpenPlan,
}: {
    item: PlanItem
    decision: PlanDecision
    threshold: number
    interactive: boolean
    pending: boolean
    onAnswer: (answer: DecisionAnswerInput) => void
    onOpenPlan: (() => void) | null
}) {
    const answer = decision.answer
    const [otherOpen, setOtherOpen] = useState(Boolean(answer?.otherText))
    const [other, setOther] = useState(answer?.otherText ?? "")
    const [free, setFree] = useState(answer?.freeText ?? "")
    // A resposta mudou fora do card (outra vista, outra aba, reversão de falha): os textos acompanham.
    const [known, setKnown] = useState(answer)
    if (known !== answer) {
        setKnown(answer)
        if (other.trim() === (known?.otherText ?? "")) {
            setOther(answer?.otherText ?? "")
            setOtherOpen(Boolean(answer?.otherText))
        }
        if (free.trim() === (known?.freeText ?? "")) setFree(answer?.freeText ?? "")
    }
    const id = `decision-${decision.id}`
    const multiple = decision.kind === "multiple"
    const selected = answer?.optionIds ?? []
    const differs = answerDiffers(decision)
    const disabled = !interactive || pending
    const excerpt = item.excerpt.length > EXCERPT_MAX ? `${item.excerpt.slice(0, EXCERPT_MAX)}…` : item.excerpt
    const choose = (value: string | string[]) => {
        const optionIds = Array.isArray(value) ? value : [value]
        if (!optionIds.length && !other.trim()) return
        // Na múltipla, a "Outra resposta" salva continua valendo mesmo com a caixa fechada (revisão adversária, F5).
        const otherText = multiple ? (otherOpen && other.trim() ? other.trim() : (answer?.otherText ?? null)) : null
        onAnswer({ optionIds, otherText, freeText: null })
    }

    return (
        <motion.article
            layout="position"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            aria-labelledby={id}
            className={cn("space-y-3 rounded-xl border bg-card p-4 shadow-sm", differs ? "border-amber-500/50" : answer ? "border-border" : "border-primary/50")}
        >
            <header className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                    <h4 id={id} className="text-sm font-semibold leading-snug text-foreground">
                        {decision.question}
                    </h4>
                    <span className={cn("inline-flex shrink-0 items-center gap-1 text-[11px]", answer ? (differs ? "text-amber-300" : "text-emerald-300") : "text-muted-foreground")}>
                        {answer ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : <CircleDashed className="h-3.5 w-3.5" aria-hidden />}
                        {!answer ? "Pede sua decisão" : differs ? "Muda o plano" : answer.source === "recommended" ? "Como no plano" : "Decidida"}
                    </span>
                </div>
                <SentinelBadges score={item.score} threshold={threshold} categories={item.categories} forcedBy={item.forcedBy} topics={item.topics} />
                {(decision.context || item.reason) && <p className="text-xs text-muted-foreground">{decision.context ?? item.reason}</p>}
            </header>
            <blockquote className="space-y-1 border-l-2 border-md-quote/60 pl-3 text-xs text-muted-foreground">
                {item.heading && <p className="font-medium text-foreground/80">{item.heading}</p>}
                <p className="whitespace-pre-wrap">{excerpt}</p>
                {onOpenPlan && (
                    <button type="button" onClick={onOpenPlan} className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
                        <FileSearch className="h-3 w-3" aria-hidden /> Ver no plano
                    </button>
                )}
            </blockquote>
            {decision.kind === "free" ? (
                <div className="space-y-2">
                    <Textarea aria-label="Sua resposta" rows={2} value={free} disabled={disabled} onChange={(event) => setFree(event.target.value)} placeholder="Escreva a sua decisão…" />
                    {interactive && (
                        <div className="flex justify-end">
                            <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={pending || !free.trim() || free.trim() === answer?.freeText} onClick={() => onAnswer({ optionIds: [], otherText: null, freeText: free.trim() })}>
                                <Save className="h-3.5 w-3.5" aria-hidden /> Salvar resposta
                            </Button>
                        </div>
                    )}
                </div>
            ) : (
                <div className="space-y-2">
                    <AgentQuestionOptions
                        id={id}
                        variant="cards"
                        options={decision.options.map((option) => ({ value: option.id, label: option.label, description: option.description ?? undefined }))}
                        recommended={decision.recommendedIds}
                        value={multiple ? selected : (selected[0] ?? "")}
                        multiple={multiple}
                        disabled={disabled}
                        onChange={choose}
                    />
                    {interactive && !otherOpen && (
                        <button type="button" disabled={pending} onClick={() => setOtherOpen(true)} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                            <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden /> Outra resposta
                        </button>
                    )}
                    <AnimatePresence initial={false}>
                        {otherOpen && (
                            <motion.div key="other" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }} className="space-y-2 overflow-hidden">
                                <Textarea aria-label="Outra resposta" rows={2} value={other} disabled={disabled} onChange={(event) => setOther(event.target.value)} placeholder="Descreva outra resposta…" />
                                {interactive && (
                                    <div className="flex justify-end gap-2">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            disabled={pending}
                                            onClick={() => {
                                                // Cancelar descarta só o rascunho: volta ao texto salvo.
                                                setOther(answer?.otherText ?? "")
                                                setOtherOpen(false)
                                            }}
                                        >
                                            Cancelar
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="gap-1.5"
                                            disabled={pending || !other.trim() || other.trim() === answer?.otherText}
                                            onClick={() => onAnswer({ optionIds: multiple ? selected : [], otherText: other.trim(), freeText: null })}
                                        >
                                            <Save className="h-3.5 w-3.5" aria-hidden /> Salvar outra resposta
                                        </Button>
                                    </div>
                                )}
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            )}
        </motion.article>
    )
}
