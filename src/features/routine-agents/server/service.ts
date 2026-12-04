import { DomainError } from "@/lib/api/route"
import { RoutineAgent, RoutineAgentSecret, RoutineRun, type IRoutineAgent, type IRoutineClonedFrom, type IRoutineImportedFrom, type IRoutineProvisioning } from "@/lib/db/models/RoutineAgent"
import { CLONE_NAME_PENDING_REASON, cloneTriggers, missingCloneSecrets, nextCloneName, type RoutineCloneInput } from "../clone"
import { buildTriggerStates, nextFireAt } from "../recurrence"
import { withRoutineEngineDefaults, type RoutineAgentInput, type RoutineListFilter } from "../schemas"
import { pendingRoutineNameKey, pendingRoutineSlug, routineNameKey, uniqueRoutineSlug } from "../slug"
import { identityNeeds } from "../identity-plan"
import type { RoutineAgentStatus } from "../status"
import type { RoutineAgentDto, RoutineClonePreviewDto } from "../types"
import { startProvisioning } from "./provisioning"
import { isProvisioningLive } from "./provisioning-registry"
import { AcaoAuditoria, auditAgent, loadAgentDoc, notFoundAgent, publishAgentUpdated, routineDb, toAgentDto, type RoutineAgentDoc } from "./shared"

/**
 * Cadastro dos agentes rotineiros (OPE-130). Não existe exclusão: **Pausar** (agendados não disparam,
 * webhook 409, execuções em andamento terminam) e **Arquivar** (pausa + sai da barra lateral e da lista
 * padrão). O Engramind fica intacto nos dois casos. Editar objetivo ou instruções **não** reprovisiona;
 * o slug nasce do nome e é fixo (renomear não troca os canais).
 *
 * Nome e objetivo são opcionais (D8): criado sem nome, o agente ganha slug e `nameKey` provisórios e o
 * passo `identity` do provisionamento gera o que falta (e fixa o slug). Na edição, esvaziar o nome ou o
 * objetivo gera de novo só o campo vazio (modo `identity`; o slug e os canais não mudam).
 */

const NAME_TAKEN = () => new DomainError(409, "Já existe um agente rotineiro com esse nome", "ROUTINE_AGENT_NAME_TAKEN")

async function assertNameFree(name: string, exceptId?: string): Promise<void> {
    const existing = await RoutineAgent.findOne({ nameKey: routineNameKey(name), ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).select({ _id: 1 }).lean()
    if (existing) throw NAME_TAKEN()
}

const isDuplicateKey = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: number }).code === 11000

/** Snapshot de auditoria (sem token nem segredo). */
const auditView = (doc: Pick<IRoutineAgent, "name" | "objective" | "engine" | "opex" | "opencode" | "confirmIrreversible" | "limits" | "status"> & { triggers: { trigger: unknown }[] }) => ({
    nome: doc.name,
    objetivo: doc.objective,
    motor: doc.engine,
    modelo: doc.engine === "opex" ? `${doc.opex.provider ?? ""}/${doc.opex.model}` : doc.opencode.model,
    confirmacao: doc.confirmIrreversible,
    skills: { opex: doc.opex?.enabledSkills ?? [], opencode: doc.opencode?.enabledSkills ?? [] },
    limites: doc.limits,
    gatilhos: doc.triggers.map((state) => state.trigger),
    status: doc.status,
})

