/**
 * OPE-279: índices do acompanhamento dos épicos e os novos das coleções do Agente Prognóstico (disparo da análise e sinal da
 * proposta). Só cria índices. Idempotente; roda dentro do `dbConnect()` (não chama `dbConnect` de novo).
 */
export async function ensurePrognosticMonitorIndexes(): Promise<void> {
    const [{ PrognosticProposal, PrognosticRun }, { PrognosticMonitor }] = await Promise.all([import("@/lib/db/models/Prognostic"), import("@/lib/db/models/PrognosticMonitor")])
    await Promise.all([PrognosticMonitor.createIndexes(), PrognosticRun.createIndexes(), PrognosticProposal.createIndexes()])
}
