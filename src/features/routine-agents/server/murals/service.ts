import { createHash } from "node:crypto"
import { Script } from "node:vm"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { publishAppEvent } from "@/lib/pusher/channels"
import { RoutineAgent } from "@/lib/db/models/RoutineAgent"
import { RoutineMural, RoutineMuralError, RoutineMuralSlot, type IRoutineMural, type IRoutineMuralError, type MuralAuthor } from "@/lib/db/models/RoutineMural"
import { routineAgentTitle } from "../../identity-plan"
import { routineNameKey } from "../../slug"
import {
    MURAL_AUDIT_ENTITY,
    MURAL_CAS_ATTEMPTS,
    MURAL_DATA_MAX_BYTES,
    MURAL_MAX_ERRORS,
    MURAL_MAX_PER_AGENT,
    ROUTINE_MURAL_UPDATED_EVENT,
    formatKb,
    type MuralLayoutPart,
    type MuralPart,
} from "../../murals/limits"
import { MuralPatchError, applyMuralPatch, jsonBytes, type MuralJson, type MuralPatchOp } from "../../murals/patch"
import { layoutPartTooLarge, type MuralErrorReport, type MuralLayout, type MuralLayoutInput } from "../../murals/schemas"
import type { MuralAuthorDto, MuralDataDto, MuralDetailDto, MuralSummaryDto } from "../../murals/types"
import { muralUtilitiesCss } from "./css"
import { routineDb, routineLog } from "../shared"

/**
 * Murais dos agentes rotineiros (OPE-255). Toda gravação é compare-and-set pela `revision` no banco (a prévia usa o
 * mesmo banco, então nada de trava em memória): nos dados, um conflito reaplica as operações sobre o estado novo
 * (até `MURAL_CAS_ATTEMPTS` vezes), para dois autores que acrescentam itens não se sobrescreverem; com
 * `revisaoEsperada`, o conflito volta 409. Cada gravação registra o autor (`lastChange`), a auditoria (sem o conteúdo)
 * e publica `routine-mural-updated` `{ id, revision, part }`.
 */

export type MuralActor = { kind: "agent"; agentId: string; slug: string; runId: string | null; sessionId: string | null } | { kind: "owner"; agentId: string; userId: string }

type MuralDoc = IRoutineMural & { _id: Types.ObjectId | string }

const notFound = () => new DomainError(404, "Mural não encontrado (ou este agente não tem acesso a ele). Use list_murals para ver os murais disponíveis.", "MURAL_NOT_FOUND")
const iso = (value: Date | string) => new Date(value).toISOString()
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function authorOf(actor: MuralActor): MuralAuthor {
    return actor.kind === "owner" ? { kind: "owner" } : { kind: "agent", agentId: actor.agentId as unknown as Types.ObjectId, runId: actor.runId, sessionId: actor.sessionId }
}

function authorDto(author: MuralAuthor | null | undefined, names: Map<string, string>): MuralAuthorDto {
    if (!author || author.kind === "owner") return { kind: "owner" }
    if (author.kind === "system") return { kind: "system", reason: author.reason }
    const agentId = String(author.agentId)
    return { kind: "agent", agentId, agentName: names.get(agentId) ?? null, runId: author.runId ?? null, sessionId: author.sessionId ?? null }
}

async function agentNames(docs: MuralDoc[]): Promise<Map<string, string>> {
    const ids = new Set<string>()
    for (const doc of docs) {
        if (doc.createdBy?.kind === "agent") ids.add(String(doc.createdBy.agentId))
        if (doc.lastChange?.by.kind === "agent") ids.add(String(doc.lastChange.by.agentId))
    }
    if (!ids.size) return new Map()
    const rows = await RoutineAgent.find({ _id: { $in: [...ids] } })
        .select({ name: 1 })
        .lean<{ _id: Types.ObjectId; name: string }[]>()
    return new Map(rows.map((row) => [String(row._id), routineAgentTitle(row.name)]))
}

function toSummary(doc: MuralDoc, names: Map<string, string>): MuralSummaryDto {
    const layout = doc.layout ?? { html: "", css: "", js: "" }
    return {
        id: String(doc._id),
        name: doc.name,
        description: doc.description ?? "",
        order: doc.order ?? 0,
        revision: doc.revision,
        layoutRevision: doc.layoutRevision ?? 0,
        layoutEmpty: !(layout.html.trim() || layout.js.trim()),
        dataBytes: doc.dataBytes ?? 0,
        layoutSizes: { html: layout.html.length, css: layout.css.length, js: layout.js.length },
        createdBy: authorDto(doc.createdBy, names),
        lastChange: doc.lastChange ? { part: doc.lastChange.part, by: authorDto(doc.lastChange.by, names), at: iso(doc.lastChange.at) } : null,
        createdAt: iso(doc.createdAt),
        updatedAt: iso(doc.updatedAt),
    }
}

