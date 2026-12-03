"use client"

import type { ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChipInput } from "@/components/ui/chip-input"
import { Field } from "@/components/ui/field"
import { FORM_GRID_WIDE } from "@/components/ui/form-grid"
import { OptionTabs } from "@/components/ui/option-tabs"
import { ToggleCard } from "@/components/ui/toggle-card"
import { DEVIATION_MODE_LABELS, DEVIATION_MODES, SENTINEL_EXECUTION_LABELS, SENTINEL_EXECUTIONS } from "../../constants"
import type { ExecutionPolicy, SentinelPolicy } from "../../schemas"

export interface PolicyErrors {
    topics?: string
    paths?: string
}

/** Campos gerais da política (os de cada execução ficam nas seções de execução ou nos blocos da central, OPE-248). */
export type GeneralPolicy = Pick<SentinelPolicy, "enabled" | "autoApprove" | "alwaysOwner" | "deviationMode">

/** "Ligada · limiar 70%" ou "Desligada" (resumo de uma execução). */
export const executionSummary = (value: ExecutionPolicy) => (value.enabled ? `Ligada · limiar ${value.threshold}%` : "Desligada")

/**
 * Campos da política do Sentinela (padrão global e personalização da central — o mesmo componente nos dois lugares).
 * `executions`: os blocos de ativação e limiar de cada execução (só na central; no padrão global ficam nas seções).
 */
export function SentinelPolicyFields<T extends GeneralPolicy>({ idPrefix, value, onChange, errors = {}, executions }: { idPrefix: string; value: T; onChange: (next: T) => void; errors?: PolicyErrors; executions?: ReactNode }) {
    const set = <K extends keyof GeneralPolicy>(key: K, next: GeneralPolicy[K]) => onChange({ ...value, [key]: next })
    return (
        <div className="space-y-4">
            <ToggleCard id={`${idPrefix}-enabled`} checked={value.enabled} onCheckedChange={(enabled) => set("enabled", enabled)} label="Agente Sentinela nas mesas" description="Triagem do plano pronto e conferência dos desvios ao fim de cada implementação, cada uma com ativação e limiar próprios." />
            <AnimatePresence initial={false}>
                {value.enabled && (
                    <motion.div key="fields" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="space-y-4 overflow-hidden">
                        {executions}
                        <Field id={`${idPrefix}-mode`} label="Desvios na implementação">
                            <OptionTabs
                                id={`${idPrefix}-mode`}
                                aria-label="Desvios na implementação"
                                options={DEVIATION_MODES.map((mode) => ({ value: mode, label: DEVIATION_MODE_LABELS[mode].label, tooltip: DEVIATION_MODE_LABELS[mode].description }))}
                                value={value.deviationMode}
                                onChange={(mode) => set("deviationMode", mode)}
                                className="w-full"
                            />
                        </Field>
                        <ToggleCard
                            id={`${idPrefix}-auto`}
                            checked={value.autoApprove}
                            onCheckedChange={(autoApprove) => set("autoApprove", autoApprove)}
                            label="Aprovar sozinho o plano sem decisões"
                            description="Quando a triagem não encontra nada que peça o dono, a implementação começa sem esperar o Implementar."
                            onLabel="Sim"
                            offLabel="Não"
                        />
                        <div className={FORM_GRID_WIDE}>
                            <Field id={`${idPrefix}-topics`} label="Temas que sempre exigem o dono" error={errors.topics}>
                                <ChipInput id={`${idPrefix}-topics`} value={value.alwaysOwner.topics} onChange={(topics) => set("alwaysOwner", { ...value.alwaysOwner, topics })} placeholder="Ex.: cobrança e Enter" max={30} />
                            </Field>
                            <Field id={`${idPrefix}-paths`} label="Caminhos que sempre exigem o dono" error={errors.paths}>
                                <ChipInput id={`${idPrefix}-paths`} value={value.alwaysOwner.paths} onChange={(paths) => set("alwaysOwner", { ...value.alwaysOwner, paths })} placeholder="Ex.: src/lib/auth/** e Enter" max={50} />
                            </Field>
                        </div>
                        <p className="text-xs text-muted-foreground">Tema ou caminho obrigatório vira decisão no plano e sempre para no gate de desvios, mesmo previsto no plano; depois de aprovado, não volta a parar enquanto o trecho não mudar.</p>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    )
}

/** Resumo da política no modo "Padrão global" da central (as duas execuções com ativação e limiar). */
export function PolicySummary({ value }: { value: SentinelPolicy | undefined }) {
    const rows: [string, string][] = value
        ? [
              ["Agente Sentinela", value.enabled ? "Ligado" : "Desligado"],
              ...(value.enabled
                  ? ([
                        ...SENTINEL_EXECUTIONS.map((execution) => [SENTINEL_EXECUTION_LABELS[execution], executionSummary(value[execution])]),
                        ["Desvios", DEVIATION_MODE_LABELS[value.deviationMode].label],
                        ["Aprovar sozinho sem decisões", value.autoApprove ? "Sim" : "Não"],
                        ["Temas obrigatórios", value.alwaysOwner.topics.join(", ") || "Nenhum"],
                        ["Caminhos obrigatórios", value.alwaysOwner.paths.join(", ") || "Nenhum"],
                    ] as [string, string][])
                  : []),
          ]
        : []
    return (
        <dl className="space-y-1 text-sm text-muted-foreground">
            {rows.map(([label, text]) => (
                <div key={label} className="flex items-center justify-between gap-3">
                    <dt>{label}</dt>
                    <dd className="text-right font-medium text-foreground">{text}</dd>
                </div>
            ))}
        </dl>
    )
}

/**
 * Card "Agente Sentinela" (D6, dono em 01/12/2026): na aba de `/integracoes/ia` edita o padrão global; na aba
 * "Sentinela" da central escolhe Padrão global (mostra o padrão) ou Personalizar (os mesmos campos, mais os blocos
 * de cada execução — OPE-248, D3).
 */
export function SentinelPolicyCard<T extends GeneralPolicy>({ idPrefix, value, onChange, errors, inherited, globalValue, executions, title = "Padrão das centrais", description }: {
    idPrefix: string
    value: T
    onChange: (next: T) => void
    errors?: PolicyErrors
    inherited?: { value: boolean; onChange: (inherit: boolean) => void }
    globalValue?: SentinelPolicy
    executions?: ReactNode
    title?: string
    description: string
}) {
    const inheriting = inherited?.value === true
    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {inherited && (
                    <OptionTabs<"inherit" | "custom">
                        id={`${idPrefix}-origin`}
                        aria-label="Origem da configuração do Agente Sentinela"
                        options={[
                            { value: "inherit", label: "Padrão global" },
                            { value: "custom", label: "Personalizar" },
                        ]}
                        value={inheriting ? "inherit" : "custom"}
                        onChange={(mode) => inherited.onChange(mode === "inherit")}
                        className="w-full"
                    />
                )}
                <AnimatePresence mode="wait" initial={false}>
                    {inheriting ? (
                        <motion.div key="inherit" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                            <PolicySummary value={globalValue} />
                        </motion.div>
                    ) : (
                        <motion.div key="custom" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
                            <SentinelPolicyFields idPrefix={idPrefix} value={value} onChange={onChange} errors={errors} executions={executions} />
                        </motion.div>
                    )}
                </AnimatePresence>
            </CardContent>
        </Card>
    )
}
