import { AgenticWorkbench } from "@/lib/db/models/Agentic"

type Counter = "pendingDecisions" | "pendingDeviations"

/**
 * Grava os contadores do Sentinela no documento da mesa (`sentinel.pendingDecisions` / `pendingDeviations`), lidos
 * pela lista de "Trabalhos em andamento". O campo `sentinel` nasce `null` nas mesas, e um `$set` em `sentinel.x`
 * sobre `null` falha no Mongo: por isso o objeto inteiro é regravado. Nunca lança (é só o motivo da espera).
 */
export async function setSentinelCounters(workbenchId: string, values: Partial<Record<Counter, number>>): Promise<void> {
    if (!Object.keys(values).length) return
    try {
        const doc = await AgenticWorkbench.findById(workbenchId).select({ sentinel: 1 }).lean()
        if (!doc) return
        const current = doc.sentinel ?? { nextScope: null, autoImplementNext: false, lastHeadSha: null }
        await AgenticWorkbench.updateOne({ _id: workbenchId }, { $set: { sentinel: { ...current, ...values } } })
    } catch {
        // O contador é só apresentação: a falha não interrompe a avaliação nem a resposta.
    }
}