const byOrder = (a: MuralDoc, b: MuralDoc) => (a.order ?? 0) - (b.order ?? 0) || (String(a._id) < String(b._id) ? -1 : 1)

async function loadAccessible(agentId: string, muralId: string): Promise<MuralDoc> {
    if (!Types.ObjectId.isValid(muralId) || !Types.ObjectId.isValid(agentId)) throw notFound()
    await routineDb()
    const doc = await RoutineMural.findOne({ _id: muralId, agentIds: agentId }).lean<MuralDoc | null>()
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

async function audit(actor: MuralActor, muralId: string, acao: (typeof AcaoAuditoria)[keyof typeof AcaoAuditoria], depois: Record<string, unknown>): Promise<void> {
    const origin = actor.kind === "owner" ? { ator: "dono" } : { ator: "agente:rotineiro", rotineiro: actor.slug, ...(actor.sessionId ? { conversa: actor.sessionId } : { execucao: actor.runId }) }
    await recordAudit({ userId: actor.kind === "owner" ? actor.userId : "local", entidade: MURAL_AUDIT_ENTITY, entidadeId: muralId, acao, depois: { ...depois, ...origin } }).catch((error: unknown) =>
        routineLog.warn({ err: error instanceof Error ? error.message : String(error), muralId }, "[routine-agents] auditoria do mural falhou"),
    )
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
async function mutate(actor: MuralActor, muralId: string, part: MuralPart, build: (doc: MuralDoc) => Change, expected?: number): Promise<{ doc: MuralDoc; revision: number; set: Change["set"] }> {
    for (let attempt = 0; attempt < MURAL_CAS_ATTEMPTS; attempt++) {
        const doc = await loadAccessible(actor.agentId, muralId)
        if (expected !== undefined && doc.revision !== expected) throw conflict(doc.revision)
        const change = build(doc)
        const revision = doc.revision + 1
        const at = new Date()
        const extra = part === "layout" ? { layoutRevision: revision } : {}
        const result = await RoutineMural.updateOne({ _id: doc._id, revision: doc.revision }, { $set: { ...change.set, ...extra, revision, lastChange: { part, by: authorOf(actor), at }, updatedAt: at } })
        if (result.modifiedCount === 1) {
            await audit(actor, String(doc._id), AcaoAuditoria.ATUALIZAR, { parte: part === "data" ? "dados" : part === "layout" ? "layout" : "informacoes", ...change.audit, revisao: revision })
            await publish(String(doc._id), revision, part)
            return { doc, revision, set: change.set }
        }
        if (expected !== undefined) throw conflict(doc.revision + 1)
        await sleep(10 + Math.floor(Math.random() * 30))
    }
    throw new DomainError(409, "O mural está recebendo muitas gravações ao mesmo tempo: tente de novo em instantes.", "MURAL_BUSY")
}

const isDuplicateKey = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: number }).code === 11000

const nameTaken = (doc: Pick<MuralDoc, "_id" | "name">) =>
    new DomainError(409, `Já existe o mural "${doc.name}" (id ${String(doc._id)}): use-o em vez de criar outro.`, "MURAL_NAME_TAKEN", { id: String(doc._id) })

async function findByName(agentId: string, nameKey: string): Promise<MuralDoc | null> {
    return RoutineMural.findOne({ agentIds: agentId, nameKey }).select({ _id: 1, name: 1 }).lean<MuralDoc | null>()
}

const limitReached = () => new DomainError(409, `Este agente já tem ${MURAL_MAX_PER_AGENT} murais (o máximo): reaproveite um deles.`, "MURAL_LIMIT")

/**
 * Reserva uma vaga (`count` < limite) e a próxima posição (`seq`) do agente numa operação atômica do banco. Sem vaga, o
 * filtro não casa e o upsert colide com o `_id` existente (11000) → `MURAL_LIMIT`.
 */
