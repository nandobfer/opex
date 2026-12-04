import { createHash } from "node:crypto"
import { Script } from "node:vm"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { publishAppEvent } from "@/lib/pusher/channels"
import { RoutineAgent } from "@/lib/db/models/RoutineAgent"
import {
    RoutineMural,
    RoutineMuralError,
    RoutineMuralLayoutRevision,
    RoutineMuralSlot,
    type IRoutineMural,
    type IRoutineMuralError,
    type IRoutineMuralLayoutRevision,
    type MuralAuthor,
    type MuralOwnerVia,
} from "@/lib/db/models/RoutineMural"
import { routineAgentTitle } from "../../identity-plan"
import { routineNameKey } from "../../slug"
import {
    MURAL_AUDIT_ENTITY,
    MURAL_CAS_ATTEMPTS,
    MURAL_DATA_MAX_BYTES,
    MURAL_LAYOUT_HISTORY,
    MURAL_MAX_ERRORS,
    MURAL_MAX_PER_AGENT,
    ROUTINE_MURAL_DELETED_EVENT,
    ROUTINE_MURAL_UPDATED_EVENT,
    ROUTINE_MURALS_REORDERED_EVENT,
    formatKb,
    type MuralLayoutPart,
    type MuralPart,
} from "../../murals/limits"
import { MuralAccessError, diffAccess, reorderPositions, sortByTabOrder, tabOrderOf } from "../../murals/access"
import { MuralPatchError, applyMuralPatch, jsonBytes, type MuralJson, type MuralPatchOp } from "../../murals/patch"
import { layoutPartTooLarge, type MuralErrorReport, type MuralLayout, type MuralLayoutInput } from "../../murals/schemas"
import type { MuralAccessDto, MuralAuthorDto, MuralDataDto, MuralDetailDto, MuralRevisionDto, MuralSummaryDto } from "../../murals/types"
import { muralUtilitiesCss } from "./css"
import { routineDb, routineLog } from "../shared"

/**
 * Murais dos agentes rotineiros (OPE-255/256). Toda gravação é compare-and-set pela `revision` no banco (a prévia usa o
 * mesmo banco, então nada de trava em memória): nos dados, um conflito reaplica as operações sobre o estado novo
 * (até `MURAL_CAS_ATTEMPTS` vezes), para dois autores que acrescentam itens não se sobrescreverem; com
 * `revisaoEsperada`, o conflito volta 409. Cada gravação registra o autor (`lastChange`), a auditoria (sem o conteúdo)
 * e publica `routine-mural-updated` `{ id, revision, part }`.
 *
 * OPE-256: o mural é compartilhado por vários agentes (`agentIds`, todos escrevem), com a posição da aba por agente
 * (`tabOrder`) e uma vaga por agente (`routine_mural_slots`). Só o dono (tela, Agente Opex, Maddox ou token) cria para
 * outros agentes, muda o acesso, reordena, exclui e volta o layout a uma revisão (`routine_mural_layout_revisions`).
 */

export type MuralActor =
    | { kind: "agent"; agentId: string; slug: string; runId: string | null; sessionId: string | null }
    | {
          kind: "owner"
          userId: string
          /** Escopo da tela (`/agentes-rotineiros/[id]`): só os murais deste agente. Ausente = qualquer mural (Agente Opex, Maddox). */
          agentId?: string | null
          via?: MuralOwnerVia | null
          tokenName?: string | null
          sessionId?: string | null
      }

type MuralDoc = IRoutineMural & { _id: Types.ObjectId | string }
type AgentInfo = { name: string; archived: boolean }

const notFound = () => new DomainError(404, "Mural não encontrado (ou este agente não tem acesso a ele). Use list_murals para ver os murais disponíveis.", "MURAL_NOT_FOUND")
const iso = (value: Date | string) => new Date(value).toISOString()
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const emptyLayout = (): MuralLayout => ({ html: "", css: "", js: "" })
const sizesOf = (layout: MuralLayout) => ({ html: layout.html.length, css: layout.css.length, js: layout.js.length })

/** Agente que limita o alcance da chamada: o rotineiro sempre; o dono só na tela de um agente. */
const scopeOf = (actor: MuralActor): string | null => (actor.kind === "agent" ? actor.agentId : (actor.agentId ?? null))

function authorOf(actor: MuralActor): MuralAuthor {
    if (actor.kind === "agent") return { kind: "agent", agentId: actor.agentId as unknown as Types.ObjectId, runId: actor.runId, sessionId: actor.sessionId }
    return { kind: "owner", ...(actor.via ? { via: actor.via } : {}), ...(actor.tokenName ? { tokenName: actor.tokenName } : {}) }
}

function authorDto(author: MuralAuthor | null | undefined, names: Map<string, AgentInfo>): MuralAuthorDto {
    if (!author || author.kind === "owner") return { kind: "owner", ...(author?.via ? { via: author.via } : {}), ...(author?.tokenName ? { tokenName: author.tokenName } : {}) }
    if (author.kind === "system") return { kind: "system", reason: author.reason }
    const agentId = String(author.agentId)
    return { kind: "agent", agentId, agentName: names.get(agentId)?.name ?? null, runId: author.runId ?? null, sessionId: author.sessionId ?? null }
}

async function agentInfo(ids: Iterable<string>): Promise<Map<string, AgentInfo>> {
    const unique = [...new Set(ids)].filter((id) => Types.ObjectId.isValid(id))
    if (!unique.length) return new Map()
    const rows = await RoutineAgent.find({ _id: { $in: unique } })
        .select({ name: 1, status: 1 })
        .lean<{ _id: Types.ObjectId; name: string; status?: string }[]>()
    return new Map(rows.map((row) => [String(row._id), { name: routineAgentTitle(row.name), archived: row.status === "archived" }]))
}

function authorAgentIds(authors: (MuralAuthor | null | undefined)[]): string[] {
    return authors.flatMap((author) => (author?.kind === "agent" ? [String(author.agentId)] : []))
}

async function agentNames(docs: MuralDoc[]): Promise<Map<string, AgentInfo>> {
    return agentInfo(docs.flatMap((doc) => [...authorAgentIds([doc.createdBy, doc.lastChange?.by]), ...(doc.agentIds ?? []).map(String)]))
}

