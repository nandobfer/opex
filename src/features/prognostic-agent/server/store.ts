import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { PrognosticRun, type IPrognosticRun, type PrognosticResources } from "@/lib/db/models/Prognostic"
import { publishAppEvent } from "@/lib/pusher/channels"
import { ACTIVE_STATUSES, HEARTBEAT_STALE_MS, MAX_STEPS_LOG, PROGNOSTIC_AUDIT_ENTITY, PROGNOSTIC_RUN_EVENT, type RunStage, type RunStatus } from "../constants"
import { closeStages, enterStage } from "../logic/stages"
import type { PrognosticRunEvent, RunStepDto } from "../types"
import type { GrantScope } from "./collect"
import type { UsageDelta } from "./engines/types"
import type { ToolContext } from "./tools"

/**
 * Gravações de uma análise. Tudo que muda o resultado exige a análise ativa e a mesma ativação: é o que descarta a resposta que
 * chega depois do cancelamento, da interrupção ou de outra execução.
 */

type RunRef = Pick<IPrognosticRun, "_id" | "activationId">
const owned = ({ _id, activationId }: RunRef) => ({ _id, activationId, status: { $in: [...ACTIVE_STATUSES] } })

export const loadRun = (id: string) => PrognosticRun.findById(id).lean<IPrognosticRun | null>()

export async function publishRun({ _id, epicId, status, stage }: Pick<IPrognosticRun, "_id" | "epicId" | "status" | "stage">): Promise<void> {
    const event: PrognosticRunEvent = { id: String(_id), epicId, status, stage }
    await publishAppEvent(PROGNOSTIC_RUN_EVENT, { ...event })
}

/** Aplica a mudança se a análise ainda for desta ativação; devolve a versão gravada ou `null`. */
export async function patchRun(run: RunRef, set: Partial<IPrognosticRun>): Promise<IPrognosticRun | null> {
    return PrognosticRun.findOneAndUpdate(owned(run), { $set: set }, { returnDocument: "after" }).lean<IPrognosticRun | null>()
}

export async function startStage(run: RunRef, stage: RunStage, now = new Date()): Promise<IPrognosticRun | null> {
    const current = await PrognosticRun.findOne(owned(run)).select({ stages: 1 }).lean<Pick<IPrognosticRun, "stages"> | null>()
    if (!current) return null
    const saved = await patchRun(run, { status: stage, stage, stages: enterStage(current.stages, stage, now), heartbeatAt: now })
    if (saved) await publishRun(saved)
    return saved
}

export async function addStep(run: RunRef, stage: RunStage, kind: RunStepDto["kind"], label: string): Promise<void> {
    const step: RunStepDto = { at: new Date().toISOString(), stage, kind, label: label.slice(0, 300) }
    const saved = await PrognosticRun.findOneAndUpdate(owned(run), { $push: { steps: { $each: [step], $slice: -MAX_STEPS_LOG } } }, { returnDocument: "after" })
        .select({ epicId: 1, status: 1, stage: 1 })
        .lean<Pick<IPrognosticRun, "_id" | "epicId" | "status" | "stage"> | null>()
    if (saved) await publishRun(saved)
}

/** O consumo já aconteceu: é somado mesmo que a análise tenha acabado de ser cancelada. */
export async function addUsage({ _id, activationId }: RunRef, { reportedUsd, ...tokens }: UsageDelta): Promise<void> {
    const added = Object.fromEntries(Object.entries(tokens).map(([key, value]) => [`usage.${key}`, value]))
    await PrognosticRun.updateOne({ _id, activationId }, { $inc: { ...added, "usage.steps": 1, reportedUsd } })
}

/** Antes de enviar ao modelo: o provedor pode cobrar mesmo que a resposta nunca chegue. `false` = a análise não está mais ativa. */
export async function beginCall(run: RunRef): Promise<boolean> {
    return (await PrognosticRun.updateOne(owned(run), { $inc: { "calls.started": 1 } })).matchedCount > 0
}

export async function endCall({ _id, activationId }: RunRef): Promise<void> {
    await PrognosticRun.updateOne({ _id, activationId }, { $inc: { "calls.settled": 1 } })
}

