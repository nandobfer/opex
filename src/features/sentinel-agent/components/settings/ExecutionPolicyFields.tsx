"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { OptionTabs } from "@/components/ui/option-tabs"
import { ToggleCard } from "@/components/ui/toggle-card"
import { SENTINEL_EXECUTION_LABELS, type SentinelExecution } from "../../constants"
import type { CentralExecutionPolicy, ExecutionPolicy } from "../../schemas"
import { executionSummary } from "./SentinelPolicyFields"
import { SentinelThresholdSlider } from "./SentinelThresholdSlider"

/**
 * Ativação e limiar de UMA execução na aba Sentinela da central (OPE-248, D3): "Padrão global" (mostra o valor do
 * padrão daquela execução) ou "Personalizar". Personalizar a triagem não obriga a personalizar a conferência.
 */
export function ExecutionPolicyFields({ idPrefix, execution, value, globalValue, onChange, error }: { idPrefix: string; execution: SentinelExecution; value: CentralExecutionPolicy; globalValue: ExecutionPolicy | undefined; onChange: (next: CentralExecutionPolicy) => void; error?: string }) {
    const id = `${idPrefix}-${execution}`
    const label = SENTINEL_EXECUTION_LABELS[execution]
    return (
        <div className="space-y-3 rounded-lg border p-3" data-testid={`${id}-policy`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">{label}</p>
                <OptionTabs<"inherit" | "custom">
                    id={`${id}-origin`}
                    aria-label={`Origem da configuração da ${label.toLowerCase()}`}
                    size="xs"
                    options={[
                        { value: "inherit", label: "Padrão global" },
                        { value: "custom", label: "Personalizar" },
                    ]}
                    value={value.inherit ? "inherit" : "custom"}
                    onChange={(mode) => onChange({ ...value, inherit: mode === "inherit" })}
                />
            </div>
            <AnimatePresence mode="wait" initial={false}>
                {value.inherit ? (
                    <motion.p key="inherit" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="text-sm text-muted-foreground">
                        {globalValue ? executionSummary(globalValue) : "Padrão global"}
                    </motion.p>
                ) : (
                    <motion.div key="custom" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="space-y-3">
                        <ToggleCard id={`${id}-enabled`} checked={value.enabled} onCheckedChange={(enabled) => onChange({ ...value, enabled })} label={`${label} nesta central`} description={execution === "triage" ? "Desligada, o plano vai direto para Plano pronto, sem cards de decisão." : "Desligada, a implementação segue direto para o Adversário ou a prévia/PR."} />
                        {execution === "review" ? (
                            // D6: o limiar da conferência é um slider de 5 em 5.
                            <SentinelThresholdSlider id={`${id}-threshold`} label={`Limiar da ${label.toLowerCase()} (%)`} value={value.threshold} onChange={(threshold) => onChange({ ...value, threshold })} error={error} />
                        ) : (
                            <Field id={`${id}-threshold`} label={`Limiar da ${label.toLowerCase()} (%)`} error={error}>
                                <Input id={`${id}-threshold`} type="number" min={0} max={100} step={5} value={value.threshold} onChange={(event) => onChange({ ...value, threshold: event.target.value === "" ? 0 : Number(event.target.value) })} aria-invalid={error ? true : undefined} />
                            </Field>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    )
}
