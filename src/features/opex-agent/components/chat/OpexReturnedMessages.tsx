"use client"

import { AnimatePresence, motion } from "framer-motion"
import { CornerDownLeft, X } from "lucide-react"
import { Button } from "@/components/ui/button"

/** Envios que falharam e não couberam no campo junto do que foi digitado depois (OPE-280): nada é cortado nem descartado. */
export function OpexReturnedMessages({ texts, onUse, onDiscard }: { texts: readonly string[]; onUse: (index: number) => void; onDiscard: (index: number) => void }) {
    return (
        <AnimatePresence initial={false}>
            {texts.map((text, index) => (
                <motion.div key={`${index}-${text.length}`} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden" data-testid="opex-returned-message">
                    <div className="mb-2 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs" role="status">
                        <div className="min-w-0 flex-1">
                            <p className="font-medium text-warning">Mensagem não enviada</p>
                            <p className="line-clamp-2 break-words text-muted-foreground">{text}</p>
                        </div>
                        <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2" onClick={() => onUse(index)}>
                            <CornerDownLeft className="h-3.5 w-3.5" aria-hidden /> Voltar ao campo
                        </Button>
                        <Button type="button" size="icon" variant="ghost" className="h-7 w-7 shrink-0" onClick={() => onDiscard(index)} aria-label="Descartar mensagem não enviada" title="Descartar">
                            <X className="h-3.5 w-3.5" aria-hidden />
                        </Button>
                    </div>
                </motion.div>
            ))}
        </AnimatePresence>
    )
}
