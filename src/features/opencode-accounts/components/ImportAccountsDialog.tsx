"use client"

import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, ArrowLeft, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { useImportAccountsFlow } from "../hooks/useImportAccountsFlow"
import { ImportReviewSkeleton, ImportReviewStep } from "./ImportReviewStep"
import { ImportSourceStep } from "./ImportSourceStep"

const stepMotion = { initial: { opacity: 0, x: 12 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: -12 }, transition: { duration: 0.18 } }

/**
 * Importar (OPE-237): recebe o JSON do `opencode auth export` (arquivo ou colado), mostra cada conta com o que vai
 * acontecer (Nova, Atualiza, Sem alteração…) antes de gravar, deixa tirar contas da importação e, com a confirmação
 * explícita, grava no OpenCode. Falha mantém o diálogo aberto com a seleção.
 */
export function ImportAccountsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const flow = useImportAccountsFlow(() => onOpenChange(false))
    const close = (next: boolean) => {
        if (next) return onOpenChange(true)
        if (flow.importing) return
        flow.reset()
        onOpenChange(false)
    }
    const count = flow.summary.selected
    const updating = flow.summary.selectedUpdate
    const canRead = flow.source === "text" && flow.text.trim() !== ""
    return (
        <Dialog open={open} onOpenChange={close}>
            <DialogContent className="max-w-2xl">
                <DialogHeader>
                    <DialogTitle>Importar contas do OpenCode</DialogTitle>
                    <DialogDescription>
                        {flow.step === "review"
                            ? "Clique nas contas que quer importar. Nada é gravado até você confirmar."
                            : "Envie o arquivo .json ou cole o JSON gerado pelo Exportar (ou pelo opencode auth export). As contas são listadas antes de qualquer gravação."}
                    </DialogDescription>
                </DialogHeader>
                <AnimatePresence mode="wait" initial={false}>
                    {flow.step === "review" ? (
                        <motion.div key="review" {...stepMotion}>
                            <ImportReviewStep
                                items={flow.items}
                                selected={flow.selected}
                                renew={flow.renew}
                                failures={flow.failure?.byId ?? new Map()}
                                summary={flow.summary}
                                onToggle={flow.toggleSelected}
                                onRenewChange={flow.setRenew}
                                onSelectAll={flow.selectAll}
                                onClearSelection={flow.clearSelection}
                            />
                        </motion.div>
                    ) : flow.previewing ? (
                        <motion.div key="loading" {...stepMotion}>
                            <ImportReviewSkeleton />
                        </motion.div>
                    ) : (
                        <motion.div key="source" {...stepMotion}>
                            <ImportSourceStep
                                source={flow.source}
                                onSourceChange={flow.setSource}
                                text={flow.text}
                                onTextChange={flow.setText}
                                fileName={flow.fileName}
                                onFile={flow.readFile}
                                errors={flow.errors}
                                empty={flow.empty}
                                disabled={flow.previewing}
                            />
                        </motion.div>
                    )}
                </AnimatePresence>
                <AnimatePresence initial={false}>
                    {flow.step === "review" && flow.failure ? (
                        <motion.p key="failure" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                            {flow.failure.message}
                        </motion.p>
                    ) : null}
                </AnimatePresence>
                {flow.step === "review" ? (
                    <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5">
                        <p className="text-xs text-muted-foreground">
                            Isso grava credenciais no OpenCode
                            {updating > 0 ? ` e substitui ${updating === 1 ? "a conta marcada" : `as ${updating} contas marcadas`} como Atualiza` : ""}.
                            {flow.renewing > 0 ? ` ${flow.renewing === 1 ? "1 conta será renovada" : `${flow.renewing} contas serão renovadas`} na importação.` : ""}
                        </p>
                        <div className="flex items-center gap-2">
                            <Checkbox id="opencode-import-confirm" checked={flow.confirmed} onCheckedChange={flow.setConfirmed} disabled={flow.importing || count === 0} />
                            <Label htmlFor="opencode-import-confirm" className="text-sm">
                                Entendo que as credenciais serão gravadas
                            </Label>
                        </div>
                    </div>
                ) : null}
                <DialogFooter className="gap-2 sm:justify-between">
                    {flow.step === "review" ? (
                        <Button type="button" variant="ghost" onClick={flow.back} disabled={flow.importing}>
                            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden /> Voltar
                        </Button>
                    ) : (
                        <span />
                    )}
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" onClick={() => close(false)} disabled={flow.importing}>
                            Cancelar
                        </Button>
                        {flow.step === "review" ? (
                            <Button type="button" onClick={flow.submit} disabled={count === 0 || !flow.confirmed || flow.importing}>
                                {flow.importing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Upload className="mr-2 h-4 w-4" aria-hidden />}
                                {flow.importing ? (flow.renewing > 0 ? "Importando e renovando…" : "Importando…") : count === 1 ? "Importar 1 conta" : `Importar ${count} contas`}
                            </Button>
                        ) : flow.source === "text" ? (
                            <Button type="button" onClick={flow.read} disabled={!canRead || flow.previewing}>
                                {flow.previewing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}
                                Ler contas
                            </Button>
                        ) : null}
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
