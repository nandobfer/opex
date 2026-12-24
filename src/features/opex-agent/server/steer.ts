import { Types } from "mongoose"
import type { AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { DomainError } from "@/lib/api/route"
import { OpexMessage, OpexSession, type IOpexFileRef, type IOpexMessage, type IOpexMessageSteer } from "@/lib/db/models/Opex"
import { isPermanentHttpStatus } from "@/lib/http-status"
import { isPreviewInstance } from "@/lib/instance"
import { loggerFor } from "@/lib/logger"
import type { OpexFilesSettings } from "../schemas"
import type { OpexMessageDto, OpexPart } from "../types"
import { claimOpexFiles, fileMarkers, releaseOpexFiles } from "./files"
import { isTurnActive, isTurnStarting, liveMessageOf, publishLine, pushSteer } from "./hub"
import { opexDb, publishSessionUpdated, toFileDto, toMessageDto } from "./sessions"

/**
 * Mensagens enviadas durante a execução (steer, OPE-280), comuns ao Agente Opex e ao Agente Maddox — SOMENTE
 * servidor. A mensagem é gravada (`pending`) antes de ser repassada ao turno, então nunca se perde: entregue, faz parte
 * da resposta em andamento; não entregue até o fim do turno, abre o turno seguinte (uma vez, na ordem do envio). As
 * funções que iniciam ou aceitam rodam dentro de `withSessionLock`.
 */

const log = loggerFor({ module: "opex-agent", feature: "steer" })

/** Folga antes de o agendador retomar uma mensagem pendente (o próprio envio ou o fim do turno cuidam das recentes). */
export const STEER_RECOVERY_AGE_MS = 30_000

/** Turnos que podem ser **recusados** antes de o modelo receber a mensagem; depois disso o motivo fica nela. */
export const STEER_OPENING_ATTEMPTS = 3

/** Falha temporária: a mensagem nunca sai da recuperação, e o intervalo dobra a cada turno que falha, até o teto. */
export const STEER_RETRY_BASE_MS = 30_000
export const STEER_RETRY_MAX_MS = 60 * 60_000

export const steerRetryDelay = (attempts: number): number => Math.min(STEER_RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1), STEER_RETRY_MAX_MS)

/** Parar no turno que abriu com a mensagem: ele não volta sozinho, e a mensagem vai junto da próxima enviada. */
const STOPPED_BEFORE_READING = "O turno foi parado antes de o agente ler esta mensagem: ela vai junto da próxima que você enviar"

export type SteerDoc = IOpexMessage & { _id: Types.ObjectId; steer: IOpexMessageSteer }

export interface ChatMessageInput {
    text: string
    fileIds?: string[]
    clientId?: string
}

/** Conteúdo da mensagem no formato da AI SDK, com os arquivos como marcadores `opex-file`. */
export function userModelContent(text: string, files: readonly IOpexFileRef[]): unknown {
    return files.length ? [...(text ? [{ type: "text", text }] : []), ...fileMarkers(files)] : text
}

/** Texto do pedido com os nomes dos arquivos (foco das memórias e subagente de título). */
export function userTextWithFiles(text: string, files: readonly Pick<IOpexFileRef, "name">[]): string {
    return files.length ? `${text}${text ? "\n" : ""}(arquivos: ${files.map((file) => file.name).join(", ")})` : text
}

/** Mensagem já gravada com a mesma chave de envio (a resposta HTTP do primeiro envio se perdeu). */
export async function findSentMessage(sessionId: string, clientId: string | undefined): Promise<OpexMessageDto | null> {
    if (!clientId) return null
    const doc = await OpexMessage.findOne({ sessionId: new Types.ObjectId(sessionId), clientId }).lean<IOpexMessage & { _id: Types.ObjectId }>()
    return doc ? toMessageDto(doc) : null
}

/**
 * Grava a mensagem enviada com o turno em andamento e a repassa a ele. Falha: nada fica gravado e os arquivos voltam.
 * `hold`: só entra na fila, porque há mensagem anterior à espera; `turnId`: a resposta a que ela se segue, sem turno vivo;
 * `requeue`: as não respondidas que vão junto voltam à fila com esta. A lista vai na própria mensagem, então a gravação dela
 * decide tudo: recusada, elas continuam paradas; aceita, voltam mesmo que o banco falhe em seguida (`loadWaitingSteers`).
 */
