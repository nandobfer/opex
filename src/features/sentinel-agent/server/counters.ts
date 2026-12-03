import { AgenticWorkbench } from "@/lib/db/models/Agentic"

type Counter = "pendingDecisions" | "pendingDeviations"

/**
 * Grava os contadores do Sentinela no documento da mesa (`sentinel.pendingDecisions` / `pendingDeviations`), lidos
 * pela lista de "Trabalhos em andamento". O campo `sentinel` nasce `null` nas mesas, e um `$set` em `sentinel.x`
 * sobre `null` falha no Mongo: por isso o objeto inteiro é regravado. Nunca lança (é só o motivo da espera).
 */
export async function setSentinelCounters(workbenchId: string, values: Partial<Record<Counter, number>>, planVersion?: number): Promise<void> {
    if (!Object.keys(values).length) return
    try {
        const doc = await AgenticWorkbench.findById(workbenchId).select({ sentinel: 1, "plans.version": 1 }).lean()
        if (!doc) return
        const current = doc.sentinel ?? { nextScope: null, autoImplementNext: false, lastHeadSha: null }
        // `planVersion` (OPE-248, F18/F19): só grava se o ÚLTIMO plano gravado tem essa versão (o número, não a posição:
        // há mesas com versões repetidas, D11) e se nenhum plano entrou depois da leitura — os planos só crescem, então
        // a mesma quantidade garante o mesmo último plano. A contagem de uma triagem anterior nunca vale numa versão nova.
        let sameVersion = {}
        if (planVersion !== undefined) {
            const plans = doc.plans ?? []
            if (plans.at(-1)?.version !== planVersion) return
            sameVersion = { [`plans.${plans.length - 1}`]: { $exists: true }, [`plans.${plans.length}`]: { $exists: false } }
        }
        await AgenticWorkbench.updateOne({ _id: workbenchId, ...sameVersion }, { $set: { sentinel: { ...current, ...values } } })
    } catch {
        // O contador é só apresentação: a falha não interrompe a avaliação nem a resposta.
    }
}
