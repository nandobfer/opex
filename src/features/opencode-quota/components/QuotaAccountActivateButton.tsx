"use client"

import { useIsMutating } from "@tanstack/react-query"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { CircleCheck, Zap } from "lucide-react"
import { cn } from "@/lib/utils"
import { OPENCODE_ACTIVATE_MUTATION_KEY, useActivateOpencodeAccount } from "@/features/opencode-accounts/hooks/useOpencodeAccounts"
import type { QuotaAccountLink } from "../logic"

/**
 * Ativar a conta do OpenCode pelo painel da quota (OPE-234), pelo mesmo caminho da aba Contas
 * (`activateAccount`; fora da rotação, põe em uso antes). Ativa: ícone fixo, sem ação. Demais:
 * aparece no hover/foco da linha (`group`), sempre visível em telas de toque.
 */
export function QuotaAccountActivateButton({ link }: { link: QuotaAccountLink }) {
    const activate = useActivateOpencodeAccount()
    const pending = useIsMutating({ mutationKey: OPENCODE_ACTIVATE_MUTATION_KEY }) > 0
    const reduceMotion = useReducedMotion()
    const label = link.active ? `Conta ${link.label} ativa` : `Usar a conta ${link.label}`
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            aria-pressed={link.active}
            disabled={link.active || pending}
            data-quota-activate={link.active ? "active" : "inactive"}
            onClick={(event) => {
                event.stopPropagation()
                activate.mutate({ integrationId: link.integrationId, accountId: link.accountId })
            }}
            className={cn(
                "relative z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-sm outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring",
                link.active
                    ? "cursor-default text-primary"
                    : "text-muted-foreground opacity-0 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 disabled:cursor-not-allowed [@media(hover:none)]:opacity-100",
            )}
        >
            <AnimatePresence initial={false} mode="wait">
                <motion.span
                    key={link.active ? "active" : "inactive"}
                    initial={{ opacity: 0, scale: reduceMotion ? 1 : 0.6 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: reduceMotion ? 1 : 0.6 }}
                    transition={{ duration: reduceMotion ? 0 : 0.15, ease: "easeOut" }}
                    className="flex"
                    aria-hidden
                >
                    {link.active ? <CircleCheck className="h-3.5 w-3.5" /> : <Zap className="h-3.5 w-3.5" />}
                </motion.span>
            </AnimatePresence>
        </button>
    )
}