export async function acceptSteer(sessionId: string, input: ChatMessageInput, limits: OpexFilesSettings, options: { hold?: boolean; turnId?: string; requeue?: readonly SteerDoc[] } = {}): Promise<OpexMessageDto> {
    const turnId = options.turnId ?? liveMessageOf(sessionId)?.id
    if (!turnId) throw new DomainError(409, "O turno acabou de terminar: envie de novo", "OPEX_SESSION_BUSY")
    const _id = new Types.ObjectId()
    const files = await claimOpexFiles(sessionId, _id, input.fileIds ?? [], limits)
    const requeue = (options.requeue ?? []).filter((item) => item.steer.state === "failed").map((item) => item._id.toString())
    let doc: IOpexMessage & { _id: Types.ObjectId }
    try {
        const session = await OpexSession.findOneAndUpdate({ _id: sessionId }, { $inc: { nextSeq: 1, messageCount: 1 }, $set: { lastMessageAt: new Date() } }, { new: false }).lean()
        if (!session) throw new DomainError(404, "Sessão não encontrada", "OPEX_SESSION_NOT_FOUND")
        const created = await OpexMessage.create({
            _id,
            sessionId: new Types.ObjectId(sessionId),
            seq: session.nextSeq,
            role: "user",
            kind: "message",
            text: input.text,
            files,
            parts: [],
            modelMessages: JSON.stringify([{ role: "user", content: userModelContent(input.text, files) }]),
            status: "complete",
            steer: { turnId, state: "pending", origin: isPreviewInstance() ? "preview" : "app", ...(requeue.length ? { requeue } : {}) },
            ...(input.clientId ? { clientId: input.clientId } : {}),
        })
        doc = created.toObject() as IOpexMessage & { _id: Types.ObjectId }
    } catch (error) {
        if (files.length) await releaseOpexFiles(_id).catch((releaseError: unknown) => log.warn({ err: releaseError, sessionId }, "[opex] falha ao devolver os arquivos da mensagem recusada"))
        throw error
    }
    if (requeue.length) await requeueFailedSteers([doc as SteerDoc]).catch((error: unknown) => log.warn({ err: error, sessionId }, "[opex] as mensagens não respondidas voltam à fila na próxima leitura dela"))
    const id = _id.toString()
    publishLine(sessionId, { type: "steer", id, clientId: input.clientId ?? null, text: input.text, files: files.map(toFileDto) })
    if (!options.hold) pushSteer(sessionId, { id, text: input.text, files, content: userModelContent(input.text, files) })
    await publishSessionUpdated(sessionId)
    return toMessageDto(doc)
}

/** Item da caixa de entrada do OpenCode que leva a mensagem (Agente Maddox), gravado antes do envio; `null` = não está lá. */
export async function setSteerInbox(id: string, inboxId: string | null): Promise<void> {
    await OpexMessage.updateOne({ _id: id }, { $set: { "steer.inboxId": inboxId } })
}

/** O mesmo para as mensagens que vão juntas no pedido de abertura do turno: um item só leva todas. */
export async function setSteersInbox(ids: readonly string[], inboxId: string): Promise<void> {
    if (ids.length) await OpexMessage.updateMany({ _id: { $in: ids } }, { $set: { "steer.inboxId": inboxId } })
}

/** O modelo recebeu a mensagem: ela passa a fazer parte da resposta em andamento. */
export async function markSteerDelivered(sessionId: string, id: string): Promise<void> {
    publishLine(sessionId, { type: "steer-state", id, state: "delivered" })
    await OpexMessage.updateOne({ _id: id, "steer.state": "pending" }, { $set: { "steer.state": "delivered" } }).catch((error: unknown) => log.error({ err: error, sessionId, messageId: id }, "[opex] falha ao marcar a mensagem como entregue"))
}

/** Fim do turno: confere no banco as entregas exibidas na resposta (a marcação na hora da entrega pode ter falhado). */
export async function settleDeliveredSteers(parts: readonly OpexPart[]): Promise<void> {
    const ids = parts.flatMap((part) => (part.type === "steer" && part.state === "delivered" ? [part.id] : []))
    if (ids.length) await OpexMessage.updateMany({ _id: { $in: ids }, "steer.state": "pending" }, { $set: { "steer.state": "delivered" } })
}

