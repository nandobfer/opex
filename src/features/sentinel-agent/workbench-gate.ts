import type { WorkbenchDto } from "@/features/agentic/types"
import type { WorkbenchSentinelDto } from "./types"
import { implementBlock } from "./progress"

/**
 * Regras da barra da mesa a partir do resumo do Sentinela (`WorkbenchDto.sentinel`, OPE-232). Módulo puro: a
 * guarda do servidor (`implementBlockFor`) aplica a mesma regra (D7).
 */

/**
 * Versão vigente do plano: a numeração do ÚLTIMO plano gravado, nunca a quantidade de planos (revisão da prévia,
 * 01/12/2026). Na OPE-234 o mesmo turno gravou o plano duas vezes como "v1": comparar com a quantidade (2) deixou
 * os cards da Saída da IA e do plano só para leitura e desligou a trava do Implementar (D7).
 */
export function currentPlanVersion(plans: readonly { version: number }[] | null | undefined): number {
    return plans?.at(-1)?.version ?? 0
}

/** Motivo para o Implementar ficar desabilitado (D7) — só a triagem concluída da versão vigente conta. */
export function sentinelImplementBlockReason(sentinel: WorkbenchSentinelDto | null, planVersion: number): string | null {
    const triage = sentinel?.triage
    if (!triage || triage.state !== "done" || triage.planVersion !== planVersion || triage.outcome === "applied") return null
    return implementBlock({ total: triage.total, decided: triage.total - triage.pending, pending: triage.pending, differs: triage.differs })?.message ?? null
}

/** "Aplicar decisões e revisar o plano" disponível: triagem vigente toda respondida e com respostas que mudam o plano. */
export function sentinelCanApply(sentinel: WorkbenchSentinelDto | null, planVersion: number): boolean {
    const triage = sentinel?.triage
    return Boolean(triage && triage.state === "done" && triage.planVersion === planVersion && triage.outcome !== "applied" && triage.pending === 0 && triage.differs > 0)
}

/**
 * "Tentar a triagem novamente" disponível (OPE-235): a triagem do plano se aplica à central (OPE-248: a execução,
 * não só o agente) e a triagem mais recente é da versão vigente e falhou. A barra da mesa e a guarda do servidor (`sentinelRetriage`) usam esta regra.
 */
export function sentinelCanRetriage(sentinel: WorkbenchSentinelDto | null | undefined, planVersion: number): boolean {
    const triage = sentinel?.triage
    return Boolean((sentinel?.executions ? sentinel.executions.triage : sentinel?.applies) && triage && planVersion > 0 && triage.planVersion === planVersion && triage.state === "failed")
}

type GateWorkbench = Pick<WorkbenchDto, "stage" | "runState" | "slotQueue" | "plans">

/**
 * Os cards de decisão do plano aceitam resposta (D2): a mesa aguarda em "Plano pronto", a triagem é a mais recente,
 * é da versão vigente e não foi aplicada. A MESMA regra vale na aba Sentinela, no fim do plano e na Saída da IA.
 */
export function decisionsInteractive(workbench: GateWorkbench, triage: { id: string; planVersion: number; outcome: string | null } | null | undefined, latestTriageId: string | null | undefined): boolean {
    if (!triage) return false
    const waiting = workbench.stage === "plan_review" && workbench.runState !== "running" && !workbench.slotQueue
    return waiting && triage.id === latestTriageId && triage.planVersion === currentPlanVersion(workbench.plans) && triage.outcome !== "applied"
}

/** Os cards de desvio aceitam resposta (D2/D10): a mesa aguarda em "Desvios para decidir" e a conferência é a mais recente, ainda bloqueada. */
export function deviationsInteractive(workbench: Pick<WorkbenchDto, "stage" | "runState" | "slotQueue">, review: { id: string; outcome: string | null } | null | undefined, latestReviewId: string | null | undefined): boolean {
    if (!review) return false
    const waiting = workbench.stage === "sentinel_blocked" && workbench.runState !== "running" && !workbench.slotQueue
    return waiting && review.id === latestReviewId && review.outcome === "blocked"
}
