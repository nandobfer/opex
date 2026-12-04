import { RoutineMural, RoutineMuralError, RoutineMuralSlot, type MuralAuthor } from "@/lib/db/models/RoutineMural"
import { routineNameKey } from "@/features/routine-agents/slug"
import { MURAL_AUDIT_ENTITY, MURAL_NAME_MAX, ROUTINE_MURAL_UPDATED_EVENT } from "@/features/routine-agents/murals/limits"
import { loggerFor } from "@/lib/logger"

/**
 * Índices dos murais (OPE-255), idempotente em cada boot (chamada por `ensureRoutineAgentIndexes`).
 *
 * - Nome único por agente: o índice único (`mural_name_unique`, chave `{ nameKey, agentIds }`) tem nome e chave
 *   próprios, então criá-lo nunca conflita com o índice `agentIds_1_nameKey_1` da primeira versão (não único), e a
 *   migração **nunca remove índice**: dois processos que migram ao mesmo tempo não desfazem o trabalho um do outro. Antes
 *   de criá-lo, os nomes repetidos por agente são renomeados ("Nome (2)", o mais antigo fica com o nome). A renomeação é
 *   uma alteração de metadados como as outras: compare-and-set na revisão (se outro processo já renomeou, este não
 *   repete), `lastChange` com o autor "Opex (nome repetido ajustado)", auditoria resumida e o evento
 *   `routine-mural-updated` `meta`. A auditoria e o evento ficam pendentes no próprio mural (`pendingRename`, gravado na
 *   mesma atualização do nome) e são entregues fora do boot por `deliverPendingRenames`, agendado em todo boot —
 *   inclusive quando a criação do índice falha —, então uma migração interrompida não perde o registro.
 * - As vagas (`routine_mural_slots`) são completadas a partir dos murais gravados (`$max`: nunca diminui um contador
 *   que já existe), para murais criados antes das vagas contarem no limite e as posições não se repetirem.
 */

const log = loggerFor({ module: "routine-agents" })
const NAME_UNIQUE = "mural_name_unique"
const RENAME_AUTHOR: MuralAuthor = { kind: "system", reason: "nome repetido ajustado" }

interface MuralRow {
    _id: unknown
    name: string
    nameKey: string
    agentIds: unknown[]
    order?: number
    revision?: number
}

/** Renomeação gravada (para a auditoria e o evento, fora do boot). */
export interface MuralRename {
    id: string
    from: string
    to: string
    revision: number
}

export interface MuralIndexDeps {
    murals: Pick<typeof RoutineMural, "find" | "updateOne" | "createIndexes"> & { collection: { indexes(): Promise<{ name?: string; unique?: boolean }[]> } }
    slots: Pick<typeof RoutineMuralSlot, "updateOne" | "createIndexes">
    errors: Pick<typeof RoutineMuralError, "createIndexes">
    /** Auditoria e evento de UMA renomeação (lança se a auditoria falhar: a pendência fica para a próxima vez). */
    deliver: (rename: MuralRename) => Promise<void>
    /** Agenda a entrega das pendências fora do boot (padrão: `setTimeout`, sem esperar). */
    schedule: (task: () => Promise<void>) => void
}

async function deliverRename(rename: MuralRename): Promise<void> {
    const [{ recordAudit, AcaoAuditoria }, { publishAppEvent }] = await Promise.all([import("@/lib/db"), import("@/lib/pusher/channels")])
    await recordAudit({ userId: "local", entidade: MURAL_AUDIT_ENTITY, entidadeId: rename.id, acao: AcaoAuditoria.ATUALIZAR, antes: { nome: rename.from }, depois: { nome: rename.to, revisao: rename.revision, ator: "opex:migracao", motivo: "nome repetido no mesmo agente" } })
    await publishAppEvent(ROUTINE_MURAL_UPDATED_EVENT, { id: rename.id, revision: rename.revision, part: "meta" }).catch(() => undefined)
}

const defaults = (): MuralIndexDeps => ({
    murals: RoutineMural as unknown as MuralIndexDeps["murals"],
    slots: RoutineMuralSlot,
    errors: RoutineMuralError,
    deliver: deliverRename,
    // Fora do boot: a auditoria e o Pusher passam pelo banco, que só termina de conectar depois das migrações.
    schedule: (task) => void setTimeout(() => void task().catch(() => undefined), 0),
})

/** Uma entrega reservada por outro processo há mais que isso é considerada abandonada e pode ser retomada. */
const CLAIM_STALE_MS = 5 * 60_000

/**
 * Entrega a auditoria e o evento das renomeações pendentes (gravadas junto do nome). Cada uma é reservada por
 * compare-and-set (`claimedAt`) para dois processos não entregarem a mesma; entregue, a pendência é apagada; se a
 * entrega falhar, a reserva é liberada e a pendência fica para o próximo boot.
 */