/**
 * Mensagens da sessão que nenhum turno respondeu, na ordem do envio (`failed` só ao abrir um turno pedido pela pessoa).
 * Conclui antes a volta à fila que uma mensagem aceita deixou pela metade: sem isso, ela passaria à frente das anteriores.
 */
export async function loadWaitingSteers(sessionId: string, options: { failed?: boolean } = {}): Promise<SteerDoc[]> {
    const load = () =>
        OpexMessage.find({ sessionId: new Types.ObjectId(sessionId), "steer.state": options.failed ? { $in: ["pending", "failed"] } : "pending" })
            .sort({ seq: 1 })
            .lean<SteerDoc[]>()
    const docs = await load()
    const carriers = docs.filter((doc) => doc.steer.requeue?.length)
    if (!carriers.length) return docs
    await requeueFailedSteers(carriers)
    return load()
}

/** Há mensagem à espera que não é do turno em andamento (nem enviada durante ele, nem uma das que o abriram)? */
export async function hasEarlierWaiting(sessionId: string): Promise<boolean> {
    const turnId = liveMessageOf(sessionId)?.id
    return (await loadWaitingSteers(sessionId)).some((doc) => doc.steer.turnId !== turnId && doc.steer.absorbedBy !== turnId)
}

/**
 * As não respondidas listadas nas mensagens aceitas voltam à fila. A lista só é apagada depois: repetir após uma falha dá no
 * mesmo, e uma que pare de novo mais tarde não volta sozinha.
 */
async function requeueFailedSteers(carriers: readonly SteerDoc[]): Promise<void> {
    const ids = carriers.flatMap((doc) => doc.steer.requeue ?? [])
    await OpexMessage.updateMany({ _id: { $in: ids }, "steer.state": "failed" }, { $set: { "steer.state": "pending", "steer.error": null, "steer.retryAt": null } })
    await OpexMessage.updateMany({ _id: { $in: carriers.map((doc) => doc._id) } }, { $set: { "steer.requeue": null } })
}

/**
 * As mensagens abrem o turno `turnId`. Continuam `pending` (com o item da caixa de entrada) até o modelo receber o pedido:
 * se o processo cair na preparação, o agendador ainda as encontra.
 */
export async function reserveSteers(docs: readonly Pick<SteerDoc, "_id">[], turnId: string): Promise<void> {
    if (!docs.length) return
    await OpexMessage.updateMany({ _id: { $in: docs.map((doc) => doc._id) } }, { $set: { "steer.state": "pending", "steer.absorbedBy": turnId, "steer.error": null, "steer.retryAt": null } })
}

const reservedBy = (sessionId: string, turnId: string) => ({ sessionId: new Types.ObjectId(sessionId), "steer.absorbedBy": turnId, "steer.state": "pending" as const })

/** O modelo recebeu o pedido do turno: as mensagens que o abriram viram mensagens comuns. */
export async function confirmReservedSteers(sessionId: string, turnId: string): Promise<void> {
    await OpexMessage.updateMany(reservedBy(sessionId, turnId), { $set: { "steer.state": "turn", "steer.inboxId": null } }).catch((error: unknown) =>
        log.error({ err: error, sessionId }, "[opex] falha ao confirmar as mensagens que abriram o turno"),
    )
}

/**
 * Prompt da resposta já gravada pelo turno que cada mensagem abriu por último (Agente Maddox): id da mensagem → id do prompt.
 * Vale só para aquela tentativa: ao abrir outro turno, `absorbedBy` muda e a resposta anterior deixa de contar.
 */
export async function loadAnsweredPrompts(docs: readonly SteerDoc[]): Promise<Map<string, string>> {
    const turnIds = [...new Set(docs.flatMap((doc) => (doc.steer.absorbedBy ? [doc.steer.absorbedBy] : [])))]
    if (!turnIds.length) return new Map()
    const replies = await OpexMessage.find({ _id: { $in: turnIds.map((id) => new Types.ObjectId(id)) }, role: "assistant" })
        .select({ openingPromptId: 1 })
        .lean<Pick<SteerDoc, "_id" | "openingPromptId">[]>()
    const prompts = new Map(replies.flatMap((reply) => (reply.openingPromptId ? [[reply._id.toString(), reply.openingPromptId] as const] : [])))
    return new Map(docs.flatMap((doc) => (prompts.has(doc.steer.absorbedBy ?? "") ? [[doc._id.toString(), prompts.get(doc.steer.absorbedBy!)!] as const] : [])))
}

