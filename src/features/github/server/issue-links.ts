import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { dbConnect } from "@/lib/db"
import { GithubIssueLink, type IGithubIssueLink } from "@/lib/db/models/Github"
import { logger } from "@/lib/logger"
import type { TaskIssueRef } from "@/features/tasks/types"

/**
 * Vínculo issue ↔ tarefa dO Opex: botão "Abrir issue" e dedupe da sincronização. A coluna da tarefa
 * é sempre gerida por você (sem transições automáticas). Somente servidor.
 */

const toRef = (link: IGithubIssueLink): TaskIssueRef => ({ url: link.url, repo: link.repo, number: link.number, state: link.issueState, notice: link.notice ?? null })

/** Issues vinculadas às tarefas informadas (id da tarefa → issue). */
export async function issueRefsFor(taskIds: readonly string[]): Promise<Map<string, TaskIssueRef>> {
    if (taskIds.length === 0) return new Map()
    try {
        await dbConnect()
        const links = await GithubIssueLink.find({ taskId: { $in: [...taskIds] } }).lean()
        return new Map(links.map((link) => [link.taskId, toRef(link)]))
    } catch (error) {
        logger.warn({ err: error }, "[github] Vínculos de issues indisponíveis")
        return new Map()
    }
}

export async function findIssueLink(repo: string, number: number): Promise<IGithubIssueLink | null> {
    await dbConnect()
    return GithubIssueLink.findOne({ repo, number }).lean()
}

/** Vínculo de uma tarefa (se houver). */
export async function findIssueLinkByTaskId(taskId: string): Promise<IGithubIssueLink | null> {
    await dbConnect()
    return GithubIssueLink.findOne({ taskId }).lean()
}

export interface NewIssueLink {
    repo: string
    number: number
    url: string
    taskId: string
    taskCode: string
    state: "open" | "closed"
    stateReason: string | null
    /** `updated_at` da issue no momento do vínculo (marca d'água do last-write-wins). */
    issueUpdatedAt?: Date | null
    origin?: "opex" | "github"
}

export async function createIssueLink(input: NewIssueLink): Promise<void> {
    await dbConnect()
    await GithubIssueLink.create({
        ...input,
        issueState: input.state,
        issueStateReason: input.stateReason,
        notice: null,
        issueUpdatedAt: input.issueUpdatedAt ?? null,
        lastOrigin: input.origin ?? "opex",
    })
}

/** Reserva sem conclusão depois disto é de um processo interrompido: outro importador pode assumir. */
export const ISSUE_RESERVATION_STALE_MS = 2 * 60_000

const isStale = (reservedAt: Date) => new Date(reservedAt).getTime() <= Date.now() - ISSUE_RESERVATION_STALE_MS

export interface IssueReservation {
    /** Tarefa da issue (a reservada para quem importa ou a que já existe). */
    taskId: string
    /** `mine`: importe agora; `pending`: outro importador está nela; `linked`: já tem tarefa. */
    status: "mine" | "pending" | "linked"
    /** Identifica esta aquisição (`mine`): quem perde a reserva não mexe na de quem a assumiu. */
    token: string
}

/**
 * Reserva a issue para importação **antes** de a tarefa existir. O índice único (repositório + número) deixa um só
 * importador passar, e a reserva abandonada ou devolvida é assumida com o mesmo id de tarefa: mesmo que o importador
 * anterior volte, os dois gravariam a mesma tarefa, e a segunda gravação é recusada.
 */