async function runSummaries(ids: string[]): Promise<Map<string, { lastRun: RoutineAgentDto["lastRun"]; activeRuns: number }>> {
    const result = new Map<string, { lastRun: RoutineAgentDto["lastRun"]; activeRuns: number }>()
    if (!ids.length) return result
    const { Types } = await import("mongoose")
    const objectIds = ids.map((id) => new Types.ObjectId(id))
    const [last, active] = await Promise.all([
        RoutineRun.aggregate<{ _id: unknown; id: unknown; status: string; at: Date }>([
            { $match: { agentId: { $in: objectIds } } },
            { $sort: { createdAt: -1 } },
            { $group: { _id: "$agentId", id: { $first: "$_id" }, status: { $first: "$status" }, at: { $first: "$createdAt" } } },
        ]),
        RoutineRun.aggregate<{ _id: unknown; count: number }>([{ $match: { agentId: { $in: objectIds }, status: { $in: ["queued", "running", "waiting", "hibernating", "awaiting_confirmation"] } } }, { $group: { _id: "$agentId", count: { $sum: 1 } } }]),
    ])
    for (const id of ids) result.set(id, { lastRun: null, activeRuns: 0 })
    for (const row of last) result.get(String(row._id))!.lastRun = { id: String(row.id), status: row.status as never, at: new Date(row.at).toISOString() }
    for (const row of active) result.get(String(row._id))!.activeRuns = row.count
    return result
}

/** Nomes dos segredos esperados: os do original (clone, OPE-252) ou os listados no arquivo (importado, OPE-257). */
export const expectedSecretsOf = (doc: Pick<RoutineAgentDoc, "clonedFrom" | "importedFrom">): string[] => [...(doc.clonedFrom?.secretNames ?? []), ...(doc.importedFrom?.secretNames ?? [])]

