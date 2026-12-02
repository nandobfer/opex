"use client"

import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { hasMultipleAccounts, summaryLabel, summaryWindows } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/logic"
import type { QuotaProviderDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"
import type { QuotaAccountResolver } from "../hooks/useQuotaAccountLinks"
import { QuotaSummaryBar } from "./QuotaSummaryBar"

interface QuotaCompactListProps {
    providers: readonly QuotaProviderDto[]
    collapsedProviders: readonly string[]
    now: number
    resolve: QuotaAccountResolver
}

/**
 * Card recolhido: uma barra por conta dos provedores expandidos, com a primeira janela (quase sempre
 * a de 5h), rotulada "Provedor · janela", com o % semanal e o botão de ativar a conta (OPE-234).
 * Provedores recolhidos ficam ocultos.
 */
export function QuotaCompactList({ providers, collapsedProviders, now, resolve }: QuotaCompactListProps) {
    const reduceMotion = useReducedMotion()
    const visible = providers.filter((provider) => !collapsedProviders.includes(provider.id))
    return (
        <div className="space-y-1.5" data-testid="quota-compact">
            <AnimatePresence initial={false}>
                {visible.map((provider) => {
                    const multiAccount = hasMultipleAccounts(provider)
                    return (
                        <motion.div
                            key={provider.id}
                            data-quota-provider={provider.id}
                            initial={{ opacity: 0, y: reduceMotion ? 0 : 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: reduceMotion ? 0 : -4 }}
                            transition={{ duration: 0.2, ease: "easeOut" }}
                            className="space-y-1.5"
                        >
                            {summaryWindows(provider).map((window) => (
                                <QuotaSummaryBar key={window.id} provider={provider} window={window} now={now} label={summaryLabel(provider, window, multiAccount)} resolve={resolve} />
                            ))}
                        </motion.div>
                    )
                })}
            </AnimatePresence>
        </div>
    )
}
