import type { WorkbenchSentinelDto } from "./types"
import { implementBlock } from "./progress"

/**
 * Regras da barra da mesa a partir do resumo do Sentinela (`WorkbenchDto.sentinel`, OPE-232). Módulo puro: a
 * guarda do servidor (`implementBlockFor`) aplica a mesma regra (D7).
 */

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
