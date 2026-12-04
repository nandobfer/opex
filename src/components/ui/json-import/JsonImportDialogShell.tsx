"use client"

import type { ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, ArrowLeft, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

const stepMotion = { initial: { opacity: 0, x: 12 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: -12 }, transition: { duration: 0.18 } }

export interface JsonImportDialogShellProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    title: string
    description: ReactNode
    step: "source" | "review"
    previewing: boolean
    importing: boolean
    /** Etapa 1 (arquivo ou texto). */
    sourceStep: ReactNode
    /** Skeleton da revisão enquanto o servidor compara. */
    reviewSkeleton: ReactNode
    /** Etapa 2 (revisão com os itens marcáveis). */
    reviewStep: ReactNode
    /** Falha da última gravação (a revisão continua aberta). */
    failure: string | null
    /** Aviso e confirmação explícita, só na revisão. */
    confirm: ReactNode
    /** "Ler …" na origem colada (o arquivo lê sozinho). */
    readLabel: string
    /** Mostra o "Ler …" (origem "Colar texto"). */
    showRead: boolean
    canRead: boolean
    onRead: () => void
    /** Texto do botão de gravar ("Importar 2 contas"). */
    submitLabel: string
    submittingLabel: string
    canSubmit: boolean
    onSubmit: () => void
    onBack: () => void
    /** Fechar (Cancelar, Esc ou clique fora); ignorado enquanto grava. */
    onClose: () => void
}

/**
 * Diálogo do Importar em JSON (OPE-237, extraído na OPE-257): origem → skeleton → revisão com transição animada,
 * alerta de falha, confirmação e o rodapé Voltar / Cancelar / Ler / Importar. Quem usa entrega o conteúdo das etapas.
 */
export function JsonImportDialogShell(props: JsonImportDialogShellProps) {
    const { open, onOpenChange, title, description, step, previewing, importing, failure } = props
    const close = (next: boolean) => {
        if (next) return onOpenChange(true)
        if (importing) return
        props.onClose()
    }
    return (
        <Dialog open={open} onOpenChange={close}>
            <DialogContent className="max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                <AnimatePresence mode="wait" initial={false}>
                    {step === "review" ? (
                        <motion.div key="review" {...stepMotion}>
                            {props.reviewStep}
                        </motion.div>
                    ) : previewing ? (
                        <motion.div key="loading" {...stepMotion}>
                            {props.reviewSkeleton}
                        </motion.div>
                    ) : (
                        <motion.div key="source" {...stepMotion}>
                            {props.sourceStep}
                        </motion.div>
                    )}
                </AnimatePresence>
                <AnimatePresence initial={false}>
                    {step === "review" && failure ? (
                        <motion.p key="failure" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                            {failure}
                        </motion.p>
                    ) : null}
                </AnimatePresence>
                {step === "review" ? props.confirm : null}
                <DialogFooter className="gap-2 sm:justify-between">
                    {step === "review" ? (
                        <Button type="button" variant="ghost" onClick={props.onBack} disabled={importing}>
                            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden /> Voltar
                        </Button>
                    ) : (
                        <span />
                    )}
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" onClick={() => close(false)} disabled={importing}>
                            Cancelar
                        </Button>
                        {step === "review" ? (
                            <Button type="button" onClick={props.onSubmit} disabled={!props.canSubmit || importing}>
                                {importing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Upload className="mr-2 h-4 w-4" aria-hidden />}
                                {importing ? props.submittingLabel : props.submitLabel}
                            </Button>
                        ) : props.showRead ? (
                            <Button type="button" onClick={props.onRead} disabled={!props.canRead || previewing}>
                                {previewing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}
                                {props.readLabel}
                            </Button>
                        ) : null}
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
