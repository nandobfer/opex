"use client"

import Link from "next/link"
import { useWatch } from "react-hook-form"
import { Info } from "lucide-react"
import type { CentralForm } from "@/features/agentic/components/central/form"
import { SENTINEL_AI_TAB, SENTINEL_EXECUTIONS } from "../../constants"
import type { CentralSentinel } from "../../schemas"
import { useSentinelSettings } from "../../hooks/useSentinel"
import { SentinelPolicyCard } from "../settings/SentinelPolicyFields"
import { ExecutionPolicyFields } from "../settings/ExecutionPolicyFields"

/**
 * Aba "Sentinela" da central (OPE-232, D6 — dono em 01/12/2026): Padrão global (o da aba "Sentinela" de
 * `/integracoes/ia`) ou Personalizar, com os mesmos campos do padrão. Dentro de Personalizar, cada execução (triagem
 * do plano e conferência de desvios) tem o próprio Padrão global/Personalizar (OPE-248, D3). Faz parte do formulário
 * da central.
 */
export function SentinelCentralSection({ form }: { form: CentralForm }) {
    const sentinel = useWatch({ control: form.control, name: "sentinel" })
    const settings = useSentinelSettings().data
    const errors = form.formState.errors.sentinel
    const options = { shouldDirty: true, shouldValidate: true } as const
    const { inherit, ...policy } = sentinel
    const update = (next: Omit<CentralSentinel, "inherit">) => form.setValue("sentinel", { inherit, ...next }, options)
    return (
        <>
            {settings && !settings.settings.enabled && (
                <p className="flex items-start gap-2 rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>
                        O Agente Sentinela está desligado. Ligue em{" "}
                        <Link className="text-primary underline-offset-2 hover:underline" href={`/integracoes/ia?aba=${SENTINEL_AI_TAB}`}>
                            Integrações › Agentes › Sentinela
                        </Link>{" "}
                        para esta configuração valer.
                    </span>
                </p>
            )}
            <SentinelPolicyCard
                idPrefix="central-sentinel"
                title="Agente Sentinela"
                description="Decisões do dono no plano antes da implementação e desvios do que ele decidiu antes do Agente Adversário, nas mesas desta central."
                value={policy}
                onChange={update}
                globalValue={settings?.settings.defaults}
                inherited={{ value: inherit, onChange: (next) => form.setValue("sentinel.inherit", next, options) }}
                errors={{ topics: errors?.alwaysOwner?.topics?.message, paths: errors?.alwaysOwner?.paths?.message }}
                executions={SENTINEL_EXECUTIONS.map((execution) => (
                    <ExecutionPolicyFields
                        key={execution}
                        idPrefix="central-sentinel"
                        execution={execution}
                        value={policy[execution]}
                        globalValue={settings?.settings.defaults[execution]}
                        onChange={(next) => update({ ...policy, [execution]: next })}
                        error={errors?.[execution]?.threshold?.message}
                    />
                ))}
            />
        </>
    )
}