function accessOf(doc: MuralDoc, names: Map<string, AgentInfo>): MuralAccessDto[] {
    return (doc.agentIds ?? []).map((id) => {
        const info = names.get(String(id))
        return { agentId: String(id), name: info?.name ?? "Agente removido", archived: info?.archived ?? false }
    })
}

function toSummary(doc: MuralDoc, names: Map<string, AgentInfo>, agentId: string | null = null): MuralSummaryDto {
    const layout = doc.layout ?? emptyLayout()
    return {
        id: String(doc._id),
        name: doc.name,
        description: doc.description ?? "",
        order: agentId ? tabOrderOf(doc, agentId) : (doc.order ?? 0),
        access: accessOf(doc, names),
        revision: doc.revision,
        layoutRevision: doc.layoutRevision ?? 0,
        layoutEmpty: !(layout.html.trim() || layout.js.trim()),
        dataBytes: doc.dataBytes ?? 0,
        layoutSizes: sizesOf(layout),
        createdBy: authorDto(doc.createdBy, names),
        lastChange: doc.lastChange ? { part: doc.lastChange.part, by: authorDto(doc.lastChange.by, names), at: iso(doc.lastChange.at) } : null,
        createdAt: iso(doc.createdAt),
        updatedAt: iso(doc.updatedAt),
    }
}

async function loadAccessible(agentId: string | null, muralId: string): Promise<MuralDoc> {
    if (!Types.ObjectId.isValid(muralId) || (agentId !== null && !Types.ObjectId.isValid(agentId))) throw notFound()
    await routineDb()
    const doc = await RoutineMural.findOne(agentId === null ? { _id: muralId } : { _id: muralId, agentIds: agentId }).lean<MuralDoc | null>()
    if (!doc) throw notFound()
    return doc
}

export const parseMuralData = (doc: Pick<MuralDoc, "dataJson">): MuralJson => {
    try {
        return JSON.parse(doc.dataJson || "{}") as MuralJson
    } catch {
        return {}
    }
}

function serializeData(data: MuralJson): { json: string; bytes: number } {
    const json = JSON.stringify(data) ?? "null"
    const bytes = jsonBytes(json)
    if (bytes > MURAL_DATA_MAX_BYTES)
        throw new DomainError(413, `Os dados do mural ficariam com ${formatKb(bytes)} (limite ${formatKb(MURAL_DATA_MAX_BYTES)}): guarde só o que o mural mostra (remova ou resuma itens antigos e concluídos).`, "MURAL_DATA_TOO_LARGE")
    return { json, bytes }
}

/** D7: confere a sintaxe do JS sem executar (só analisa). Erro → 400 com a linha. */
export function assertMuralJsSyntax(js: string): void {
    if (!js.trim()) return
    try {
        new Script(js, { filename: "mural.js" })
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const line = /mural\.js:(\d+)/.exec(error instanceof Error ? (error.stack ?? "") : "")?.[1]
        throw new DomainError(400, `O JS do layout tem erro de sintaxe${line ? ` na linha ${line}` : ""}: ${message}. Nada foi gravado.`, "MURAL_JS_SYNTAX")
    }
}

function assertLayout(layout: MuralLayout): void {
    const tooLarge = layoutPartTooLarge(layout)
    if (tooLarge) throw new DomainError(413, `${tooLarge} Nada foi gravado.`, "MURAL_LAYOUT_TOO_LARGE")
    assertMuralJsSyntax(layout.js)
}

function auditOrigin(actor: MuralActor): Record<string, unknown> {
    if (actor.kind === "agent") return { ator: "agente:rotineiro", rotineiro: actor.slug, ...(actor.sessionId ? { conversa: actor.sessionId } : { execucao: actor.runId }) }
    const origem = actor.via === "opex" ? "agente-opex" : actor.via === "maddox" ? "agente-maddox" : actor.via === "token" ? "token" : null
    return { ator: "dono", ...(origem ? { origem } : {}), ...(actor.tokenName ? { token: actor.tokenName } : {}), ...(actor.sessionId ? { conversa: actor.sessionId } : {}) }
}

async function audit(actor: MuralActor, entityId: string, acao: (typeof AcaoAuditoria)[keyof typeof AcaoAuditoria], depois: Record<string, unknown>, antes?: Record<string, unknown>): Promise<void> {
    await recordAudit({
        userId: actor.kind === "owner" ? actor.userId : "local",
        entidade: MURAL_AUDIT_ENTITY,
        entidadeId: entityId,
        acao,
        ...(antes ? { antes } : {}),
        depois: { ...depois, ...auditOrigin(actor) },
    }).catch((error: unknown) => routineLog.warn({ err: error instanceof Error ? error.message : String(error), muralId: entityId }, "[routine-agents] auditoria do mural falhou"))
}

async function publish(id: string, revision: number, part: MuralPart): Promise<void> {
    await publishAppEvent(ROUTINE_MURAL_UPDATED_EVENT, { id, revision, part }).catch(() => undefined)
}

interface Change {
    set: Partial<Record<string, unknown>>
    audit: Record<string, unknown>
}

/**
 * Compare-and-set: lê, monta a mudança sobre o estado lido e grava só se a revisão não mudou. Sem `expected`, repete
 * com o estado novo; com `expected`, o conflito é 409.
 */
async function mutate(
    actor: MuralActor,
    muralId: string,
    part: MuralPart,
    build: (doc: MuralDoc) => Change,
    expected?: number,
    /** Roda depois da gravação e ANTES do evento (ex.: o histórico do layout, consultável quando o evento chega). */
    afterWrite?: (doc: MuralDoc, revision: number) => Promise<void>,
): Promise<{ doc: MuralDoc; revision: number; set: Change["set"] }> {
    for (let attempt = 0; attempt < MURAL_CAS_ATTEMPTS; attempt++) {
        const doc = await loadAccessible(scopeOf(actor), muralId)
        if (expected !== undefined && doc.revision !== expected) throw conflict(doc.revision)
        const change = build(doc)
        const revision = doc.revision + 1
        const at = new Date()
        const extra = part === "layout" ? { layoutRevision: revision } : {}
        const result = await RoutineMural.updateOne({ _id: doc._id, revision: doc.revision }, { $set: { ...change.set, ...extra, revision, lastChange: { part, by: authorOf(actor), at }, updatedAt: at } })
        if (result.modifiedCount === 1) {
            if (afterWrite) await afterWrite(doc, revision)
            await audit(actor, String(doc._id), AcaoAuditoria.ATUALIZAR, { parte: part === "data" ? "dados" : part === "layout" ? "layout" : "informacoes", ...change.audit, revisao: revision })
            await publish(String(doc._id), revision, part)
            return { doc, revision, set: change.set }
        }
        if (expected !== undefined) throw conflict(doc.revision + 1)
        await sleep(10 + Math.floor(Math.random() * 30))
    }
    throw busy()
}

