"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { motion } from "framer-motion"
import { EyeOff, ShieldAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { cn } from "@/lib/utils"

/**
 * "Visualizar" de um segredo salvo: o valor vem da função `fetch` (buscado na hora, auditado no servidor), fica só
 * no estado do componente e some no Ocultar, ao desmontar ou depois de `ttlMs`. Nunca entra em cache de consulta.
 */
export function useSecretReveal(fetch: (() => Promise<string>) | undefined, ttlMs = 60_000) {
    const [value, setValue] = useState<string | null>(null)
    const [loading, setLoading] = useState(false)
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const alive = useRef(true)
    const hide = useCallback(() => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
        setValue(null)
    }, [])
    useEffect(() => {
        alive.current = true
        return () => {
            alive.current = false
            if (timer.current) clearTimeout(timer.current)
        }
    }, [])
    const reveal = useCallback(async () => {
        if (!fetch) return
        setLoading(true)
        try {
            const revealed = await fetch()
            if (!alive.current) return
            setValue(revealed)
            if (timer.current) clearTimeout(timer.current)
            timer.current = setTimeout(() => setValue(null), ttlMs)
        } catch (error) {
            toast.error(error instanceof Error && error.message ? error.message : "Não foi possível mostrar o valor salvo")
        } finally {
            if (alive.current) setLoading(false)
        }
    }, [fetch, ttlMs])
    return { value, loading, reveal, hide }
}

/** Valor revelado, somente leitura, com Copiar e Ocultar (abre animado; use dentro de um `AnimatePresence`). */
export function RevealedSecret({ value, noun, multiline = false, onHide }: { value: string; noun: string; multiline?: boolean; onHide: () => void }) {
    return (
        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden" data-testid="revealed-secret">
            <div className="space-y-1.5 rounded-md border border-warning/40 bg-muted/40 p-2">
                <div className="flex items-start gap-2">
                    <pre className={cn("min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-xs", multiline && "max-h-48 overflow-auto")}>{value}</pre>
                    <span className="flex shrink-0 items-center gap-1">
                        <CopyButton value={value} label={`Copiar ${noun}`} successMessage="Copiado." variant="outline" size="sm" resetMs={null} />
                        <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={onHide}>
                            <EyeOff className="h-4 w-4" aria-hidden /> Ocultar
                        </Button>
                    </span>
                </div>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden /> Visível por 1 minuto. Este acesso fica registrado na auditoria.
                </p>
            </div>
        </motion.div>
    )
}
