"use client"

import { CheckCircle2, CheckSquare2, Circle, Sparkles, Square } from "lucide-react"
import { motion } from "framer-motion"
import { cn } from "@/lib/utils"
import type { OpencodeFormFieldOption } from "@/lib/ai/opencode-events"

/**
 * Alternativas de uma pergunta do agente desenhadas como **linhas selecionáveis** (no estilo do
 * OpenCode): cada opção numa linha própria, com o texto e, logo abaixo e mais discreta, a
 * descrição; a linha inteira é o botão. Escolha única usa semântica de rádio; múltipla, de
 * checkbox. Componente genérico e presentacional (mesa de trabalho e refinamento).
 *
 * Variante `cards` (Agente Sentinela, OPE-232): as mesmas opções como **cards de opção** numa grade, com o selo
 * "Recomendada" nas `recommended` (o que o plano já adotou). As linhas continuam o padrão.
 */
export function AgentQuestionOptions({
    id,
    options,
    value,
    multiple,
    disabled,
    onChange,
    variant = "rows",
    recommended = [],
}: {
    id: string
    options: OpencodeFormFieldOption[]
    value: string | string[]
    multiple: boolean
    disabled?: boolean
    onChange: (value: string | string[]) => void
    variant?: "rows" | "cards"
    recommended?: readonly string[]
}) {
    const cards = variant === "cards"
    const selected = (option: OpencodeFormFieldOption) => (multiple ? Array.isArray(value) && value.includes(option.value) : value === option.value)

    const toggle = (option: OpencodeFormFieldOption) => {
        if (multiple) {
            const current = Array.isArray(value) ? value : []
            onChange(current.includes(option.value) ? current.filter((item) => item !== option.value) : [...current, option.value])
        } else {
            onChange(option.value)
        }
    }

    return (
        <div role={multiple ? "group" : "radiogroup"} aria-labelledby={id} className={cards ? "grid gap-2 sm:grid-cols-2" : "space-y-1.5"}>
            {options.map((option) => {
                const isSelected = selected(option)
                const Icon = multiple ? (isSelected ? CheckSquare2 : Square) : isSelected ? CheckCircle2 : Circle
                return (
                    <motion.button
                        key={option.value}
                        type="button"
                        role={multiple ? "checkbox" : "radio"}
                        aria-checked={isSelected}
                        disabled={disabled}
                        onClick={() => toggle(option)}
                        whileTap={disabled ? undefined : { scale: cards ? 0.98 : 0.995 }}
                        animate={cards ? { scale: isSelected ? 1 : 0.995 } : undefined}
                        className={cn(
                            "flex w-full items-start gap-2.5 border text-left transition-colors disabled:opacity-60",
                            cards ? "h-full rounded-lg p-3 shadow-sm" : "rounded-md px-3 py-2",
                            isSelected ? "border-primary bg-primary/10" : "border-border hover:bg-muted/50",
                        )}
                    >
                        <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", isSelected ? "text-primary" : "text-muted-foreground")} aria-hidden />
                        <span className="min-w-0 space-y-0.5">
                            <span className="flex flex-wrap items-center gap-1.5 text-sm text-foreground">
                                {option.label}
                                {cards && recommended.includes(option.value) && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                        <Sparkles className="h-3 w-3" aria-hidden /> Recomendada
                                    </span>
                                )}
                            </span>
                            {option.description && <span className="block text-xs text-muted-foreground">{option.description}</span>}
                        </span>
                    </motion.button>
                )
            })}
        </div>
    )
}