/** Grava o recurso mesmo depois do fim, para a limpeza encontrá-lo; devolve se a análise continua ativa. */
export async function saveResources({ _id, activationId }: RunRef, patch: Partial<PrognosticResources>): Promise<boolean> {
    const set = Object.fromEntries(Object.entries(patch).map(([key, value]) => [`resources.${key}`, value]))
    const saved = await PrognosticRun.findOneAndUpdate({ _id, activationId }, { $set: set }, { returnDocument: "after" }).select({ status: 1 }).lean<Pick<IPrognosticRun, "status"> | null>()
    return saved !== null && (ACTIVE_STATUSES as readonly RunStatus[]).includes(saved.status)
}

/** `false` = a análise não é mais desta ativação. */
export async function beat(run: RunRef, now = new Date()): Promise<boolean> {
    return (await PrognosticRun.updateOne(owned(run), { $set: { heartbeatAt: now } })).matchedCount > 0
}

export async function countRead(run: RunRef, kind: "read" | "code"): Promise<number> {
    const saved = await PrognosticRun.findOneAndUpdate(owned(run), { $inc: { [`reads.${kind}`]: 1 } }, { returnDocument: "after" }).select({ reads: 1 }).lean<Pick<IPrognosticRun, "reads"> | null>()
    if (!saved) throw new DomainError(409, "Esta análise já terminou", "RUN_FINISHED")
    return saved.reads[kind]
}

export interface Finish {
    status: Exclude<RunStatus, (typeof ACTIVE_STATUSES)[number]>
    message: string | null
    /** Quem encerrou, quando não foi a própria execução. */
    actorId?: string
    /** Só encerra se o batimento estiver parado. */
    staleOnly?: boolean
    fields?: Partial<Pick<IPrognosticRun, "report" | "proposals" | "health">>
}

/** Encerra uma única vez, liberando a vaga. `null` = outro caminho já encerrou. */
export async function finishRun(run: RunRef, { status, message, actorId, staleOnly, fields }: Finish, now = new Date()): Promise<IPrognosticRun | null> {
    const filter = { ...owned(run), ...(staleOnly ? { heartbeatAt: { $lt: new Date(now.getTime() - HEARTBEAT_STALE_MS) } } : {}) }
    const current = await PrognosticRun.findOne(filter).select({ stages: 1 }).lean<Pick<IPrognosticRun, "stages"> | null>()
    if (!current) return null
    const good = status === "completed" || status === "no_evidence"
    const saved = await PrognosticRun.findOneAndUpdate(
        filter,
        { $set: { ...fields, status, message, finishedAt: now, stages: closeStages(current.stages, good ? "ok" : "error", now) }, $unset: { activeEpicId: 1, activeSlot: 1 } },
        { returnDocument: "after" },
    ).lean<IPrognosticRun | null>()
    if (!saved) return null
    await recordAudit({
        userId: actorId ?? "system",
        entidade: PROGNOSTIC_AUDIT_ENTITY,
        entidadeId: String(saved._id),
        acao: status === "cancelled" ? AcaoAuditoria.ABORTAR : AcaoAuditoria.ATUALIZAR,
        depois: { situacao: status, etapa: saved.stage, mensagem: message, achados: saved.report?.findings.length ?? 0, propostas: saved.proposals.length },
    })
    await publishRun(saved)
    return saved
}

/** Acesso às medições de uma análise: só os projetos das entregas, em produção, no período e no anterior. */
export function scopeOfRun({ _id, scope, window }: Pick<IPrognosticRun, "_id" | "scope" | "window">): GrantScope {
    const projects = [...new Set(scope.deliveries.flatMap(({ project }) => project?.id ?? []))]
    return { kind: "grant", id: String(_id), projects, environments: ["production"], from: new Date(window.previousFrom).getTime(), to: new Date(window.to).getTime() }
}

export function toolContextOf(run: IPrognosticRun, signal?: AbortSignal): ToolContext {
    return {
        runId: String(run._id),
        epicId: run.epicId,
        scope: scopeOfRun(run),
        deliveries: run.scope.deliveries,
        checks: run.checks,
        readCode: run.config.settings.readCode,
        signal,
        onStep: (label, kind) => addStep(run, run.stage, kind, label),
        countRead: (kind) => countRead(run, kind),
    }
}
