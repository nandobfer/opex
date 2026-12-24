"use client"

import { motion } from "framer-motion"
import { Play } from "lucide-react"
import { Button } from "@/components/ui/button"

interface EpicPickBarProps {
    chosen: number
    allowed: number
    onAll: () => void
    onStart: () => void
    onCancel: () => void
}

/** Escolha das entregas a iniciar, no pé do quadro: vale para o grafo e para a lista. */
export function EpicPickBar({ chosen, allowed, onAll, onStart, onCancel }: EpicPickBarProps) {
    return (
        <motion.div role="region" aria-label="Escolha das entregas" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.18 }} className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-card px-3 py-2">
            <p role="status" className="mr-auto text-sm">
                {chosen ? (chosen === 1 ? "1 entrega escolhida" : `${chosen} entregas escolhidas`) : "Escolha as entregas para iniciar"}
                <span className="text-muted-foreground"> de {allowed} {allowed === 1 ? "disponível" : "disponíveis"}</span>
            </p>
            <Button type="button" variant="ghost" size="sm" disabled={!allowed} onClick={onAll}>
                {allowed > 0 && chosen === allowed ? "Limpar" : "Escolher todas"}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onCancel}>
                Cancelar
            </Button>
            <Button type="button" size="sm" disabled={!chosen} onClick={onStart}>
                <Play className="h-3.5 w-3.5" aria-hidden /> Iniciar escolhidas
            </Button>
        </motion.div>
    )
}