const busy = () => new DomainError(409, "O mural está recebendo muitas gravações ao mesmo tempo: tente de novo em instantes.", "MURAL_BUSY")

const isDuplicateKey = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: number }).code === 11000

const nameTaken = (doc: Pick<MuralDoc, "_id" | "name">) =>
    new DomainError(409, `Já existe o mural "${doc.name}" (id ${String(doc._id)}): use-o em vez de criar outro.`, "MURAL_NAME_TAKEN", { id: String(doc._id) })

const nameTakenIn = (doc: Pick<MuralDoc, "_id" | "name">, agentName: string) =>
    new DomainError(409, `O ${agentName} já tem um mural chamado "${doc.name}": escolha outro nome (o nome é único em cada agente).`, "MURAL_NAME_TAKEN", { id: String(doc._id) })

/** Mural com o mesmo nome em algum dos agentes (menos o próprio mural). */
async function findNameClash(agentIds: readonly string[], nameKey: string, exceptId?: string): Promise<(MuralDoc & { clashAgentId: string }) | null> {
    if (!agentIds.length) return null
    const rows = await RoutineMural.find({ agentIds: { $in: [...agentIds] }, nameKey }).select({ _id: 1, name: 1, agentIds: 1 }).lean<MuralDoc[]>()
    const other = rows.find((row) => String(row._id) !== exceptId)
    if (!other) return null
    const clashAgentId = (other.agentIds ?? []).map(String).find((id) => agentIds.includes(id)) ?? agentIds[0]!
    return { ...other, clashAgentId }
}

async function nameClashError(agentIds: readonly string[], nameKey: string, exceptId: string | undefined, single: boolean): Promise<DomainError | null> {
    const clash = await findNameClash(agentIds, nameKey, exceptId)
    if (!clash) return null
    if (single) return exceptId ? new DomainError(409, `Já existe o mural "${clash.name}" com esse nome: escolha outro.`, "MURAL_NAME_TAKEN", { id: String(clash._id) }) : nameTaken(clash)
    const names = await agentInfo([clash.clashAgentId])
    return nameTakenIn(clash, names.get(clash.clashAgentId)?.name ?? "agente")
}

const limitReached = (agentName?: string) =>
    new DomainError(409, agentName ? `O ${agentName} já tem ${MURAL_MAX_PER_AGENT} murais (o máximo): tire o acesso dele a outro mural antes.` : `Este agente já tem ${MURAL_MAX_PER_AGENT} murais (o máximo): reaproveite um deles.`, "MURAL_LIMIT")

/**
 * Reserva uma vaga (`count` < limite) e a próxima posição (`seq`) do agente numa operação atômica do banco. Sem vaga, o
 * filtro não casa e o upsert colide com o `_id` existente (11000) → `MURAL_LIMIT`.
 */
async function reserveSlot(agentId: string, agentName?: string): Promise<number> {
    await ensureSlot(agentId)
    try {
        const slot = await RoutineMuralSlot.findOneAndUpdate({ _id: agentId, count: { $lt: MURAL_MAX_PER_AGENT } }, { $inc: { count: 1, seq: 1 } }, { upsert: true, new: true }).lean<{ seq: number } | null>()
        if (!slot) throw limitReached(agentName)
        return slot.seq - 1
    } catch (error) {
        if (isDuplicateKey(error)) throw limitReached(agentName)
        throw error
    }
}

/**
 * Antes da primeira reserva de um agente, o contador nasce dos murais já gravados (`count` = quantos, `seq` = maior
 * posição + 1): murais criados antes das vagas existirem (ex.: numa prévia sobre o mesmo banco) contam no limite e
 * as posições não se repetem. `$setOnInsert` + upsert: duas criações ao mesmo tempo gravam o mesmo valor uma vez.
 */
async function ensureSlot(agentId: string): Promise<void> {
    if (await RoutineMuralSlot.findOne({ _id: agentId }).select({ _id: 1 }).lean()) return
    const murals = await RoutineMural.find({ agentIds: agentId }).select({ order: 1, tabOrder: 1 }).lean<MuralDoc[]>()
    const seq = murals.reduce((max, mural) => Math.max(max, tabOrderOf(mural, agentId) + 1), 0)
    await RoutineMuralSlot.updateOne({ _id: agentId }, { $setOnInsert: { count: murals.length, seq } }, { upsert: true }).catch((error: unknown) => {
        if (!isDuplicateKey(error)) throw error
    })
}

async function releaseSlot(agentId: string): Promise<void> {
    await RoutineMuralSlot.updateOne({ _id: agentId }, { $inc: { count: -1 } }).catch((error: unknown) => routineLog.warn({ err: error instanceof Error ? error.message : String(error), agentId }, "[routine-agents] vaga do mural não devolvida"))
}

/** Reserva a vaga de cada agente, na ordem; se uma falhar, devolve as já reservadas e lança. */
async function reserveSlots(agentIds: readonly string[], names: Map<string, AgentInfo>): Promise<Map<string, number>> {
    const reserved = new Map<string, number>()
    try {
        for (const id of agentIds) reserved.set(id, await reserveSlot(id, names.get(id)?.name))
        return reserved
    } catch (error) {
        for (const id of reserved.keys()) await releaseSlot(id)
        throw error
    }
}

const conflict = (current: number) =>
    new DomainError(409, `O mural mudou desde a revisão informada (atual: ${current}): releia e tente de novo, ou envie sem revisaoEsperada para reaplicar as operações sobre o estado atual.`, "MURAL_REVISION_CONFLICT", {
        revision: current,
    })

