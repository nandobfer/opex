"use client"

import { motion } from "framer-motion"
import { Loader2, ShieldAlert, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * Pedido de confiança na chave de um host SSH: mostra a impressão digital apresentada, como conferir na máquina
 * e o botão Confiar (a verificação nunca é desligada). Com `previous`, avisa que a identidade mudou. Use dentro
 * de um `AnimatePresence` (abre e fecha animado).
 */
export function HostKeyTrustPrompt({ fingerprint, previous = null, pending = false, onTrust, trustLabel = "Confiar" }: { fingerprint: string; previous?: string | null; pending?: boolean; onTrust: () => void; trustLabel?: string }) {
    const changed = Boolean(previous && previous !== fingerprint)
    return (
        <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className={cn("space-y-2 overflow-hidden rounded-md border p-3 text-sm", changed ? "border-destructive/50 bg-destructive/5" : "bg-muted/40")}
            role={changed ? "alert" : undefined}
        >
            {changed ? (
                <p className="flex items-start gap-2">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
                    <span>
                        A identidade do servidor mudou: a confiada era <span className="font-mono text-xs">{previous}</span>. Só confie se você reinstalou o servidor ou trocou a chave dele.
                    </span>
                </p>
            ) : null}
            <p>O host apresentou a chave:</p>
            <p className="break-all font-mono text-xs text-foreground">{fingerprint}</p>
            <p className="text-xs text-muted-foreground">Confira na máquina com: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</p>
            <Button type="button" size="sm" variant={changed ? "destructive" : "default"} className="gap-1.5" disabled={pending} onClick={onTrust}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ShieldCheck className="h-4 w-4" aria-hidden />}
                {trustLabel}
            </Button>
        </motion.div>
    )
}
