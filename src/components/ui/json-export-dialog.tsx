"use client"

import { useEffect, useState, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Check, Copy } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { ErrorState } from "@/components/feedback/ErrorState"

/** Altura do bloco do JSON (14 linhas), também usada pelo skeleton de carregamento. */
const JSON_ROWS = 14
const JSON_SKELETON_CLASS = "h-[19.5rem] w-full rounded-md"

interface JsonExportDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    title: string
    description: ReactNode
    /** O JSON a exibir; `null` enquanto carrega ou na falha. */
    text: string | null
    /** Rótulo acessível do bloco do JSON. */
    textLabel: string
    loading?: boolean
    /** Falha ao montar o JSON: mostra o erro com "Tentar novamente" e nenhum JSON. */
    error?: { title: string; description: string; onRetry?: () => void } | null
    /** Aviso acima do bloco (ex.: o JSON contém segredos). */
    notice?: ReactNode
    /** Controles acima do bloco (ex.: a escolha dos itens exportados, OPE-257). */
    controls?: ReactNode
    /** Estado vazio no lugar do JSON (ex.: nenhum item escolhido); com ele, Copiar fica desativado. */
    empty?: ReactNode
}

/**
 * Exportar em JSON (aba Visualização do Engramind, contas do OpenCode): o texto num bloco somente leitura, com
 * Copiar (o ícone vira "copiado") e Fechar. Carregando mostra o skeleton do bloco; a falha nunca mostra um JSON vazio.
 */
export function JsonExportDialog({ open, onOpenChange, title, description, text, textLabel, loading = false, error = null, notice, controls, empty }: JsonExportDialogProps) {
    const [copied, setCopied] = useState(false)
    useEffect(() => {
        if (!copied) return
        const timer = setTimeout(() => setCopied(false), 1800)
        return () => clearTimeout(timer)
    }, [copied])
    const copy = async () => {
        if (text === null) return
        try {
            await navigator.clipboard.writeText(text)
            setCopied(true)
            toast.success("JSON copiado")
        } catch {
            toast.error("Não foi possível copiar. Selecione o texto e copie manualmente.")
        }
    }
    const ready = text !== null && !loading && !error && !empty
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            {/* A altura cabe na janela: o corpo rola e o rodapé com Copiar fica sempre visível (OPE-257). */}
            <DialogContent className="flex max-h-[90dvh] max-w-xl flex-col">
                <DialogHeader className="shrink-0">
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1" data-slot="json-export-body">
                {controls}
                {ready && notice}
                <AnimatePresence mode="wait" initial={false}>
                    {empty ? (
                        <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                            {empty}
                        </motion.div>
                    ) : loading ? (
                        <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} aria-busy="true" aria-label="Carregando o JSON">
                            <Skeleton className={JSON_SKELETON_CLASS} />
                        </motion.div>
                    ) : error ? (
                        <motion.div key="error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                            <ErrorState title={error.title} description={error.description} onRetry={error.onRetry} />
                        </motion.div>
                    ) : text !== null ? (
                        <motion.div key="json" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                            <Textarea vim={false} readOnly value={text} rows={JSON_ROWS} aria-label={textLabel} className="font-mono text-xs" onFocus={(event) => event.currentTarget.select()} />
                        </motion.div>
                    ) : null}
                </AnimatePresence>
                </div>
                <DialogFooter className="shrink-0">
                    <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                        Fechar
                    </Button>
                    <Button type="button" onClick={() => void copy()} disabled={!ready}>
                        {copied ? <Check className="mr-2 h-4 w-4" aria-hidden /> : <Copy className="mr-2 h-4 w-4" aria-hidden />} {copied ? "Copiado" : "Copiar"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