/** A resposta gravada é mesmo destas mensagens: nada mais a responder. */
export async function confirmAnsweredSteers(docs: readonly Pick<SteerDoc, "_id">[]): Promise<void> {
    if (docs.length) await OpexMessage.updateMany({ _id: { $in: docs.map((doc) => doc._id) }, "steer.state": "pending" }, { $set: { "steer.state": "turn", "steer.inboxId": null } })
}

/** Como terminou a entrega das mensagens que abriram o turno. */
export interface SteerOpening {
    /** O modelo (ou o OpenCode) recebeu o pedido do turno. */
    accepted: boolean
    /** O turno foi parado pela pessoa antes disso. */
    stopped: boolean
    /** O acesso foi revogado antes disso (portal). */
    denied: string | null
    /** O pedido foi recusado por um motivo que não passa sozinho (credencial, modelo, pedido inválido). */
    permanent: boolean
    /** A resposta terminou completa, mas não deu para conferir se o OpenCode recebeu o pedido (Agente Maddox). */
    answered?: boolean
    error: string | null
}

/** Falha do turno que se repete igual a cada tentativa, pelo tipo ou status do erro. O resto pode ser passageiro. */
export function isPermanentOpeningError(error: unknown): boolean {
    // `RetryError` da AI SDK: o motivo é o da última tentativa.
    const cause = (error as { lastError?: unknown } | null)?.lastError ?? error
    if (cause instanceof DomainError) return cause.status < 500
    return isPermanentHttpStatus((cause as { statusCode?: unknown } | null)?.statusCode)
}

/**
 * Fim do turno que abriu com mensagens reservadas. Só a aceitação do pedido as tira da espera: gravar uma resposta de erro
 * não prova que o modelo as recebeu. Sem ela, voltam a esperar (com o item da caixa de entrada) e passam para depois da
 * resposta que falhou, na ordem do envio. Falha temporária é tentada até o serviço voltar, com intervalo crescente; a
 * recusa definitiva para em `STEER_OPENING_ATTEMPTS` turnos. Devolve se quem chama deve deixar a nova tentativa para o
 * agendador, em vez de abrir outro turno na hora.
 */
export async function settleReservedSteers(sessionId: string, turnId: string, opening: SteerOpening): Promise<boolean> {
    if (opening.accepted) {
        await confirmReservedSteers(sessionId, turnId)
        return false
    }
    if (opening.answered) {
        // Já respondidas, ao que tudo indica: ficam ligadas a esta resposta, e a próxima abertura só confere o prompt dela.
        return false
    }
    // As ligadas a outra resposta (à espera da conferência) ficam onde estão.
    const docs = (await loadWaitingSteers(sessionId)).filter((doc) => !doc.steer.absorbedBy || doc.steer.absorbedBy === turnId)
    const reserved = docs.filter((doc) => doc.steer.absorbedBy === turnId)
    if (!reserved.length) return false
    const session = await OpexSession.findOneAndUpdate({ _id: sessionId }, { $inc: { nextSeq: docs.length } }, { new: false }).lean()
    if (!session) return false
    // Parado com outra mensagem já enviada durante o turno: as duas abrem o próximo, na ordem.
    const joinsNext = opening.stopped && !opening.denied && docs.length > reserved.length
    const refused = opening.denied ?? (opening.stopped && !joinsNext ? STOPPED_BEFORE_READING : null)
    let retryLater = false
    for (const [index, doc] of docs.entries()) {
        const seq = session.nextSeq + index
        if (doc.steer.absorbedBy !== turnId) {
            // Enviada durante o turno: só anda junto, para continuar depois das que vieram antes dela.
            await OpexMessage.updateOne({ _id: doc._id }, { $set: { seq } })
            continue
        }
        const attempts = (doc.steer.attempts ?? 0) + (opening.stopped || opening.denied ? 0 : 1)
        const reason = refused ?? (opening.permanent && attempts >= STEER_OPENING_ATTEMPTS ? `O agente não conseguiu começar a responder: ${opening.error ?? "falha desconhecida"}` : null)
        const waits = !reason && !joinsNext
        if (waits) retryLater = true
        const retryAt = waits ? new Date(Date.now() + steerRetryDelay(attempts)) : null
        await OpexMessage.updateOne(
            { _id: doc._id, "steer.state": "pending" },
            { $set: { seq, "steer.absorbedBy": null, "steer.attempts": attempts, "steer.retryAt": retryAt, ...(reason ? { "steer.state": "failed", "steer.error": reason } : {}) } },
        )
    }
    return retryLater
}

