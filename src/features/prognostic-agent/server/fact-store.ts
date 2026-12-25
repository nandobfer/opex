import { PrognosticEvidence, type IPrognosticEvidence } from "@/lib/db/models/Prognostic"
import { MAX_FACTS } from "../constants"
import type { FactDraft, FactDto } from "../types"

/**
 * Fatos de uma análise no banco. O MCP temporário atende em outra requisição: a numeração sai do banco, e a corrida entre duas
 * leituras é resolvida pelos índices únicos.
 */

const ATTEMPTS = 6

function toFact({ _id, runId: _runId, seq, collectedAt, ...draft }: IPrognosticEvidence & { __v?: number }): FactDto {
    const { __v: _version, ...fields } = draft
    return { ...fields, id: `F${seq}`, collectedAt: new Date(collectedAt).toISOString() }
}

export async function listFacts(runId: string): Promise<FactDto[]> {
    return (await PrognosticEvidence.find({ runId }).sort({ seq: 1 }).lean<IPrognosticEvidence[]>()).map(toFact)
}

const isDuplicate = (error: unknown) => (error as { code?: number } | null)?.code === 11000

/** Grava só as medições ainda não conhecidas e devolve todas as pedidas, com id. `omitted` = passaram do limite da análise. */
export async function addFacts(runId: string, drafts: readonly FactDraft[], now = new Date()): Promise<{ facts: FactDto[]; omitted: number }> {
    const wanted = [...new Map(drafts.map((draft) => [draft.key, draft])).values()]
    if (wanted.length === 0) return { facts: [], omitted: 0 }
    const keys = wanted.map(({ key }) => key)
    for (let attempt = 1; ; attempt++) {
        const [known, last] = await Promise.all([
            PrognosticEvidence.find({ runId, key: { $in: keys } }).select({ key: 1 }).lean<{ key: string }[]>(),
            PrognosticEvidence.findOne({ runId }).sort({ seq: -1 }).select({ seq: 1 }).lean<{ seq: number } | null>(),
        ])
        const existing = new Set(known.map(({ key }) => key))
        const next = last?.seq ?? 0
        const missing = wanted.filter(({ key }) => !existing.has(key)).slice(0, Math.max(0, MAX_FACTS - next))
        try {
            if (missing.length > 0) await PrognosticEvidence.insertMany(missing.map((draft, index) => ({ ...draft, runId, seq: next + index + 1, collectedAt: now })))
        } catch (error) {
            if (!isDuplicate(error) || attempt >= ATTEMPTS) throw error
            continue
        }
        const facts = (await PrognosticEvidence.find({ runId, key: { $in: keys } }).sort({ seq: 1 }).lean<IPrognosticEvidence[]>()).map(toFact)
        return { facts, omitted: wanted.length - facts.length }
    }
}
