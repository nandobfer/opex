"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Loader2, Play } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ReasonButton } from "@/components/ui/reason-button"
import { tabSwap } from "@/components/motion/presets"
import { NEW_RUN_STEPS, useNewRun, type NewRunOptions } from "../../hooks/useNewRun"
import { EngineStep } from "./EngineStep"
import { LinksStep } from "./LinksStep"
import { PeriodStep } from "./PeriodStep"
import { ScopeStep } from "./ScopeStep"

const STEPS = [ScopeStep, PeriodStep, LinksStep, EngineStep]

interface NewRunDialogProps extends NewRunOptions {
    open: boolean
    /** Épico já escolhido; vazio = o usuário escolhe. */
    epicId: string
    onClose: () => void
}

/** Nova análise em etapas. Nada roda nem gasta IA antes de "Iniciar análise". */
export const NewRunDialog = ({ open, onClose, ...content }: NewRunDialogProps) => (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent className="flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden">
            <NewRunContent {...content} onClose={onClose} />
        </DialogContent>
    </Dialog>
)

function NewRunContent({ epicId, onClose, taskIds, onStarted }: Omit<NewRunDialogProps, "open">) {
    const state = useNewRun(epicId, { taskIds, onStarted })
    const { step, setStep, blockedReason, submit, submitting } = state
    const Step = STEPS[step]!
    const last = step === STEPS.length - 1
    return (
        <>
            <DialogHeader>
                <DialogTitle>Nova análise</DialogTitle>
                <DialogDescription>
                    Etapa {step + 1} de {STEPS.length}: {NEW_RUN_STEPS[step]}
                </DialogDescription>
            </DialogHeader>
            <div className="-mx-6 min-h-0 flex-1 overflow-y-auto px-6 py-1">
                <AnimatePresence mode="wait" initial={false}>
                    <motion.div key={step} variants={tabSwap} initial="hidden" animate="visible" exit="exit">
                        <Step state={state} />
                    </motion.div>
                </AnimatePresence>
            </div>
            <DialogFooter className="gap-2 sm:space-x-0">
                <Button type="button" variant="outline" disabled={submitting} onClick={() => (step === 0 ? onClose() : setStep(step - 1))}>
                    {step === 0 ? "Fechar" : "Voltar"}
                </Button>
                <ReasonButton disabledReason={blockedReason} disabled={submitting} onClick={() => (last ? submit() : setStep(step + 1))}>
                    {last ? (
                        <>
                            {submitting ? <Loader2 className="animate-spin" aria-hidden /> : <Play aria-hidden />} Iniciar análise
                        </>
                    ) : (
                        "Continuar"
                    )}
                </ReasonButton>
            </DialogFooter>
        </>
    )
}