function patchError(error: unknown): never {
    if (error instanceof MuralPatchError) {
        const status = error.code === "MURAL_TEST_FAILED" ? 409 : error.code === "MURAL_DATA_TOO_LARGE" ? 413 : 400
        throw new DomainError(status, `${error.message}. Nada foi gravado.`, error.code, { operacao: error.index })
    }
    throw error
}

/** Agentes informados pelo dono: ids válidos e existentes (404 com o id que faltou). */
async function assertAgentsExist(ids: readonly string[]): Promise<Map<string, AgentInfo>> {
    const invalid = ids.find((id) => !Types.ObjectId.isValid(id))
    if (invalid) throw new DomainError(404, `Agente rotineiro não encontrado: ${invalid}.`, "ROUTINE_AGENT_NOT_FOUND")
    const names = await agentInfo(ids)
    const missing = ids.find((id) => !names.has(id))
    if (missing) throw new DomainError(404, `Agente rotineiro não encontrado: ${missing}.`, "ROUTINE_AGENT_NOT_FOUND")
    return names
}

// ---------------------------------------------------------------------------------------------------------------
// Histórico do layout (OPE-256)

type RevisionDoc = IRoutineMuralLayoutRevision & { _id: Types.ObjectId | string }

/**
 * Guarda a versão nova do layout no histórico (as `MURAL_LAYOUT_HISTORY` mais recentes). Um mural com layout anterior ao
 * histórico ganha antes a versão que existia (autor não registrado). Falhar aqui não desfaz o layout já gravado.
 */
async function recordLayoutRevision(before: MuralDoc | null, muralId: Types.ObjectId | string, layout: MuralLayout, layoutRevision: number, by: MuralAuthor, restoredFrom: number | null = null): Promise<void> {
    try {
        const previousRevision = before?.layoutRevision ?? 0
        if (before && previousRevision > 0 && !(await RoutineMuralLayoutRevision.findOne({ muralId }).select({ _id: 1 }).lean())) {
            const previous = before.layout ?? emptyLayout()
            await insertRevision({ muralId, layoutRevision: previousRevision, layout: { html: previous.html, css: previous.css, js: previous.js }, by: null, at: new Date(before.updatedAt ?? Date.now()), restoredFrom: null })
        }
        await insertRevision({ muralId, layoutRevision, layout, by, at: new Date(), restoredFrom })
        const old = await RoutineMuralLayoutRevision.find({ muralId }).sort({ layoutRevision: -1 }).skip(MURAL_LAYOUT_HISTORY).select({ _id: 1 }).lean<RevisionDoc[]>()
        if (old.length) await RoutineMuralLayoutRevision.deleteMany({ _id: { $in: old.map((row) => row._id) } })
        // O mural pode ter sido excluído no meio (a limpeza da exclusão já rodou): não deixa revisão órfã.
        if (!(await RoutineMural.findOne({ _id: muralId }).select({ _id: 1 }).lean())) await RoutineMuralLayoutRevision.deleteMany({ muralId })
    } catch (error) {
        routineLog.warn({ err: error instanceof Error ? error.message : String(error), muralId: String(muralId), layoutRevision }, "[routine-agents] histórico do layout do mural não gravado")
    }
}

async function insertRevision(row: Omit<IRoutineMuralLayoutRevision, "muralId"> & { muralId: Types.ObjectId | string }): Promise<void> {
    await RoutineMuralLayoutRevision.create(row as unknown as IRoutineMuralLayoutRevision).catch((error: unknown) => {
        if (!isDuplicateKey(error)) throw error
    })
}

// ---------------------------------------------------------------------------------------------------------------
// Leitura

export async function listMurals(agentId: string): Promise<MuralSummaryDto[]> {
    if (!Types.ObjectId.isValid(agentId)) return []
    await routineDb()
    const docs = sortByTabOrder(await RoutineMural.find({ agentIds: agentId }).lean<MuralDoc[]>(), agentId)
    const names = await agentNames(docs)
    return docs.map((doc) => toSummary(doc, names, agentId))
}

/** Todos os murais (ferramentas do Agente Opex e do Maddox), pelo nome. */
export async function listAllMurals(): Promise<MuralSummaryDto[]> {
    await routineDb()
    const docs = (await RoutineMural.find({}).lean<MuralDoc[]>()).sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || (String(a._id) < String(b._id) ? -1 : 1))
    const names = await agentNames(docs)
    return docs.map((doc) => toSummary(doc, names))
}

/** Catálogo para as instruções: só id, nome e descrição, na ordem das abas do agente (estável entre execuções). */
export async function muralCatalog(agentId: string): Promise<{ id: string; name: string; description: string }[]> {
    if (!Types.ObjectId.isValid(agentId)) return []
    await routineDb()
    const docs = sortByTabOrder(await RoutineMural.find({ agentIds: agentId }).select({ name: 1, description: 1, order: 1, tabOrder: 1 }).lean<MuralDoc[]>(), agentId)
    return docs.map((doc) => ({ id: String(doc._id), name: doc.name, description: doc.description ?? "" }))
}

/** `agentId: null` = qualquer mural (dono pelo Agente Opex ou pelo Maddox). */
export async function getMural(agentId: string | null, muralId: string): Promise<MuralDetailDto> {
    const doc = await loadAccessible(agentId, muralId)
    const names = await agentNames([doc])
    const layout = doc.layout ?? emptyLayout()
    const { css, warning } = layout.html.trim() || layout.js.trim() ? await muralUtilitiesCss(layout) : { css: null, warning: null }
    return { ...toSummary(doc, names, agentId), layout: { html: layout.html, css: layout.css, js: layout.js }, css, cssWarning: warning }
}

export async function getMuralSummary(agentId: string | null, muralId: string): Promise<MuralSummaryDto> {
    const doc = await loadAccessible(agentId, muralId)
    return toSummary(doc, await agentNames([doc]), agentId)
}

export async function getMuralData(agentId: string | null, muralId: string): Promise<MuralDataDto> {
    const doc = await loadAccessible(agentId, muralId)
    return { data: parseMuralData(doc), revision: doc.revision }
}

