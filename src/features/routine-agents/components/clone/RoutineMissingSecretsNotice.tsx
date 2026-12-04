"use client"

import { AnimatePresence, motion } from "framer-motion"
import { KeyRound } from "lucide-react"
import { Button } from "@/components/ui/button"

/**
 * Segredos do original que faltam neste clone (OPE-252): só os nomes (os valores nunca são copiados). Some
 * sozinho quando todos são cadastrados (o tempo real relê o agente). `onFill` abre o cadastro com o nome.
 */
export function RoutineMissingSecretsNotice({ names, source, onFill, fillLabel = "Preencher" }: { names: string[]; source?: string | null; onFill?: (name: string) => void; fillLabel?: string }) {
    return (
        <AnimatePresence initial={false}>
            {names.length > 0 && (
                <motion.div
                    key="missing-secrets"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden"
                    data-testid="routine-missing-secrets"
                >
                    <div className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-xs">
                        <p className="flex items-start gap-2">
                            <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                            <span>
                                {source ? `Clonado de "${source}". ` : ""}Os segredos não são copiados: cadastre de novo, na aba Segredos, os que o original usa.
                            </span>
                        </p>
                        <ul className="flex flex-wrap gap-1.5" aria-label="Segredos a preencher">
                            {names.map((name) => (
                                <li key={name} className="flex items-center gap-1">
                                    <code className="rounded bg-muted px-1.5 py-0.5">{name}</code>
                                    {onFill && (
                                        <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => onFill(name)} aria-label={`${fillLabel} ${name}`}>
                                            {fillLabel}
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    )
}
