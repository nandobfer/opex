/**
 * OPE-272: índices dos épicos, das dependências e da sincronização de vínculos com o GitHub (inclusive os únicos que
 * impedem vínculo duplicado). Só cria índices: não converte nem altera nenhuma tarefa. Idempotente; roda dentro do
 * `dbConnect()` (não chama `dbConnect` de novo, para não travar o registro).
 */
export async function ensureEpicIndexes(): Promise<void> {
    const { Epic, EpicOperation, TaskDelivery, TaskDependency, TaskRelationSync } = await import("@/lib/db/models/Epic")
    await Promise.all([Epic.createIndexes(), TaskDependency.createIndexes(), TaskDelivery.createIndexes(), TaskRelationSync.createIndexes(), EpicOperation.createIndexes()])
}