export async function getMuralLayout(agentId: string | null, muralId: string): Promise<{ layout: MuralLayout; revision: number; layoutRevision: number; name: string }> {
    const doc = await loadAccessible(agentId, muralId)
    const layout = doc.layout ?? emptyLayout()
    return { layout: { html: layout.html, css: layout.css, js: layout.js }, revision: doc.revision, layoutRevision: doc.layoutRevision ?? 0, name: doc.name }
}

// ---------------------------------------------------------------------------------------------------------------
// Escrita

export interface CreateMuralInput {
    nome: string
    descricao?: string
    dados?: unknown
    html?: string
    css?: string
    js?: string
}

/** Cria um mural com acesso dos `agentIds` (vagas e posições reservadas no banco, nome único garantido pelo índice). */
async function insertMural(actor: MuralActor, agentIds: readonly string[], names: Map<string, AgentInfo>, input: CreateMuralInput): Promise<MuralSummaryDto> {
    const nameKey = routineNameKey(input.nome)
    const single = actor.kind === "agent"
    const clash = await nameClashError(agentIds, nameKey, undefined, single)
    if (clash) throw clash
    const layout: MuralLayout = { html: input.html ?? "", css: input.css ?? "", js: input.js ?? "" }
    assertLayout(layout)
    const data = serializeData((input.dados === undefined ? {} : JSON.parse(JSON.stringify(input.dados))) as MuralJson)
    // Vagas e posições reservadas no banco (atômico entre processos e instâncias); o nome único é garantido pelo índice.
    const positions = await reserveSlots(agentIds, names)
    const author = authorOf(actor)
    const at = new Date()
    const hasLayout = Boolean(layout.html || layout.js || layout.css)
    let created: { toObject?: () => unknown }
    try {
        created = await RoutineMural.create({
            name: input.nome.trim(),
            nameKey,
            description: input.descricao?.trim() ?? "",
            createdBy: author,
            agentIds: [...agentIds],
            order: positions.get(agentIds[0]!) ?? 0,
            tabOrder: Object.fromEntries(positions),
            dataJson: data.json,
            dataBytes: data.bytes,
            layout,
            layoutRevision: hasLayout ? 1 : 0,
            revision: 1,
            lastChange: { part: "meta", by: author, at },
        })
    } catch (error) {
        for (const id of agentIds) await releaseSlot(id)
        if (isDuplicateKey(error)) {
            const again = await nameClashError(agentIds, nameKey, undefined, single)
            throw again ?? new DomainError(409, "Já existe um mural com esse nome: use-o em vez de criar outro.", "MURAL_NAME_TAKEN")
        }
        throw error
    }
    const doc = (typeof created.toObject === "function" ? created.toObject() : created) as MuralDoc
    const id = String(doc._id)
    await audit(actor, id, AcaoAuditoria.CRIAR, { nome: doc.name, ...(single ? {} : { agentes: [...agentIds] }), dadosBytes: data.bytes, tamanhos: sizesOf(layout), revisao: 1 })
    if (hasLayout) await recordLayoutRevision(null, doc._id, layout, 1, author)
    await publish(id, 1, "meta")
    return toSummary(doc, await agentNames([doc]), agentIds[0] ?? null)
}

/** O rotineiro cria um mural só para si (OPE-255). */
export async function createMural(actor: MuralActor & { kind: "agent" }, input: CreateMuralInput): Promise<MuralSummaryDto> {
    if (!Types.ObjectId.isValid(actor.agentId)) throw notFound()
    await routineDb()
    return insertMural(actor, [actor.agentId], await agentInfo([actor.agentId]), input)
}

/** O dono cria um mural para um ou mais agentes (tela, Agente Opex, Maddox; OPE-256). */
export async function createMuralAsOwner(actor: MuralActor & { kind: "owner" }, input: CreateMuralInput & { agentIds: readonly string[] }): Promise<MuralSummaryDto> {
    const agentIds = [...new Set(input.agentIds.map(String))]
    if (!agentIds.length) throw new DomainError(400, new MuralAccessError().message, "MURAL_ACCESS_EMPTY")
    await routineDb()
    const names = await assertAgentsExist(agentIds)
    return insertMural(actor, agentIds, names, input)
}

/** Operações nos dados (D2/D3). Devolve os dados gravados e a revisão nova. */
export async function updateMuralData(actor: MuralActor, muralId: string, ops: readonly MuralPatchOp[], expected?: number): Promise<MuralDataDto & { applied: number }> {
    let next: MuralJson = null
    const result = await mutate(
        actor,
        muralId,
        "data",
        (doc) => {
            try {
                next = applyMuralPatch(parseMuralData(doc), ops)
            } catch (error) {
                patchError(error)
            }
            const data = serializeData(next)
            return { set: { dataJson: data.json, dataBytes: data.bytes }, audit: { operacoes: ops.map((op) => ({ op: op.op, path: op.path, ...("from" in op ? { from: op.from } : {}) })), dadosBytes: data.bytes } }
        },
        expected,
    )
    return { data: next, revision: result.revision, applied: ops.length }
}

async function writeLayout(actor: MuralActor, muralId: string, build: (current: MuralLayout, doc: MuralDoc) => { layout: MuralLayout; audit: Record<string, unknown> }, expected?: number, restoredFrom: number | null = null) {
    let layout: MuralLayout = emptyLayout()
    const result = await mutate(
        actor,
        muralId,
        "layout",
        (doc) => {
            const built = build(doc.layout ?? emptyLayout(), doc)
            layout = built.layout
            assertLayout(layout)
            return { set: { layout }, audit: { ...built.audit, tamanhos: sizesOf(layout) } }
        },
        expected,
        // O histórico entra antes do evento: a releitura disparada por ele já encontra a versão atual.
        (doc, revision) => recordLayoutRevision(doc, doc._id, layout, revision, authorOf(actor), restoredFrom),
    )
    return { revision: result.revision, layout }
}

export async function writeMuralLayout(actor: MuralActor, muralId: string, input: MuralLayoutInput, expected?: number): Promise<{ revision: number; layout: MuralLayout }> {
    if (input.html === undefined && input.css === undefined && input.js === undefined) throw new DomainError(400, "Informe ao menos uma parte do layout (html, css ou js).", "MURAL_LAYOUT_EMPTY")
    return writeLayout(
        actor,
        muralId,
        (current) => ({
            layout: { html: input.html ?? current.html, css: input.css ?? current.css, js: input.js ?? current.js },
            audit: { partes: (["html", "css", "js"] as const).filter((part) => input[part] !== undefined) },
        }),
        expected,
    )
}

