import type { SentinelExecution } from "./constants"
import type { CentralExecutionPolicy, CentralSentinel, ExecutionPolicy, SentinelPolicy, SentinelRunPolicy, SentinelRunSettings, SentinelSettings } from "./schemas"

/**
 * Política efetiva do Sentinela numa central (D6, 01/12/2026): o padrão global da aba "Sentinela" de
 * `/integracoes/ia` ou a personalização da aba "Sentinela" da central — o mesmo desenho de `resolveCentralCi`.
 * OPE-248 (D3): dentro de "Personalizar", cada execução pode continuar no padrão global (`inherit`).
 */
export function resolveCentralSentinel(settings: Pick<SentinelSettings, "defaults">, central: CentralSentinel | null | undefined): SentinelPolicy {
    if (!central || central.inherit) return settings.defaults
    const own = (value: CentralExecutionPolicy, fallback: ExecutionPolicy): ExecutionPolicy => (value.inherit ? fallback : { enabled: value.enabled, threshold: value.threshold })
    return {
        enabled: central.enabled,
        triage: own(central.triage, settings.defaults.triage),
        review: own(central.review, settings.defaults.review),
        autoApprove: central.autoApprove,
        alwaysOwner: central.alwaysOwner,
        deviationMode: central.deviationMode,
    }
}

/** Ativação e limiar efetivos de uma execução: a execução só vale com o Sentinela ligado na central. */
export function executionPolicy(policy: SentinelPolicy, execution: SentinelExecution): ExecutionPolicy {
    return { enabled: policy.enabled && policy[execution].enabled, threshold: policy[execution].threshold }
}

/** Política que a avaliação usa (o limiar é o da execução). */
export function runPolicy(policy: SentinelPolicy, execution: SentinelExecution): SentinelRunPolicy {
    return { autoApprove: policy.autoApprove, alwaysOwner: policy.alwaysOwner, deviationMode: policy.deviationMode, threshold: policy[execution].threshold }
}

/** Modelos, prazo e instruções de uma execução (as gerais antes das próprias, D2); nada vem da outra execução. */
export function executionRunSettings(settings: Pick<SentinelSettings, "instructions" | SentinelExecution>, execution: SentinelExecution): SentinelRunSettings {
    const own = settings[execution]
    const instructions = [settings.instructions.trim(), own.instructions.trim()].filter(Boolean).join("\n\n")
    return { writer: own.writer, scorer: own.scorer, timeoutSeconds: own.timeoutSeconds, instructions }
}

/** O Sentinela age nesta central? Agente ativo e a política efetiva ligada (alguma execução, ou a pedida). */
export function sentinelActive(settings: Pick<SentinelSettings, "enabled" | "defaults">, central: CentralSentinel | null | undefined, execution?: SentinelExecution): boolean {
    if (!settings.enabled) return false
    const policy = resolveCentralSentinel(settings, central)
    if (execution) return executionPolicy(policy, execution).enabled
    return executionPolicy(policy, "triage").enabled || executionPolicy(policy, "review").enabled
}