async function reserveSlot(agentId: string): Promise<number> {
    await ensureSlot(agentId)
    try {
        const slot = await RoutineMuralSlot.findOneAndUpdate({ _id: agentId, count: { $lt: MURAL_MAX_PER_AGENT } }, { $inc: { count: 1, seq: 1 } }, { upsert: true, new: true }).lean<{ seq: number } | null>()
        if (!slot) throw limitReached()
        return slot.seq - 1
    } catch (error) {
        if (isDuplicateKey(error)) throw limitReached()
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
    const murals = await RoutineMural.find({ agentIds: agentId }).select({ order: 1 }).lean<{ order?: number }[]>()
    const seq = murals.reduce((max, mural) => Math.max(max, (mural.order ?? 0) + 1), 0)
    await RoutineMuralSlot.updateOne({ _id: agentId }, { $setOnInsert: { count: murals.length, seq } }, { upsert: true }).catch((error: unknown) => {
        if (!isDuplicateKey(error)) throw error
    })
}

async function releaseSlot(agentId: string): Promise<void> {
    await RoutineMuralSlot.updateOne({ _id: agentId }, { $inc: { count: -1 } }).catch((error: unknown) => routineLog.warn({ err: error instanceof Error ? error.message : String(error), agentId }, "[routine-agents] vaga do mural não devolvida"))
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

// ---------------------------------------------------------------------------------------------------------------
// Leitura

export async function listMurals(agentId: string): Promise<MuralSummaryDto[]> {
    if (!Types.ObjectId.isValid(agentId)) return []
    await routineDb()
    const docs = (await RoutineMural.find({ agentIds: agentId }).sort({ order: 1 }).lean<MuralDoc[]>()).sort(byOrder)
    const names = await agentNames(docs)
    return docs.map((doc) => toSummary(doc, names))
}

/** Catálogo para as instruções: só id, nome e descrição, na ordem do mural (estável entre execuções). */
export async function muralCatalog(agentId: string): Promise<{ id: string; name: string; description: string }[]> {
    if (!Types.ObjectId.isValid(agentId)) return []
    await routineDb()
    const docs = (await RoutineMural.find({ agentIds: agentId }).select({ name: 1, description: 1, order: 1 }).sort({ order: 1 }).lean<MuralDoc[]>()).sort(byOrder)
    return docs.map((doc) => ({ id: String(doc._id), name: doc.name, description: doc.description ?? "" }))
}

export async function getMural(agentId: string, muralId: string): Promise<MuralDetailDto> {
    const doc = await loadAccessible(agentId, muralId)
    const names = await agentNames([doc])
    const layout = doc.layout ?? { html: "", css: "", js: "" }
    const { css, warning } = layout.html.trim() || layout.js.trim() ? await muralUtilitiesCss(layout) : { css: null, warning: null }
    return { ...toSummary(doc, names), layout: { html: layout.html, css: layout.css, js: layout.js }, css, cssWarning: warning }
}

export async function getMuralData(agentId: string, muralId: string): Promise<MuralDataDto> {
    const doc = await loadAccessible(agentId, muralId)
    return { data: parseMuralData(doc), revision: doc.revision }
}

export async function getMuralLayout(agentId: string, muralId: string): Promise<{ layout: MuralLayout; revision: number; layoutRevision: number; name: string }> {
    const doc = await loadAccessible(agentId, muralId)
    const layout = doc.layout ?? { html: "", css: "", js: "" }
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

export async function createMural(actor: MuralActor & { kind: "agent" }, input: CreateMuralInput): Promise<MuralSummaryDto> {
    if (!Types.ObjectId.isValid(actor.agentId)) throw notFound()
    await routineDb()
    const nameKey = routineNameKey(input.nome)
    const same = await findByName(actor.agentId, nameKey)
    if (same) throw nameTaken(same)
    const layout: MuralLayout = { html: input.html ?? "", css: input.css ?? "", js: input.js ?? "" }
    assertLayout(layout)
    const data = serializeData((input.dados === undefined ? {} : JSON.parse(JSON.stringify(input.dados))) as MuralJson)
    // Vaga e posição reservadas no banco (atômico entre processos e instâncias); o nome único é garantido pelo índice.
    const order = await reserveSlot(actor.agentId)
    const author = authorOf(actor)
    const at = new Date()
    let created: { toObject?: () => unknown }
    try {
        created = await RoutineMural.create({
        name: input.nome.trim(),
        nameKey,
        description: input.descricao?.trim() ?? "",
        createdBy: author,
        agentIds: [actor.agentId],
        order,
        dataJson: data.json,
        dataBytes: data.bytes,
        layout,
        layoutRevision: layout.html || layout.js || layout.css ? 1 : 0,
        revision: 1,
        lastChange: { part: "meta", by: author, at },
        })
    } catch (error) {
        await releaseSlot(actor.agentId)
        if (isDuplicateKey(error)) {
            const existing = await findByName(actor.agentId, nameKey)
            throw existing ? nameTaken(existing) : new DomainError(409, "Já existe um mural com esse nome: use-o em vez de criar outro.", "MURAL_NAME_TAKEN")
        }
        throw error
    }
    const doc = (typeof created.toObject === "function" ? created.toObject() : created) as MuralDoc
    await audit(actor, String(doc._id), AcaoAuditoria.CRIAR, { nome: doc.name, dadosBytes: data.bytes, tamanhos: { html: layout.html.length, css: layout.css.length, js: layout.js.length }, revisao: 1 })
    await publish(String(doc._id), 1, "meta")
    return toSummary(doc, await agentNames([doc]))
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

export async function writeMuralLayout(actor: MuralActor, muralId: string, input: MuralLayoutInput, expected?: number): Promise<{ revision: number; layout: MuralLayout }> {
    if (input.html === undefined && input.css === undefined && input.js === undefined) throw new DomainError(400, "Informe ao menos uma parte do layout (html, css ou js).", "MURAL_LAYOUT_EMPTY")
    let layout: MuralLayout = { html: "", css: "", js: "" }
    const result = await mutate(
        actor,
        muralId,
        "layout",
        (doc) => {
            const current = doc.layout ?? { html: "", css: "", js: "" }
            layout = { html: input.html ?? current.html, css: input.css ?? current.css, js: input.js ?? current.js }
            assertLayout(layout)
            const changed = (["html", "css", "js"] as const).filter((part) => input[part] !== undefined)
            return { set: { layout }, audit: { partes: changed, tamanhos: { html: layout.html.length, css: layout.css.length, js: layout.js.length } } }
        },
        expected,
    )
    return { revision: result.revision, layout }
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
    const result = await mutate(actor, muralId, "layout", (doc) => {
        const current = doc.layout ?? { html: "", css: "", js: "" }
        const text = current[input.parte]
        const count = input.procurar ? text.split(input.procurar).length - 1 : 0
        if (!count) throw new DomainError(400, `O trecho não foi encontrado no ${input.parte.toUpperCase()} do layout: releia com read_mural_layout e copie o trecho exato.`, "MURAL_EDIT_NOT_FOUND")
        if (count > 1 && !input.todas) throw new DomainError(400, `O trecho aparece ${count} vezes no ${input.parte.toUpperCase()}: inclua mais contexto para ficar único ou use todas: true.`, "MURAL_EDIT_AMBIGUOUS")
        replaced = input.todas ? count : 1
        const layout: MuralLayout = { ...current, [input.parte]: input.todas ? text.split(input.procurar).join(input.substituir) : text.replace(input.procurar, () => input.substituir) }
        assertLayout(layout)
        return { set: { layout }, audit: { partes: [input.parte], trocas: replaced, tamanhos: { html: layout.html.length, css: layout.css.length, js: layout.js.length } } }
    })
    return { revision: result.revision, replaced }
}

export async function updateMuralInfo(actor: MuralActor, muralId: string, input: { nome?: string; descricao?: string }): Promise<{ revision: number }> {
    if (input.nome === undefined && input.descricao === undefined) throw new DomainError(400, "Informe o nome ou a descrição.", "MURAL_INFO_EMPTY")
    if (input.nome !== undefined) {
        const clash = await RoutineMural.find({ agentIds: actor.agentId, nameKey: routineNameKey(input.nome) }).select({ _id: 1, name: 1 }).lean<MuralDoc[]>()
        const other = clash.find((doc) => String(doc._id) !== muralId)
        if (other) throw new DomainError(409, `Já existe o mural "${other.name}" com esse nome: escolha outro.`, "MURAL_NAME_TAKEN", { id: String(other._id) })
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
        const other = await findByName(actor.agentId, routineNameKey(input.nome))
        throw other ? new DomainError(409, `Já existe o mural "${other.name}" com esse nome: escolha outro.`, "MURAL_NAME_TAKEN", { id: String(other._id) }) : error
    }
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

export async function readMuralErrors(agentId: string, muralId: string, limit = 20) {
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
