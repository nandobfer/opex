import { RoutineMural, RoutineMuralError, RoutineMuralSlot } from "@/lib/db/models/RoutineMural"
import { routineNameKey } from "@/features/routine-agents/slug"
import { MURAL_NAME_MAX } from "@/features/routine-agents/murals/limits"
import { loggerFor } from "@/lib/logger"

/**
 * Índices dos murais (OPE-255), idempotente em cada boot (chamada por `ensureRoutineAgentIndexes`).
 *
 * - O índice `{ agentIds, nameKey }` nasceu NÃO único na primeira versão (gravada numa prévia sobre o mesmo banco).
 *   Se ele existe sem `unique`, os nomes repetidos por agente são renomeados ("Nome (2)") e o índice antigo é
 *   descartado antes de criar o único — senão o `createIndexes` falharia pelo conflito de opções.
 * - As vagas (`routine_mural_slots`) são completadas a partir dos murais gravados (`$max`: nunca diminui um contador
 *   que já existe), para murais criados antes das vagas contarem no limite e as posições não se repetirem.
 */

const log = loggerFor({ module: "routine-agents" })
const NAME_INDEX = "agentIds_1_nameKey_1"

interface MuralRow {
    _id: unknown
    name: string
    nameKey: string
    agentIds: unknown[]
    order?: number
}

export interface MuralIndexDeps {
    murals: Pick<typeof RoutineMural, "find" | "updateOne" | "createIndexes"> & { collection: { indexes(): Promise<{ name?: string; unique?: boolean }[]>; dropIndex(name: string): Promise<unknown> } }
    slots: Pick<typeof RoutineMuralSlot, "updateOne" | "createIndexes">
    errors: Pick<typeof RoutineMuralError, "createIndexes">
}

const defaults = (): MuralIndexDeps => ({ murals: RoutineMural as unknown as MuralIndexDeps["murals"], slots: RoutineMuralSlot, errors: RoutineMuralError })

async function loadRows(deps: MuralIndexDeps): Promise<MuralRow[]> {
    return (await deps.murals.find({}).select({ name: 1, nameKey: 1, agentIds: 1, order: 1, createdAt: 1 }).sort({ createdAt: 1 }).lean()) as unknown as MuralRow[]
}

/** Renomeia os murais que repetem o nome de outro do mesmo agente (o mais antigo fica com o nome). */
export async function dedupeMuralNames(deps: MuralIndexDeps): Promise<number> {
    const used = new Map<string, Set<string>>()
    const taken = (agents: string[], key: string) => agents.some((agent) => used.get(agent)?.has(key))
    let renamed = 0
    for (const row of await loadRows(deps)) {
        const agents = (row.agentIds ?? []).map(String)
        let name = row.name
        let key = row.nameKey
        for (let n = 2; taken(agents, key); n++) {
            const suffix = ` (${n})`
            name = `${row.name.slice(0, MURAL_NAME_MAX - suffix.length).trimEnd()}${suffix}`
            key = routineNameKey(name)
        }
        if (key !== row.nameKey) {
            await deps.murals.updateOne({ _id: row._id }, { $set: { name, nameKey: key } })
            renamed++
        }
        for (const agent of agents) {
            if (!used.has(agent)) used.set(agent, new Set())
            used.get(agent)!.add(key)
        }
    }
    return renamed
}

/** Vagas a partir dos murais gravados, sem diminuir contadores existentes. */
export async function backfillMuralSlots(deps: MuralIndexDeps): Promise<void> {
    const byAgent = new Map<string, { count: number; seq: number }>()
    for (const row of await loadRows(deps)) {
        for (const agent of (row.agentIds ?? []).map(String)) {
            const current = byAgent.get(agent) ?? { count: 0, seq: 0 }
            byAgent.set(agent, { count: current.count + 1, seq: Math.max(current.seq, (row.order ?? 0) + 1) })
        }
    }
    for (const [agent, slot] of byAgent) await deps.slots.updateOne({ _id: agent }, { $max: { count: slot.count, seq: slot.seq } }, { upsert: true })
}

export async function ensureRoutineMuralIndexes(deps: MuralIndexDeps = defaults()): Promise<void> {
    const indexes = await deps.murals.collection.indexes().catch(() => [] as { name?: string; unique?: boolean }[])
    const legacy = indexes.find((index) => index.name === NAME_INDEX && !index.unique)
    if (legacy) {
        const renamed = await dedupeMuralNames(deps)
        await deps.murals.collection.dropIndex(NAME_INDEX)
        log.info({ renamed }, "[routine-agents] índice de nome dos murais migrado para único")
    }
    await Promise.all([deps.murals.createIndexes(), deps.slots.createIndexes(), deps.errors.createIndexes()])
    await backfillMuralSlots(deps)
}