export async function reserveIssueLink(input: Omit<NewIssueLink, "taskId" | "taskCode">): Promise<IssueReservation> {
    await dbConnect()
    const taskId = new Types.ObjectId().toHexString()
    const token = randomUUID()
    const { state, stateReason, origin, ...fields } = input
    try {
        await GithubIssueLink.create({ ...fields, taskId, taskCode: null, issueState: state, issueStateReason: stateReason, notice: null, issueUpdatedAt: input.issueUpdatedAt ?? null, lastOrigin: origin ?? "opex", reservedAt: new Date(), reservedBy: token })
        return { taskId, status: "mine", token }
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error
    }
    const link = await findIssueLink(input.repo, input.number)
    // Desfeita entre a gravação recusada e a leitura: a próxima tentativa começa do zero.
    if (!link) return { taskId: "", status: "pending", token }
    if (!link.reservedAt) return { taskId: link.taskId, status: "linked", token }
    if (link.reservedBy && !isStale(link.reservedAt)) return { taskId: link.taskId, status: "pending", token }
    const taken = await GithubIssueLink.updateOne({ repo: input.repo, number: input.number, taskId: link.taskId, reservedAt: link.reservedAt, reservedBy: link.reservedBy ?? null }, { $set: { reservedAt: new Date(), reservedBy: token, contested: true } })
    return { taskId: link.taskId, status: taken.matchedCount ? "mine" : "pending", token }
}

/** Renova a reserva imediatamente antes de gravar a tarefa. `false`: outro importador a assumiu. */
export async function renewIssueReservation(repo: string, number: number, token: string): Promise<boolean> {
    return (await GithubIssueLink.updateOne({ repo, number, reservedBy: token }, { $set: { reservedAt: new Date() } })).matchedCount > 0
}

/** Conclui o vínculo. `false`: a reserva já não é desta aquisição. */
export async function completeIssueReservation(repo: string, number: number, token: string, taskCode: string): Promise<boolean> {
    return (await GithubIssueLink.updateOne({ repo, number, reservedBy: token }, { $set: { taskCode, reservedAt: null, reservedBy: null } })).matchedCount > 0
}

/**
 * Devolve a própria reserva quando a importação falha sem criar a tarefa. O id reservado é mantido para a próxima tentativa.
 * Só some a reserva **recusada** por uma regra (nada chegou a ser gravado) que nunca passou por outro importador.
 */
export async function releaseIssueReservation(repo: string, number: number, token: string, refused: boolean): Promise<void> {
    if (refused && (await GithubIssueLink.deleteOne({ repo, number, reservedBy: token, contested: { $ne: true } })).deletedCount) return
    await GithubIssueLink.updateOne({ repo, number, reservedBy: token }, { $set: { reservedBy: null } })
}

/** Issues do repositório cuja importação foi interrompida no meio (a devolvida espera quem a pediu tentar de novo). */
export async function abandonedReservations(repo: string): Promise<number[]> {
    const links = await GithubIssueLink.find({ repo, reservedBy: { $ne: null }, reservedAt: { $lte: new Date(Date.now() - ISSUE_RESERVATION_STALE_MS) } }).lean()
    return links.map((link) => link.number)
}

/** Atualiza a marca d'água (e o estado/aviso) do vínculo após um push/pull. */
export interface IssueWatermark {
    issueUpdatedAt: Date | null
    issueState: "open" | "closed"
    issueStateReason: string | null
    notice: string | null
    origin: "opex" | "github"
}

export async function recordIssueWatermark(repo: string, number: number, watermark: IssueWatermark): Promise<void> {
    await dbConnect()
    await GithubIssueLink.updateOne(
        { repo, number },
        {
            $set: {
                issueUpdatedAt: watermark.issueUpdatedAt,
                issueState: watermark.issueState,
                issueStateReason: watermark.issueStateReason,
                notice: watermark.notice,
                lastOrigin: watermark.origin,
            },
        },
    )
}

/** Atualiza o estado da issue (aberta/fechada). Devolve `true` se mudou. */
export async function updateIssueState(repo: string, number: number, state: "open" | "closed", stateReason: string | null): Promise<boolean> {
    await dbConnect()
    const link = await GithubIssueLink.findOne({ repo, number }).lean()
    if (!link) return false
    if (link.issueState === state && (link.issueStateReason ?? null) === stateReason) return false
    await GithubIssueLink.updateOne(
        { repo, number },
        { $set: { issueState: state, issueStateReason: stateReason, notice: state === "closed" ? "Issue fechada" : null } },
    )
    return true
}

/** Guarda num aviso a falha de uma sincronização (o card mostra "Abrir issue" com a dica). */
export async function setIssueNotice(repo: string, number: number, notice: string | null): Promise<void> {
    await dbConnect()
    await GithubIssueLink.updateOne({ repo, number }, { $set: { notice } })
}