export async function deliverPendingRenames(deps: MuralIndexDeps, now = () => new Date()): Promise<number> {
    const rows = (await deps.murals.find({ pendingRename: { $ne: null } }).select({ pendingRename: 1 }).lean()) as unknown as { _id: unknown; pendingRename?: { from: string; to: string; revision: number } | null }[]
    let delivered = 0
    for (const row of rows) {
        const pending = row.pendingRename
        if (!pending) continue
        const at = now()
        const claim = (await deps.murals.updateOne(
            { _id: row._id, "pendingRename.revision": pending.revision, $or: [{ "pendingRename.claimedAt": null }, { "pendingRename.claimedAt": { $lt: new Date(at.getTime() - CLAIM_STALE_MS) } }] },
            { $set: { "pendingRename.claimedAt": at } },
        )) as { modifiedCount?: number }
        if (!claim.modifiedCount) continue
        try {
            await deps.deliver({ id: String(row._id), from: pending.from, to: pending.to, revision: pending.revision })
            await deps.murals.updateOne({ _id: row._id, "pendingRename.revision": pending.revision }, { $unset: { pendingRename: 1 } })
            delivered++
        } catch (error) {
            await deps.murals.updateOne({ _id: row._id, "pendingRename.revision": pending.revision }, { $set: { "pendingRename.claimedAt": null } })
            log.warn({ err: error instanceof Error ? error.message : String(error), muralId: String(row._id) }, "[routine-agents] auditoria da renomeação do mural pendente; nova tentativa no próximo boot")
        }
    }
    return delivered
}

async function loadRows(deps: MuralIndexDeps): Promise<MuralRow[]> {
    return (await deps.murals.find({}).select({ name: 1, nameKey: 1, agentIds: 1, order: 1, revision: 1, createdAt: 1 }).sort({ createdAt: 1, _id: 1 }).lean()) as unknown as MuralRow[]
}

/** Renomeia os murais que repetem o nome de outro do mesmo agente (o mais antigo fica com o nome). */
export async function dedupeMuralNames(deps: MuralIndexDeps): Promise<MuralRename[]> {
    const used = new Map<string, Set<string>>()
    const taken = (agents: string[], key: string) => agents.some((agent) => used.get(agent)?.has(key))
    const renames: MuralRename[] = []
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
            const revision = (row.revision ?? 1) + 1
            // O nome, a revisão, o autor e a pendência da auditoria/evento vão na MESMA atualização: se a migração parar
            // depois daqui, a entrega é retomada a partir do banco.
            const result = (await deps.murals.updateOne(
                { _id: row._id, revision: row.revision ?? 1, nameKey: row.nameKey },
                {
                    $set: { name, nameKey: key, lastChange: { part: "meta", by: RENAME_AUTHOR, at: new Date() }, pendingRename: { from: row.name, to: name, revision, claimedAt: null } },
                    $inc: { revision: 1 },
                },
            )) as { modifiedCount?: number }
            // Outro processo já renomeou (ou o mural mudou): não repete a renomeação.
            if (result.modifiedCount) renames.push({ id: String(row._id), from: row.name, to: name, revision })
        }
        for (const agent of agents) {
            if (!used.has(agent)) used.set(agent, new Set())
            used.get(agent)!.add(key)
        }
    }
    return renames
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

const isDuplicateKey = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: number }).code === 11000

export async function ensureRoutineMuralIndexes(deps: MuralIndexDeps = defaults()): Promise<void> {
    try {
        const indexes = await deps.murals.collection.indexes().catch(() => [] as { name?: string; unique?: boolean }[])
        const hasUnique = indexes.some((index) => index.name === NAME_UNIQUE)
        let renamed = 0
        // Sem o índice único ainda: tira os nomes repetidos antes de criá-lo. Se um nome repetido entrar entre a limpeza
        // e a criação (outra instância antiga), a criação falha com 11000 e a limpeza roda de novo.
        for (let attempt = 0; ; attempt++) {
            if (!hasUnique) renamed += (await dedupeMuralNames(deps)).length
            try {
                await Promise.all([deps.murals.createIndexes(), deps.slots.createIndexes(), deps.errors.createIndexes()])
                break
            } catch (error) {
                if (!isDuplicateKey(error) || attempt >= 2) throw error
            }
        }
        if (renamed) log.info({ renamed }, "[routine-agents] nomes repetidos de murais ajustados para o índice único")
        await backfillMuralSlots(deps)
    } finally {
        // Sempre, inclusive quando a criação do índice falha: entrega as renomeações pendentes (desta vez ou de um boot
        // anterior que parou no meio), fora do boot.
        deps.schedule(async () => {
            await deliverPendingRenames(deps)
        })
    }
}