const UNAVAILABLE_CODES: ReadonlySet<string> = new Set(["OPEX_UNAVAILABLE", "MADDOX_UNAVAILABLE"])

/**
 * O turno seguinte não abriu por uma falha passageira (banco, provedor ou OpenCode sem responder)? As mensagens seguem
 * pendentes. Agente desligado, sem modelo ou sem provedor configurado não se resolve sozinho.
 */
export async function isTransientOpeningFailure(error: unknown, agent: () => Promise<{ enabled: boolean; provider: AiProviderId | null; model: string | null }>): Promise<boolean> {
    if (!(error instanceof DomainError) || error.status >= 500) return true
    if (!UNAVAILABLE_CODES.has(error.code ?? "")) return false
    try {
        const { enabled, provider, model } = await agent()
        if (!enabled || !provider || !model) return false
        const { confirmAiProviderConnection } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/connection")
        // Ligado, com modelo e configurado: só a conexão explica a recusa (mesmo que já tenha voltado).
        return (await confirmAiProviderConnection(provider)).configured
    } catch {
        return true
    }
}

/** O turno seguinte não pôde começar: o motivo aparece na mensagem e nada fica tentando para sempre. */
export async function markSteersFailed(docs: readonly Pick<SteerDoc, "_id">[], reason: string): Promise<void> {
    if (!docs.length) return
    await OpexMessage.updateMany({ _id: { $in: docs.map((doc) => doc._id) }, "steer.state": "pending" }, { $set: { "steer.state": "failed", "steer.error": reason } })
}

/** Mensagem do histórico do modelo: fora as que ainda esperam e as que já estão dentro da resposta que as recebeu. */
export function inModelHistory(message: Pick<IOpexMessage, "steer">, replyIds: ReadonlySet<string>, currentTurnId?: string): boolean {
    const steer = message.steer
    if (!steer) return true
    // As que abrem o turno atual seguem `pending` até o modelo as receber.
    if (steer.state === "pending") return !!currentTurnId && steer.absorbedBy === currentTurnId
    if (steer.state === "failed") return false
    return steer.state !== "delivered" || !replyIds.has(steer.turnId)
}

/**
 * Tick do agendador: mensagens pendentes sem turno vivo (o servidor reiniciou, ou o banco falhou no fim do turno) abrem
 * o turno que faltou, respeitando o intervalo entre as tentativas que falharam (`steer.retryAt`). As aceitas numa prévia ficam com ela (o banco é o mesmo).
 */
export async function recoverPendingSteers(now: Date = new Date()): Promise<number> {
    await opexDb()
    const pending = await OpexMessage.find({ "steer.state": "pending", "steer.origin": "app", createdAt: { $lte: new Date(now.getTime() - STEER_RECOVERY_AGE_MS) }, $or: [{ "steer.retryAt": null }, { "steer.retryAt": { $lte: now } }] })
        .select({ sessionId: 1 })
        .limit(500)
        .lean<Pick<SteerDoc, "_id" | "sessionId">[]>()
    const sessions = [...new Set(pending.map((doc) => doc.sessionId.toString()))].filter((id) => !isTurnActive(id) && !isTurnStarting(id))
    let started = 0
    for (const sessionId of sessions) {
        try {
            const { resumePendingSteers } = await import("./runner")
            if (await resumePendingSteers(sessionId)) started += 1
        } catch (error) {
            log.warn({ err: error, sessionId }, "[opex] falha ao retomar as mensagens pendentes; nova tentativa no próximo tick")
        }
    }
    return started
}