export interface EditMuralLayoutInput {
    parte: MuralLayoutPart
    procurar: string
    substituir: string
    todas?: boolean
}

/** D8: troca um trecho exato de uma parte do layout. Não encontrado ou ambíguo (sem `todas`) → erro acionável. */
export async function editMuralLayout(actor: MuralActor, muralId: string, input: EditMuralLayoutInput): Promise<{ revision: number; replaced: number }> {
    let replaced = 0
    const result = await writeLayout(actor, muralId, (current) => {
        const text = current[input.parte]
        const count = input.procurar ? text.split(input.procurar).length - 1 : 0
        if (!count) throw new DomainError(400, `O trecho não foi encontrado no ${input.parte.toUpperCase()} do layout: releia com read_mural_layout e copie o trecho exato.`, "MURAL_EDIT_NOT_FOUND")
        if (count > 1 && !input.todas) throw new DomainError(400, `O trecho aparece ${count} vezes no ${input.parte.toUpperCase()}: inclua mais contexto para ficar único ou use todas: true.`, "MURAL_EDIT_AMBIGUOUS")
        replaced = input.todas ? count : 1
        const layout: MuralLayout = { ...current, [input.parte]: input.todas ? text.split(input.procurar).join(input.substituir) : text.replace(input.procurar, () => input.substituir) }
        return { layout, audit: { partes: [input.parte], trocas: replaced } }
    })
    return { revision: result.revision, replaced }
}

export async function updateMuralInfo(actor: MuralActor, muralId: string, input: { nome?: string; descricao?: string }): Promise<{ revision: number }> {
    if (input.nome === undefined && input.descricao === undefined) throw new DomainError(400, "Informe o nome ou a descrição.", "MURAL_INFO_EMPTY")
    if (input.nome !== undefined) {
        // O nome é único em cada agente com acesso (o mural pode ser compartilhado).
        const current = await loadAccessible(scopeOf(actor), muralId)
        const clash = await nameClashError((current.agentIds ?? []).map(String), routineNameKey(input.nome), muralId, (current.agentIds ?? []).length <= 1)
        if (clash) throw clash
    }
    const rename = (doc: MuralDoc) => {
        const set: Record<string, unknown> = {}
        if (input.nome !== undefined) {
            set.name = input.nome.trim()
            set.nameKey = routineNameKey(input.nome)
        }
        if (input.descricao !== undefined) set.description = input.descricao.trim()
        return { set, audit: { antes: { nome: doc.name }, ...(input.nome !== undefined ? { nome: set.name } : {}), ...(input.descricao !== undefined ? { descricaoAlterada: true } : {}) } }
    }
    try {
        const result = await mutate(actor, muralId, "meta", rename)
        return { revision: result.revision }
    } catch (error) {
        // Outra renomeação ou criação levou o nome entre a conferência e a gravação: o índice único recusa.
        if (!isDuplicateKey(error) || input.nome === undefined) throw error
        const current = await loadAccessible(scopeOf(actor), muralId).catch(() => null)
        const clash = current ? await nameClashError((current.agentIds ?? []).map(String), routineNameKey(input.nome), muralId, (current.agentIds ?? []).length <= 1) : null
        throw clash ?? error
    }
}

export interface UpdateMuralAccessInput {
    nome?: string
    descricao?: string
    /** Lista completa dos agentes com acesso (ao menos um). */
    agentIds?: readonly string[]
    /**
     * Acesso que o dono viu ao abrir a edição: se o acesso atual for outro (mudou em outra sessão), a gravação é recusada
     * com 409 `MURAL_ACCESS_CHANGED` em vez de repor uma lista antiga.
     */
    expectedAgentIds?: readonly string[]
}

const sameAgents = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set([...a.map(String), ...b.map(String)]).size === a.length && new Set(a.map(String)).size === a.length

const accessChanged = (current: readonly string[], action: string) =>
    new DomainError(409, `Os agentes com acesso a este mural mudaram (agora são ${current.length}): confira os acessos atuais antes de ${action}.`, "MURAL_ACCESS_CHANGED", { agentIds: [...current] })

/**
 * O dono edita nome, descrição e agentes com acesso num único compare-and-set (OPE-256, D3). As vagas dos agentes
 * novos são reservadas antes da gravação e devolvidas se ela não acontecer; as dos agentes retirados, depois dela. O
 * criador pode ser retirado (D1), mas o mural mantém ao menos um agente.
 */
