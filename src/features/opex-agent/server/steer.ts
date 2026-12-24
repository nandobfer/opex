import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { OpexMessage, OpexSession, type IOpexFileRef, type IOpexMessage, type IOpexMessageSteer } from "@/lib/db/models/Opex"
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

/** Grava a mensagem enviada com o turno em andamento e a repassa a ele. Falha: nada fica gravado e os arquivos voltam. */
export async function acceptSteer(sessionId: string, input: ChatMessageInput, limits: OpexFilesSettings): Promise<OpexMessageDto> {
    const turnId = liveMessageOf(sessionId)?.id
    if (!turnId) throw new DomainError(409, "O turno acabou de terminar: envie de novo", "OPEX_SESSION_BUSY")
    const _id = new Types.ObjectId()
    const files = await claimOpexFiles(sessionId, _id, input.fileIds ?? [], limits)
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
            steer: { turnId, state: "pending", origin: isPreviewInstance() ? "preview" : "app" },
            ...(input.clientId ? { clientId: input.clientId } : {}),
        })
        doc = created.toObject() as IOpexMessage & { _id: Types.ObjectId }
    } catch (error) {
        if (files.length) await releaseOpexFiles(_id).catch((releaseError: unknown) => log.warn({ err: releaseError, sessionId }, "[opex] falha ao devolver os arquivos da mensagem recusada"))
        throw error
    }
    const id = _id.toString()
    publishLine(sessionId, { type: "steer", id, clientId: input.clientId ?? null, text: input.text, files: files.map(toFileDto) })
    pushSteer(sessionId, { id, text: input.text, files, content: userModelContent(input.text, files) })
    await publishSessionUpdated(sessionId)
    return toMessageDto(doc)
}

/** Item da caixa de entrada do OpenCode que leva a mensagem (Agente Maddox), gravado antes do envio; `null` = não está lá. */
export async function setSteerInbox(id: string, inboxId: string | null): Promise<void> {
    await OpexMessage.updateOne({ _id: id }, { $set: { "steer.inboxId": inboxId } })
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

/** Mensagens da sessão que nenhum turno respondeu, na ordem do envio (`failed` só ao abrir um turno pedido pela pessoa). */
export async function loadWaitingSteers(sessionId: string, options: { failed?: boolean } = {}): Promise<SteerDoc[]> {
    return OpexMessage.find({ sessionId: new Types.ObjectId(sessionId), "steer.state": options.failed ? { $in: ["pending", "failed"] } : "pending" })
        .sort({ seq: 1 })
        .lean<SteerDoc[]>()
}

/**
 * As mensagens abrem o turno `turnId`. Continuam `pending` (com o item da caixa de entrada) até o modelo receber o pedido:
 * se o processo cair na preparação, o agendador ainda as encontra.
 */
export async function reserveSteers(docs: readonly Pick<SteerDoc, "_id">[], turnId: string): Promise<void> {
    if (!docs.length) return
    await OpexMessage.updateMany({ _id: { $in: docs.map((doc) => doc._id) } }, { $set: { "steer.state": "pending", "steer.absorbedBy": turnId, "steer.error": null } })
}

const reservedBy = (sessionId: string, turnId: string) => ({ sessionId: new Types.ObjectId(sessionId), "steer.absorbedBy": turnId, "steer.state": "pending" as const })

/** O modelo recebeu o pedido do turno (ou a resposta dele foi gravada): as mensagens que o abriram viram mensagens comuns. */
export async function confirmReservedSteers(sessionId: string, turnId: string): Promise<void> {
    await OpexMessage.updateMany(reservedBy(sessionId, turnId), { $set: { "steer.state": "turn", "steer.inboxId": null } }).catch((error: unknown) =>
        log.error({ err: error, sessionId }, "[opex] falha ao confirmar as mensagens que abriram o turno"),
    )
}

/** O turno terminou sem saber se as mensagens já estavam no OpenCode: voltam a esperar, com o item da caixa de entrada. */
export async function releaseReservedSteers(sessionId: string, turnId: string): Promise<void> {
    await OpexMessage.updateMany(reservedBy(sessionId, turnId), { $set: { "steer.absorbedBy": null } })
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
 * o turno que faltou. As aceitas numa prévia ficam com ela (o banco é o mesmo).
 */
export async function recoverPendingSteers(now: Date = new Date()): Promise<number> {
    await opexDb()
    const pending = await OpexMessage.find({ "steer.state": "pending", "steer.origin": "app", createdAt: { $lte: new Date(now.getTime() - STEER_RECOVERY_AGE_MS) } })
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