/** Segredos que faltam nos clones e importados: uma consulta de NOMES por lote, só para esses agentes. */
async function missingSecretsOf(docs: RoutineAgentDoc[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>()
    const clones = docs.filter((doc) => expectedSecretsOf(doc).length > 0)
    if (!clones.length) return result
    const rows = await RoutineAgentSecret.find({ agentId: { $in: clones.map((doc) => doc._id) } })
        .select({ agentId: 1, name: 1 })
        .lean<{ agentId: unknown; name: string }[]>()
    for (const doc of clones) {
        const current = rows.filter((row) => String(row.agentId) === String(doc._id)).map((row) => row.name)
        result.set(String(doc._id), missingCloneSecrets([...new Set(expectedSecretsOf(doc))], current))
    }
    return result
}

export async function listRoutineAgents(filter: RoutineListFilter = "current"): Promise<RoutineAgentDto[]> {
    await routineDb()
    const query = filter === "archived" ? RoutineAgent.find({ status: "archived" }) : RoutineAgent.find({ status: { $ne: "archived" } })
    const docs = await query.sort({ name: 1 }).lean<RoutineAgentDoc[]>()
    const [summaries, missing] = await Promise.all([runSummaries(docs.map((doc) => String(doc._id))), missingSecretsOf(docs)])
    const ns = await channelNs()
    return docs.map((doc) => toAgentDto(doc, ns, { ...summaries.get(String(doc._id)), missingSecrets: missing.get(String(doc._id)) }))
}

/** Espaço de nomes dos canais da instância (OPE-206), sem lançar com o Engramind fora do ar. */
export async function channelNs() {
    const { channelNamespaceOrLegacy } = await import("@/features/engramind/server/instance")
    return channelNamespaceOrLegacy()
}

export async function getRoutineAgent(id: string): Promise<RoutineAgentDto> {
    const doc = await loadAgentDoc(id)
    const [summaries, missing] = await Promise.all([runSummaries([id]), missingSecretsOf([doc])])
    return toAgentDto(doc, await channelNs(), { ...summaries.get(id), missingSecrets: missing.get(id) })
}

/**
 * Skills do Agente Opex recém-adicionadas à seleção precisam existir (as que já estavam salvas podem ter
 * sido removidas — saem sozinhas pelo D6). As do host não são conferidas: podem sumir fora do Opex.
 */
async function assertOpexSkillsExist(next: readonly string[], previous: readonly string[]): Promise<void> {
    const had = new Set(previous)
    const added = next.filter((name) => !had.has(name))
    if (!added.length) return
    const { existingSkillNames } = await import("@/features/opex-agent/server/skills/service")
    const found = await existingSkillNames(added)
    const missing = added.filter((name) => !found.has(name))
    if (missing.length) throw new DomainError(400, `Skill não encontrada no Agente Opex: ${missing.join(", ")}. Confira em Integrações › IA › Agente Opex › Skills.`, "ROUTINE_SKILL_NOT_FOUND")
}

const emptyProvisioning = (seed: Pick<IRoutineProvisioning, "extras" | "blocked"> = { extras: [], blocked: [] }): IRoutineProvisioning => ({
    status: "pending",
    error: null,
    at: null,
    steps: { identity: false, agent: false, token: false, channels: false, extras: false, workdir: false },
    channels: [],
    extras: seed.extras,
    blocked: seed.blocked ?? [],
    warnings: [],
})

/**
 * Único caminho de criação (criar e clonar, OPE-252): unicidade do nome e slug, gravação, auditoria `CRIAR`,
 * tempo real e o provisionamento em segundo plano (modo `create`).
 */
export async function insertRoutineAgent(
    input: RoutineAgentInput,
    actorId: string,
    options: { status?: RoutineAgentStatus; provisioning?: IRoutineProvisioning; clonedFrom?: IRoutineClonedFrom; importedFrom?: IRoutineImportedFrom; audit?: Record<string, unknown> } = {},
): Promise<RoutineAgentDoc> {
    const { Types } = await import("mongoose")
    const _id = new Types.ObjectId()
    const named = Boolean(input.name)
    if (named) await assertNameFree(input.name)
    const taken = new Set((await RoutineAgent.find({}).select({ slug: 1 }).lean()).map((doc) => doc.slug))
    const slug = named ? uniqueRoutineSlug(input.name, taken) : pendingRoutineSlug(String(_id))
    const now = new Date()
    let doc: RoutineAgentDoc
    try {
        const created = await RoutineAgent.create({
            _id,
            name: input.name,
            nameKey: named ? routineNameKey(input.name) : pendingRoutineNameKey(String(_id)),
            slug,
            objective: input.objective,
            generated: { name: false, objective: false },
            instructions: input.instructions,
            engine: input.engine,
            opex: input.opex,
            opencode: input.opencode,
            confirmIrreversible: input.confirmIrreversible,
            limits: input.limits,
            triggers: buildTriggerStates(input.triggers, [], now),
            status: options.status ?? "active",
            provisioning: options.provisioning ?? emptyProvisioning(),
            engramindToken: null,
            workdir: null,
            ...(options.clonedFrom ? { clonedFrom: options.clonedFrom } : {}),
            ...(options.importedFrom ? { importedFrom: options.importedFrom } : {}),
        })
        doc = created.toObject() as RoutineAgentDoc
    } catch (error) {
        if (isDuplicateKey(error)) throw NAME_TAKEN()
        throw error
    }
    const id = String(doc._id)
    await auditAgent(actorId, id, AcaoAuditoria.CRIAR, { depois: { ...auditView(doc), slug, ...options.audit } })
    await publishAgentUpdated(id)
    void startProvisioning(id, "create", actorId)
    return doc
}

export async function createRoutineAgent(input: RoutineAgentInput, actorId: string): Promise<RoutineAgentDto> {
    await routineDb()
    await assertOpexSkillsExist(input.opex.enabledSkills, [])
    const doc = await insertRoutineAgent(input, actorId)
    return toAgentDto(doc, await channelNs())
}

/** Nomes dos segredos do agente (nunca o valor: a projeção só traz `name`). */
export async function secretNamesOf(agentId: RoutineAgentDoc["_id"]): Promise<string[]> {
    const rows = await RoutineAgentSecret.find({ agentId }).select({ name: 1 }).sort({ name: 1 }).lean<{ name: string }[]>()
    return rows.map((row) => row.name)
}

/** D4 (OPE-252): sem nome (gerando, D8), a origem não pode ser clonada — vale na prévia e na criação. */
function assertCloneSourceNamed(source: RoutineAgentDoc): void {
    if (!source.name?.trim()) throw new DomainError(409, `${CLONE_NAME_PENDING_REASON} para cloná-lo`, "ROUTINE_AGENT_NAME_PENDING")
}

/** Prévia do diálogo "Clonar" (OPE-252): nome sugerido, chaves de nome já usadas (inclusive arquivados) e os segredos do original. */
export async function getRoutineClonePreview(sourceId: string): Promise<RoutineClonePreviewDto> {
    const source = await loadAgentDoc(sourceId)
    assertCloneSourceNamed(source)
    const takenNameKeys = (await RoutineAgent.find({}).select({ nameKey: 1 }).lean<{ nameKey: string }[]>()).map((doc) => doc.nameKey)
    return { suggestedName: nextCloneName(source.name, new Set(takenNameKeys)), takenNameKeys, secretNames: await secretNamesOf(source._id) }
}

/**
 * Clonar (OPE-252): agente NOVO com a mesma configuração do original e o nome informado. Nasce pausado, com
 * os gatilhos agendados desligados (D1); leva os extras e os bloqueados do original para o provisionamento
 * (D2, sem o subagente) e os NOMES dos segredos para o aviso de pendentes. Nada é gravado no original; as
 * skills são copiadas como estão (D5) e execuções, entradas, memórias, token e valores de segredo não vêm.
 */
export async function cloneRoutineAgent(sourceId: string, input: RoutineCloneInput, actorId: string): Promise<RoutineAgentDto> {
    const raw = await loadAgentDoc(sourceId)
    assertCloneSourceNamed(raw)
    const source = withRoutineEngineDefaults(raw)
    const secretNames = await secretNamesOf(raw._id)
    const config: RoutineAgentInput = {
        name: input.name,
        objective: source.objective ?? "",
        instructions: source.instructions ?? "",
        engine: source.engine,
        opex: structuredClone(source.opex),
        opencode: structuredClone(source.opencode),
        confirmIrreversible: source.confirmIrreversible !== false,
        limits: structuredClone(source.limits),
        triggers: cloneTriggers((source.triggers ?? []).map((state) => state.trigger), { disableScheduled: true }),
    }
    const provisioning = emptyProvisioning({
        extras: (source.provisioning?.extras ?? []).map((item) => ({ channel: item.channel, name: item.name, reason: item.reason, created: false })),
        blocked: (source.provisioning?.blocked ?? []).map((item) => ({ channel: item.channel, name: item.name, at: item.at })),
    })
    const doc = await insertRoutineAgent(config, actorId, {
        status: "paused",
        provisioning,
        clonedFrom: { agentId: raw._id, name: raw.name ?? "", secretNames, at: new Date(), manualWhilePaused: true },
        audit: { evento: "clonar", origem: { id: String(raw._id), nome: raw.name ?? "" }, segredosPendentes: secretNames },
    })
    return toAgentDto(doc, await channelNs(), { missingSecrets: secretNames })
}

export async function updateRoutineAgent(id: string, input: RoutineAgentInput, actorId: string): Promise<RoutineAgentDto> {
    const before = await loadAgentDoc(id)
    if (input.name && input.name !== before.name) await assertNameFree(input.name, id)
    await assertOpexSkillsExist(input.opex.enabledSkills, before.opex?.enabledSkills ?? [])
    const triggers = buildTriggerStates(input.triggers, before.triggers ?? [], new Date())
    const generated = before.generated ?? { name: false, objective: false }
    const next = {
        name: input.name,
        nameKey: input.name ? routineNameKey(input.name) : pendingRoutineNameKey(id),
        objective: input.objective,
        // O selo "Gerado" some quando o dono edita (ou esvazia) o campo.
        generated: { name: generated.name && input.name === before.name, objective: generated.objective && input.objective === before.objective },
        instructions: input.instructions,
        engine: input.engine,
        opex: input.opex,
        opencode: input.opencode,
        confirmIrreversible: input.confirmIrreversible,
        limits: input.limits,
        triggers,
    }
    try {
        await RoutineAgent.updateOne({ _id: id }, { $set: next })
    } catch (error) {
        if (isDuplicateKey(error)) throw NAME_TAKEN()
        throw error
    }
    const after = await loadAgentDoc(id)
    await auditAgent(actorId, id, AcaoAuditoria.ATUALIZAR, { antes: auditView(before), depois: auditView(after) })
    const needs = identityNeeds(after)
    // Campo esvaziado: o subagente gera de novo só ele (o provisionamento em andamento já trata o vazio).
    if ((needs.name || needs.objective) && !isProvisioningLive(after)) {
        const mode = after.provisioning?.status === "ok" ? "identity" : "retry"
        await RoutineAgent.updateOne({ _id: id }, { $set: { "provisioning.status": "running", "provisioning.error": null, "provisioning.at": new Date() } })
        void startProvisioning(id, mode, actorId)
    }
    await publishAgentUpdated(id)
    return getRoutineAgent(id)
}

const STATUS_EVENTS: Record<"pause" | "resume" | "archive" | "unarchive", { from: RoutineAgentStatus[]; to: RoutineAgentStatus; evento: string }> = {
    pause: { from: ["active"], to: "paused", evento: "pausar" },
    resume: { from: ["paused"], to: "active", evento: "retomar" },
    archive: { from: ["active", "paused"], to: "archived", evento: "arquivar" },
    unarchive: { from: ["archived"], to: "paused", evento: "desarquivar" },
}

/**
 * Pausar/Retomar/Arquivar/Desarquivar. Desarquivar volta **pausado** (o dono retoma de propósito).
 * Ao retomar, os agendados recalculam a partir de agora: o que venceu na pausa é descartado.
 */
export async function setRoutineAgentStatus(id: string, action: keyof typeof STATUS_EVENTS, actorId: string): Promise<RoutineAgentDto> {
    const before = await loadAgentDoc(id)
    const rule = STATUS_EVENTS[action]
    if (before.status === rule.to) return getRoutineAgent(id)
    if (!rule.from.includes(before.status)) throw new DomainError(409, `Não é possível ${rule.evento} um agente ${before.status === "archived" ? "arquivado" : before.status === "paused" ? "pausado" : "ativo"}`, "ROUTINE_AGENT_INVALID_STATUS")
    const set: Record<string, unknown> = { status: rule.to }
    // OPE-252: a primeira mudança de status feita pelo dono encerra o disparo manual do clone pausado.
    if (before.clonedFrom?.manualWhilePaused) set["clonedFrom.manualWhilePaused"] = false
    // OPE-257: o mesmo vale para o agente importado em JSON.
    if (before.importedFrom?.manualWhilePaused) set["importedFrom.manualWhilePaused"] = false
    if (rule.to === "active") {
        const now = new Date()
        // O agendado único que venceu na pausa já foi descartado pelo tick (`nextAt` nulo); os recorrentes recomeçam de agora.
        set.triggers = (before.triggers ?? []).map((state) => (state.trigger.kind === "once" ? state : { ...state, nextAt: nextFireAt(state.trigger, now, null) }))
    }
    const updated = await RoutineAgent.findOneAndUpdate({ _id: id, status: before.status }, { $set: set }, { new: true }).lean()
    if (!updated) throw notFoundAgent()
    await auditAgent(actorId, id, AcaoAuditoria.ATUALIZAR, { antes: { status: before.status }, depois: { status: rule.to, evento: rule.evento } })
    await publishAgentUpdated(id)
    return getRoutineAgent(id)
}

/** "Reprovisionar" (reavalia os extras, só acrescenta) e "Tentar de novo" (retoma o que faltou). */
export async function reprovisionRoutineAgent(id: string, mode: "reprovision" | "retry", actorId: string): Promise<RoutineAgentDto> {
    const doc = await loadAgentDoc(id)
    // "running" sem provisionamento vivo (neste processo ou com batimento de outra instância) é obsoleto: a nova tentativa segue.
    if (doc.provisioning?.status === "running" && isProvisioningLive(doc)) throw new DomainError(409, "O provisionamento deste agente já está em andamento", "ROUTINE_AGENT_PROVISIONING")
    await RoutineAgent.updateOne({ _id: id }, { $set: { "provisioning.status": "running", "provisioning.error": null, "provisioning.at": new Date() } })
    await publishAgentUpdated(id)
    void startProvisioning(id, mode, actorId)
    return getRoutineAgent(id)
}