export async function updateMuralAccess(actor: MuralActor & { kind: "owner" }, muralId: string, input: UpdateMuralAccessInput, expected?: number): Promise<MuralSummaryDto> {
    if (input.nome === undefined && input.descricao === undefined && input.agentIds === undefined) throw new DomainError(400, "Informe o nome, a descrição ou os agentes.", "MURAL_INFO_EMPTY")
    for (let attempt = 0; attempt < MURAL_CAS_ATTEMPTS; attempt++) {
        const doc = await loadAccessible(scopeOf(actor), muralId)
        if (expected !== undefined && doc.revision !== expected) throw conflict(doc.revision)
        const current = (doc.agentIds ?? []).map(String)
        if (input.expectedAgentIds && !sameAgents(current, input.expectedAgentIds)) throw accessChanged(current, "salvar")
        let diff: { added: string[]; removed: string[]; next: string[] }
        try {
            diff = input.agentIds === undefined ? { added: [], removed: [], next: current } : diffAccess(current, input.agentIds)
        } catch (error) {
            if (error instanceof MuralAccessError) throw new DomainError(400, error.message, error.code)
            throw error
        }
        const names = diff.added.length ? await assertAgentsExist(diff.added) : new Map<string, AgentInfo>()
        const nameKey = input.nome !== undefined ? routineNameKey(input.nome) : doc.nameKey
        if (input.nome !== undefined || diff.added.length) {
            const clash = await nameClashError(input.nome !== undefined ? diff.next : diff.added, nameKey, muralId, false)
            if (clash) throw clash
        }
        const reserved = await reserveSlots(diff.added, names)
        let saved = false
        try {
            // Só as posições de quem entra ou sai (caminhos `tabOrder.<id>`): uma reordenação feita em outro agente no
            // meio não é desfeita por um mapa lido antes.
            const set: Record<string, unknown> = {}
            const unset: Record<string, ""> = {}
            if (input.nome !== undefined) {
                set.name = input.nome.trim()
                set.nameKey = nameKey
            }
            if (input.descricao !== undefined) set.description = input.descricao.trim()
            if (diff.added.length || diff.removed.length) {
                set.agentIds = diff.next
                for (const [id, position] of reserved) set[`tabOrder.${id}`] = position
                for (const id of diff.removed) unset[`tabOrder.${id}`] = ""
            }
            const revision = doc.revision + 1
            const at = new Date()
            const result = await RoutineMural.updateOne(
                { _id: doc._id, revision: doc.revision },
                { $set: { ...set, revision, lastChange: { part: "meta", by: authorOf(actor), at }, updatedAt: at }, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
            )
            if (result.modifiedCount === 1) {
                saved = true
                for (const id of diff.removed) await releaseSlot(id)
                await audit(
                    actor,
                    String(doc._id),
                    AcaoAuditoria.ATUALIZAR,
                    {
                        parte: diff.added.length || diff.removed.length ? "acesso" : "informacoes",
                        ...(input.nome !== undefined ? { nome: set.name } : {}),
                        ...(input.descricao !== undefined ? { descricaoAlterada: true } : {}),
                        ...(diff.added.length ? { agentesAdicionados: diff.added } : {}),
                        ...(diff.removed.length ? { agentesRemovidos: diff.removed } : {}),
                        revisao: revision,
                    },
                    { nome: doc.name, agentes: current },
                )
                await publish(String(doc._id), revision, "meta")
                const fresh = await RoutineMural.findOne({ _id: doc._id }).lean<MuralDoc | null>()
                const final = fresh ?? ({ ...doc, name: (set.name as string | undefined) ?? doc.name, description: (set.description as string | undefined) ?? doc.description, agentIds: diff.next, revision } as unknown as MuralDoc)
                return toSummary(final, await agentNames([final]), scopeOf(actor))
            }
        } catch (error) {
            if (isDuplicateKey(error)) {
                const clash = await nameClashError(diff.next, nameKey, muralId, false)
                throw clash ?? new DomainError(409, "Algum agente já tem um mural com esse nome: escolha outro.", "MURAL_NAME_TAKEN")
            }
            throw error
        } finally {
            if (!saved) for (const id of reserved.keys()) await releaseSlot(id)
        }
        if (expected !== undefined) throw conflict(doc.revision + 1)
        await sleep(10 + Math.floor(Math.random() * 30))
    }
    throw busy()
}

/**
 * Ordem das abas de UM agente (D2): só `tabOrder[agentId]` dos murais dele, sem mexer na revisão nem em "Atualizado por"
 * (dados e layout não mudam). A lista precisa ter exatamente os murais do agente.
 */
export async function reorderMurals(actor: MuralActor & { kind: "owner" }, agentId: string, ids: readonly string[]): Promise<MuralSummaryDto[]> {
    if (!Types.ObjectId.isValid(agentId)) throw notFound()
    await routineDb()
    const docs = await RoutineMural.find({ agentIds: agentId }).select({ _id: 1, order: 1, tabOrder: 1 }).lean<MuralDoc[]>()
    const positions = reorderPositions(
        docs.map((doc) => String(doc._id)),
        ids,
    )
    if (!positions) throw new DomainError(400, "A ordem não corresponde aos murais deste agente (outro mural entrou ou saiu): recarregue e tente de novo.", "MURAL_ORDER_INVALID")
    for (const doc of docs) {
        const position = positions[String(doc._id)]!
        if (tabOrderOf(doc, agentId) === position && doc.tabOrder?.[agentId] !== undefined) continue
        // Só se o agente ainda tem acesso (o mural pode ter saído dele no meio).
        await RoutineMural.updateOne({ _id: doc._id, agentIds: agentId }, { $set: { [`tabOrder.${agentId}`]: position } })
    }
    await audit(actor, agentId, AcaoAuditoria.ATUALIZAR, { parte: "ordem", rotineiroId: agentId, ordem: [...ids] })
    await publishAppEvent(ROUTINE_MURALS_REORDERED_EVENT, { agentId }).catch(() => undefined)
    return listMurals(agentId)
}

/**
 * Exclusão pelo dono (D11): apaga o mural, os erros e o histórico do layout, devolve a vaga de cada agente com acesso,
 * audita sem o conteúdo (nome, agentes e tamanhos) e publica `routine-mural-deleted` (as abas somem de todos).
 */
export async function deleteMural(actor: MuralActor & { kind: "owner" }, muralId: string, options: { expectedAgentIds?: readonly string[] } = {}): Promise<{ id: string; name: string; agentIds: string[] }> {
    // Apaga só o estado lido (compare-and-set na revisão, que sobe a cada mudança de acesso): as vagas devolvidas são as
    // dos agentes do documento que saiu de fato. Com o acesso que o dono confirmou, um acesso diferente é recusado.
    let doc: MuralDoc | null = null
    for (let attempt = 0; attempt < MURAL_CAS_ATTEMPTS && !doc; attempt++) {
        const read = await loadAccessible(scopeOf(actor), muralId)
        const current = (read.agentIds ?? []).map(String)
        if (options.expectedAgentIds && !sameAgents(current, options.expectedAgentIds)) throw accessChanged(current, "excluir")
        const result = await RoutineMural.deleteOne({ _id: read._id, revision: read.revision })
        if ((result as { deletedCount?: number } | undefined)?.deletedCount === 1) doc = read
        else await sleep(10 + Math.floor(Math.random() * 30))
    }
    if (!doc) throw busy()
    const agentIds = (doc.agentIds ?? []).map(String)
    await Promise.all([RoutineMuralError.deleteMany({ muralId: doc._id }), RoutineMuralLayoutRevision.deleteMany({ muralId: doc._id })]).catch((error: unknown) =>
        routineLog.warn({ err: error instanceof Error ? error.message : String(error), muralId }, "[routine-agents] limpeza do mural excluído incompleta"),
    )
    for (const id of agentIds) await releaseSlot(id)
    const layout = doc.layout ?? emptyLayout()
    await audit(actor, String(doc._id), AcaoAuditoria.EXCLUIR, { agentes: agentIds, dadosBytes: doc.dataBytes ?? 0, tamanhos: sizesOf(layout), revisao: doc.revision }, { nome: doc.name })
    await publishAppEvent(ROUTINE_MURAL_DELETED_EVENT, { id: String(doc._id) }).catch(() => undefined)
    return { id: String(doc._id), name: doc.name, agentIds }
}

/** Revisões do layout, da mais nova para a mais antiga, sem o conteúdo. */
export async function listMuralRevisions(agentId: string | null, muralId: string): Promise<MuralRevisionDto[]> {
    const doc = await loadAccessible(agentId, muralId)
    const rows = await RoutineMuralLayoutRevision.find({ muralId: doc._id }).sort({ layoutRevision: -1 }).lean<RevisionDoc[]>()
    const current = doc.layoutRevision ?? 0
    // A versão atual sempre aparece: sem linha dela (mural anterior ao histórico, ou falha ao gravar o histórico), vem do
    // próprio mural, com o autor da última gravação de layout quando houver.
    const layoutAuthor = doc.lastChange?.part === "layout" ? doc.lastChange : null
    const synthetic: RevisionDoc = { _id: "current", muralId: doc._id as Types.ObjectId, layoutRevision: current, layout: doc.layout ?? emptyLayout(), by: layoutAuthor?.by ?? null, at: layoutAuthor?.at ?? doc.updatedAt, restoredFrom: null }
    const list: RevisionDoc[] = current === 0 || rows.some((row) => row.layoutRevision === current) ? rows : [synthetic, ...rows]
    const names = await agentInfo(authorAgentIds(list.map((row) => row.by)))
    return list.map((row) => ({
        layoutRevision: row.layoutRevision,
        by: row.by ? authorDto(row.by, names) : null,
        at: iso(row.at),
        sizes: sizesOf(row.layout ?? emptyLayout()),
        restoredFrom: row.restoredFrom ?? null,
        current: row.layoutRevision === current,
    }))
}

/** D6: volta o layout ao de uma revisão, gravando-o como uma versão NOVA (nada é apagado; os dados não mudam). */
export async function restoreMuralRevision(actor: MuralActor & { kind: "owner" }, muralId: string, layoutRevision: number): Promise<{ revision: number; layoutRevision: number }> {
    const doc = await loadAccessible(scopeOf(actor), muralId)
    if ((doc.layoutRevision ?? 0) === layoutRevision) throw new DomainError(400, "Esta já é a versão atual do layout.", "MURAL_REVISION_CURRENT")
    const row = await RoutineMuralLayoutRevision.findOne({ muralId: doc._id, layoutRevision }).lean<RevisionDoc | null>()
    if (!row) throw new DomainError(404, `A revisão ${layoutRevision} do layout não está no histórico (ficam as ${MURAL_LAYOUT_HISTORY} mais recentes).`, "MURAL_REVISION_NOT_FOUND")
    const target = row.layout ?? emptyLayout()
    const result = await writeLayout(actor, muralId, () => ({ layout: { html: target.html, css: target.css, js: target.js }, audit: { partes: ["html", "css", "js"], restauradaDe: layoutRevision } }), undefined, layoutRevision)
    return { revision: result.revision, layoutRevision: result.revision }
}

// ---------------------------------------------------------------------------------------------------------------
// Erros do layout (relatados pela aba; o agente lê pela ferramenta)

type ErrorDoc = IRoutineMuralError & { _id: Types.ObjectId | string }

const errorSignature = (report: Pick<MuralErrorReport, "kind" | "message" | "line" | "column">) =>
    createHash("sha1")
        .update(`${report.kind}|${report.message}|${report.line ?? ""}|${report.column ?? ""}`)
        .digest("hex")
        .slice(0, 20)

/** Grava (sem duplicar) um erro do layout atual; relatos de uma versão antiga do layout são ignorados. */
export async function reportMuralError(agentId: string, muralId: string, report: MuralErrorReport): Promise<{ recorded: boolean }> {
    const doc = await loadAccessible(agentId, muralId)
    if ((doc.layoutRevision ?? 0) !== report.layoutRevision) return { recorded: false }
    const at = new Date()
    await RoutineMuralError.updateOne(
        { muralId: doc._id, layoutRevision: report.layoutRevision, signature: errorSignature(report) },
        {
            $setOnInsert: { kind: report.kind, message: report.message, source: report.source ?? null, line: report.line ?? null, column: report.column ?? null, stack: report.stack ?? null, firstAt: at },
            $set: { lastAt: at },
            $inc: { count: 1 },
        },
        { upsert: true },
    )
    const old = await RoutineMuralError.find({ muralId: doc._id }).sort({ lastAt: -1 }).skip(MURAL_MAX_ERRORS).select({ _id: 1 }).lean<ErrorDoc[]>()
    if (old.length) await RoutineMuralError.deleteMany({ _id: { $in: old.map((item) => item._id) } })
    routineLog.info({ muralId, layoutRevision: report.layoutRevision, kind: report.kind }, "[routine-agents] erro no layout do mural")
    return { recorded: true }
}

export async function readMuralErrors(agentId: string | null, muralId: string, limit = 20) {
    const doc = await loadAccessible(agentId, muralId)
    const layoutRevision = doc.layoutRevision ?? 0
    const all = await RoutineMuralError.find({ muralId: doc._id }).sort({ lastAt: -1 }).lean<ErrorDoc[]>()
    const current = all.filter((item) => item.layoutRevision === layoutRevision)
    return {
        layoutRevision,
        erros: current.slice(0, limit).map((item) => ({
            tipo: item.kind,
            mensagem: item.message,
            ...(item.line != null ? { linha: item.line } : {}),
            ...(item.column != null ? { coluna: item.column } : {}),
            ...(item.source ? { origem: item.source } : {}),
            ...(item.stack ? { pilha: item.stack } : {}),
            vezes: item.count,
            ultimaVez: iso(item.lastAt),
        })),
        deVersoesAnteriores: all.length - current.length,
        ...(current.length ? {} : { aviso: "Nenhum erro registrado nesta versão do layout. Os erros só chegam quando o dono abre a aba do mural." }),
    }
}
