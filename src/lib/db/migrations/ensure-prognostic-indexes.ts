/**
 * OPE-277: índices do Agente Prognóstico, inclusive o que impede duas análises ativas no mesmo épico. Só cria índices.
 * Idempotente; roda dentro do `dbConnect()` (não chama `dbConnect` de novo, para não travar o registro).
 */
export async function ensurePrognosticIndexes(): Promise<void> {
    const { PrognosticEvidence, PrognosticHealth, PrognosticProposal, PrognosticRun } = await import("@/lib/db/models/Prognostic")
    await Promise.all([PrognosticRun.createIndexes(), PrognosticEvidence.createIndexes(), PrognosticHealth.createIndexes(), PrognosticProposal.createIndexes()])
}
