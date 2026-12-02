"use client"

import { useEffect, useState } from "react"
import { motion } from "framer-motion"
import { CheckCircle2, CircleDashed, FileDiff, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Disclosure } from "@/components/ui/disclosure"
import { Textarea } from "@/components/ui/textarea"
import { OptionTabs } from "@/components/ui/option-tabs"
import { cn } from "@/lib/utils"
import { DEVIATION_ANSWER_LABELS, DEVIATION_ANSWERS, type DeviationAnswerKind } from "../../constants"
import { inPlanLabel } from "../../decide"
import { hunkLines } from "../../diff"
import type { DeviationAnswerInput } from "../../schemas"
import type { ReviewHunk } from "../../types"
import { DeviationExplanation } from "./DeviationExplanation"
import { SentinelBadges } from "./SentinelBadges"
import { useSentinelNav } from "./SentinelNav"

const DIFF_PREVIEW_LINES = 24

/** Classes do card (o skeleton da lista de desvios usa as mesmas). */
export const DEVIATION_CARD_CLASS = "space-y-3 rounded-xl border bg-card p-4 shadow-sm"

function DiffPreview({ text }: { text: string }) {
    const lines = text.split("\n")
    const shown = lines.slice(0, DIFF_PREVIEW_LINES)
    return (
        <pre className="max-h-64 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px] leading-relaxed">
            {shown.map((line, index) => (
                <span key={index} className={cn("block", line.startsWith("+") ? "text-emerald-300" : line.startsWith("-") ? "text-destructive" : "text-muted-foreground")}>
                    {line || " "}
                </span>
            ))}
            {lines.length > shown.length && <span className="block text-muted-foreground">… mais {lines.length - shown.length} linha(s)</span>}
        </pre>
    )
}

/**
 * Card de um desvio (OPE-232, D10): arquivo, linhas, nota, motivo e previsão no plano; a explicação do redator em
 * destaque com o diff recolhido em "Ver código" (OPE-238) — sem explicação, o diff aparece aberto —; e Manter a
 * mudança, Reverter ao plano ou Outra resposta. Sem pré-seleção: o plano não adotou nada para ele.
 */
export function DeviationCard({ hunk, threshold, interactive, pending, onAnswer }: { hunk: ReviewHunk; threshold: number; interactive: boolean; pending: boolean; onAnswer: (answer: DeviationAnswerInput) => void }) {
    const answer = hunk.answer
    const [choice, setChoice] = useState<DeviationAnswerKind | null>(answer?.answer ?? null)
    const [text, setText] = useState(answer?.text ?? "")
    // A resposta mudou fora do card (falha ao salvar revertida no cache, aprovação parcial, outra aba): o card
    // acompanha, a menos que haja um rascunho não salvo diferente da última resposta conhecida (revisão adversária).
    const [known, setKnown] = useState(answer)
    if (known !== answer) {
        const draft = choice !== (known?.answer ?? null) || (choice !== null && choice !== "keep" && text.trim() !== (known?.text ?? ""))
        const matchesNew = choice === (answer?.answer ?? null) && (choice === "keep" || text.trim() === (answer?.text ?? ""))
        setKnown(answer)
        if (!draft || matchesNew) {
            setChoice(answer?.answer ?? null)
            setText(answer?.text ?? "")
        }
    }
    const id = `deviation-${hunk.id}`
    const disabled = !interactive || pending
    // Escolha ou texto diferente do que está salvo no servidor (F7): selo "Não salvo" e as saídas da barra bloqueadas.
    const unsaved = interactive && choice !== null && (choice !== (answer?.answer ?? null) || (choice !== "keep" && text.trim() !== (answer?.text ?? "")))
    const setUnsaved = useSentinelNav()?.setUnsavedDeviation
    useEffect(() => {
        setUnsaved?.(hunk.id, unsaved)
        return () => setUnsaved?.(hunk.id, false)
    }, [setUnsaved, hunk.id, unsaved])
    const select = (value: DeviationAnswerKind) => {
        setChoice(value)
        // Trocar de opção não leva o texto da outra: volta ao texto salvo desta opção (ou vazio).
        setText(value === answer?.answer ? (answer.text ?? "") : "")
        // "Manter" e "Reverter ao plano" (texto opcional) salvam na hora; "Outra resposta" pede o texto.
        if (value === "keep") onAnswer({ answer: "keep", text: null })
        if (value === "revert") onAnswer({ answer: "revert", text: null })
    }
    return (
        <motion.article layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} aria-labelledby={id} className={cn(DEVIATION_CARD_CLASS, answer ? "border-border" : "border-amber-500/50")}>
            <header className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                    <h4 id={id} className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-foreground">
                        <FileDiff className="h-4 w-4 shrink-0 text-amber-300" aria-hidden />
                        <span className="truncate font-mono text-xs">{hunk.file}</span>
                        <span className="shrink-0 text-xs font-normal text-muted-foreground">{hunkLines(hunk)}</span>
                    </h4>
                    <span className={cn("inline-flex shrink-0 items-center gap-1 text-[11px]", unsaved ? "text-amber-300" : answer ? "text-emerald-300" : "text-muted-foreground")}>
                        {answer && !unsaved ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : <CircleDashed className="h-3.5 w-3.5" aria-hidden />}
                        {unsaved ? "Não salvo" : answer ? DEVIATION_ANSWER_LABELS[answer.answer].label : "Pede sua decisão"}
                    </span>
                </div>
                <SentinelBadges score={hunk.score} threshold={threshold} categories={hunk.categories} forcedBy={hunk.forcedBy} topics={hunk.topics} />
                <p className="text-xs text-muted-foreground">
                    {inPlanLabel(hunk.inPlan)}
                    {hunk.reason ? ` · ${hunk.reason}` : ""}
                </p>
            </header>
            {hunk.explanation ? (
                <>
                    <DeviationExplanation explanation={hunk.explanation} />
                    <Disclosure label="Ver código" openLabel="Ocultar código">
                        <DiffPreview text={hunk.text} />
                    </Disclosure>
                </>
            ) : (
                <DiffPreview text={hunk.text} />
            )}
            <OptionTabs
                aria-label="Decisão sobre o desvio"
                options={DEVIATION_ANSWERS.map((value) => ({ value, label: DEVIATION_ANSWER_LABELS[value].label, title: DEVIATION_ANSWER_LABELS[value].description }))}
                value={(choice ?? "") as DeviationAnswerKind}
                onChange={select}
                disabled={disabled}
                className="w-full"
            />
            {interactive && choice && choice !== "keep" && (
                <div className="space-y-2">
                    <Textarea
                        aria-label={choice === "other" ? "Outra resposta" : "Observação ao planejador"}
                        rows={2}
                        value={text}
                        disabled={disabled}
                        onChange={(event) => setText(event.target.value)}
                        placeholder={choice === "other" ? "Descreva o que fazer com esta mudança…" : "Opcional: o que o planejador deve considerar ao reverter…"}
                    />
                    <div className="flex justify-end">
                        <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={pending || (choice === "other" && !text.trim())} onClick={() => onAnswer({ answer: choice, text: text.trim() || null })}>
                            <Save className="h-3.5 w-3.5" aria-hidden /> Salvar decisão
                        </Button>
                    </div>
                </div>
            )}
            {!interactive && answer?.text && <p className="text-xs text-muted-foreground">Resposta: {answer.text}</p>}
        </motion.article>
    )
}
