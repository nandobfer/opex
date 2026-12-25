import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { PrognosticProposal, PrognosticRun, type IPrognosticProposal, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { MIN_SAMPLE_COMPARE } from "@/features/observability/constants"
import type { LocalUser } from "@/lib/local-user"
import { loggerFor } from "@/lib/logger"
import { currentRelease, releaseLabel } from "@/lib/telemetry/release"
import { DAY_MS, isActiveStatus, isAutomatic, MAX_ACTIVE_RUNS, PROGNOSTIC_AUDIT_ENTITY, RUN_TRIGGER_LABELS, type ConfigSource } from "../constants"
import { expiredState } from "../format"
import { firstStages } from "../logic/stages"
import type { ListRunsInput, PrognosticSettings, StartRunData } from "../schemas"
import type { EpicRefDto, ProposalDto, RunDetailDto, RunListDto, RunSummaryDto, RunTriggerDto, UsageDto } from "../types"
import { repeatedFingerprint } from "../logic/proposals"
import { StopError } from "./engines/types"
import { listFacts } from "./fact-store"
import { planRun } from "./plan"
import { createdTasks, proposalState } from "./proposals"
import { emptyResources } from "./resources"
import { abortLocalRun, launchRun } from "./runner"
import { epicRefs, loadEpicRef } from "./scope"
import { settingsForRun } from "./settings"
import { MAX_AUTOMATIC_RUNS } from "../monitor/constants"
import { finishRun, loadRun, publishRun } from "./store"
import { interruptStale, settleRun } from "./sweep"
import { errorForLog } from "./log"

/** Disparo, cancelamento, nova tentativa e leitura das análises. */

const log = loggerFor({ feature: "prognostic-agent" })
const PAGE_SIZE = 20
const ZERO_USAGE: UsageDto = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0, totalTokens: 0, steps: 0 }

const notFound = () => new DomainError(404, "Análise não encontrada", "RUN_NOT_FOUND")
const iso = (date: Date) => new Date(date).toISOString()
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export interface StartedRun {
    id: string
    /** `false` = o pedido repetido encontrou a análise já criada. */
    created: boolean
}

interface Launch extends Pick<StartRunData, "key" | "epicId" | "taskIds" | "period" | "from" | "to"> {
    chosen: { source: ConfigSource; settings: PrognosticSettings }
    retryOf: string | null
    trigger?: RunTriggerDto
    /** Última conferência antes de criar a análise; lança para desistir. */
    confirm?: () => Promise<void>
}

const MANUAL: RunTriggerDto = { kind: "manual", minSample: MIN_SAMPLE_COMPARE }

const byKey = async (key: string): Promise<StartedRun | null> => {
    const found = await PrognosticRun.findOne({ key }).select({ _id: 1 }).lean<Pick<IPrognosticRun, "_id"> | null>()
    return found ? { id: String(found._id), created: false } : null
}

const retryOfRun = (id: string) => PrognosticRun.findOne({ retryOf: id }).select({ _id: 1 }).lean<Pick<IPrognosticRun, "_id"> | null>()
/** A análise tem uma só nova tentativa: quem pede de novo recebe a que já existe. */
const byRetry = async (id: string): Promise<StartedRun | null> => {
    const found = await retryOfRun(id)
    return found ? { id: String(found._id), created: false } : null
}

/** Os índices únicos decidem a corrida: chave do clique, nova tentativa, épico já em análise e vagas simultâneas. */
async function insertRun(fields: Omit<IPrognosticRun, "_id">): Promise<{ run: IPrognosticRun } | { repeated: StartedRun }> {
    // A rotina disputa só a última vaga: as demais ficam livres para o clique do dono.
    const first = isAutomatic(fields.trigger?.kind ?? "manual") ? MAX_ACTIVE_RUNS - MAX_AUTOMATIC_RUNS : 0
    for (let slot = first; slot < MAX_ACTIVE_RUNS; slot++) {
        try {
            const run = await PrognosticRun.create({ ...fields, activeSlot: slot })
            return { run: run.toObject() as IPrognosticRun }
        } catch (error) {
            if ((error as { code?: number } | null)?.code !== 11000) throw error
            const repeated = (await byKey(fields.key)) ?? (fields.retryOf ? await byRetry(fields.retryOf) : null)
            if (repeated) return { repeated }
            const active = await PrognosticRun.findOne({ activeEpicId: fields.epicId }).select({ _id: 1 }).lean<Pick<IPrognosticRun, "_id"> | null>()
            if (active) throw new DomainError(409, "Este épico já tem uma análise em andamento", "RUN_ACTIVE", { runId: String(active._id) })
        }
    }
    throw new DomainError(409, `Já há ${MAX_ACTIVE_RUNS} análises em andamento. Espere uma terminar ou cancele uma delas`, "RUNS_FULL")
}

async function launch({ chosen, retryOf, trigger = MANUAL, confirm, ...input }: Launch, user: LocalUser): Promise<StartedRun> {
    const plan = await planRun(input, chosen)
    await confirm?.()
    const now = new Date()
    const activationId = randomUUID()
    const inserted = await insertRun({
        key: input.key,
        epicId: input.epicId,
        activeEpicId: input.epicId,
        status: "collecting",
        stage: "collecting",
        message: null,
        author: { id: user.id, name: user.name },
        appVersion: releaseLabel(currentRelease()) ?? "",
        trigger,
        scope: { whole: plan.whole, deliveries: plan.deliveries, excluded: plan.excluded },
        window: { from: new Date(plan.window.from), to: new Date(plan.window.to), previousFrom: new Date(plan.window.previousFrom) },
        config: plan.config,
        consumption: plan.consumption,
        stages: firstStages(now),
        steps: [],
        checks: [],
        report: null,
        proposals: [],
        health: [],
        usage: ZERO_USAGE,
        reportedUsd: 0,
        cost: { tableUsd: null, effectiveUsd: null, estimatedUsd: null, note: null },
        reads: { read: 0, code: 0 },
        calls: { started: 0, settled: 0 },
        retryOf,
        activationId,
        heartbeatAt: now,
        resources: emptyResources(),
        applied: false,
        createdAt: now,
        startedAt: now,
        finishedAt: null,
    })
    if ("repeated" in inserted) return inserted.repeated
    const { run } = inserted
    const id = String(run._id)
    await recordAudit({
        userId: user.id,
        entidade: PROGNOSTIC_AUDIT_ENTITY,
        entidadeId: id,
        acao: AcaoAuditoria.EXECUTAR,
        depois: { epico: input.epicId, entregas: plan.deliveries.map(({ code }) => code), de: iso(run.window.from), ate: iso(run.window.to), motor: chosen.settings.engine, modelo: plan.config.model, origem: chosen.source, limites: chosen.settings.limits, disparo: RUN_TRIGGER_LABELS[trigger.kind], tentativaDe: retryOf },
    })
    await publishRun(run)
    launchRun(id, activationId)
    return { id, created: true }
}

export async function startRun({ settings, ...input }: StartRunData, user: LocalUser): Promise<StartedRun> {
    await dbConnect()
    const repeated = await byKey(input.key)
    if (repeated) return repeated
    await loadEpicRef(input.epicId)
    await interruptStale()
    return launch({ ...input, chosen: await settingsForRun(input.epicId, settings), retryOf: null }, user)
}

/** Análise pedida pela rotina do acompanhamento, já com cobrança, orçamento e dados conferidos. */
export async function startAutomaticRun(input: Omit<Launch, "taskIds" | "chosen"> & { trigger: RunTriggerDto }, user: LocalUser): Promise<StartedRun> {
    await dbConnect()
    const repeated = (await byKey(input.key)) ?? (input.retryOf ? await byRetry(input.retryOf) : null)
    if (repeated) return repeated
    await interruptStale()
    return launch({ ...input, taskIds: [], chosen: await settingsForRun(input.epicId) }, user)
}

const RETRYABLE = ["failed", "cancelled", "interrupted", "no_evidence"]

/** Mesmo recorte, período e configuração da análise original, com as condições conferidas de novo. */
export async function retryRun(id: string, key: string, user: LocalUser): Promise<StartedRun> {
    await dbConnect()
    const repeated = await byKey(key)
    if (repeated) return repeated
    await interruptStale()
    const run = await loadRun(id)
    if (!run) throw notFound()
    if (!RETRYABLE.includes(run.status)) throw new DomainError(409, "Só uma análise que não chegou a um resultado pode ser tentada de novo", "NOT_RETRYABLE")
    const next = await byRetry(id)
    if (next) return next
    const { source, settings } = run.config
    const taskIds = run.scope.whole ? [] : run.scope.deliveries.map(({ taskId }) => taskId)
    return launch({ key, epicId: run.epicId, taskIds, from: iso(run.window.from), to: iso(run.window.to), chosen: { source, settings }, retryOf: id }, user)
}

export async function cancelRun(id: string, user: LocalUser): Promise<RunDetailDto> {
    await dbConnect()
    const run = await loadRun(id)
    if (!run) throw notFound()
    if (isActiveStatus(run.status)) {
        // Primeiro o banco: a partir daqui nenhum resultado desta execução é aceito.
        const cancelled = await finishRun(run, { status: "cancelled", message: `Cancelada por ${user.name}.`, actorId: user.id })
        const local = abortLocalRun(id, new StopError("cancelled", "Análise cancelada."))
        // A execução deste processo limpa ao sair; a de outro, ou que já caiu, é limpa daqui.
        if (cancelled && !local) void settleRun(id).catch((error: unknown) => log.error({ ...errorForLog(error), runId: id }, "[prognostic] falha ao limpar a análise cancelada"))
    }
    return getRun(id)
}

function toSummary(run: IPrognosticRun, epic: EpicRefDto): RunSummaryDto {
    const finished = run.status === "completed"
    return {
        id: String(run._id),
        epic,
        status: run.status,
        stage: run.stage,
        message: run.message,
        engine: run.config.settings.engine,
        model: run.config.model,
        window: { from: iso(run.window.from), to: iso(run.window.to) },
        deliveries: run.scope.deliveries.length,
        findings: finished ? (run.report?.findings.length ?? 0) : null,
        proposals: finished ? run.proposals.length : null,
        usage: run.usage,
        cost: run.cost,
        author: run.author.name,
        createdAt: iso(run.createdAt),
        startedAt: iso(run.startedAt),
        finishedAt: run.finishedAt ? iso(run.finishedAt) : null,
        retryOf: run.retryOf,
        trigger: run.trigger?.kind ?? "manual",
    }
}

const missingEpic = (id: string): EpicRefDto => ({ id, code: "—", title: "Épico removido", color: "", icon: "layers" as EpicRefDto["icon"], status: "archived" })

/** Propostas como esta análise as escreveu, com os achados dela; situação e primeira aparição vêm da coleção. */
async function proposalsOf(run: IPrognosticRun, saved: readonly IPrognosticProposal[]): Promise<ProposalDto[]> {
    const tasks = await createdTasks(saved)
    const known = new Map(saved.map((proposal) => [proposal.fingerprint, proposal]))
    return run.proposals.map((draft) => {
        // A sugestão pode ter sido reconhecida como a mesma de antes, com outro título.
        const proposal = known.get(repeatedFingerprint(draft.fingerprint, String(run._id))) ?? known.get(draft.fingerprint) ?? saved.find(({ signalKey, seenIn }) => draft.signalKey && signalKey === draft.signalKey && seenIn.includes(String(run._id)))
        // Ainda não aplicada à coleção: sem versão, não há o que decidir.
        const state = proposal ? proposalState(proposal, tasks) : { id: draft.fingerprint, status: "open" as const, seenIn: [], createdAt: iso(run.finishedAt ?? run.createdAt), version: "", edited: null, decision: null, operationKey: null, task: null }
        return { ...draft, ...state, brief: draft.brief ?? null, epicId: run.epicId, runId: proposal?.runId ?? String(run._id) }
    })
}

/** Dia do calendário de São Paulo. */
const dayStart = (day: string) => new Date(`${day}T00:00:00-03:00`)

export async function listRuns({ epicId, statuses, engines, from, to, q, page }: ListRunsInput): Promise<RunListDto> {
    await dbConnect()
    await interruptStale()
    const filter: Record<string, unknown> = {}
    if (epicId) filter.epicId = epicId
    if (statuses.length) filter.status = { $in: statuses }
    if (engines.length) filter["config.settings.engine"] = { $in: engines }
    if (from || to) filter.createdAt = { ...(from ? { $gte: dayStart(from) } : {}), ...(to ? { $lt: new Date(dayStart(to).getTime() + DAY_MS) } : {}) }
    if (q) {
        const pattern = { $regex: escapeRegex(q), $options: "i" }
        const roots = await DevTask.find({ kind: "epic", $or: [{ code: pattern }, { title: pattern }] }).select({ _id: 1 }).limit(200).lean()
        filter.$or = [{ epicId: { $in: roots.map(({ _id }) => String(_id)) } }, { "config.model": pattern }, { "scope.deliveries.code": pattern }]
    }
    const [runs, total] = await Promise.all([
        PrognosticRun.find(filter)
            .select({ checks: 0, steps: 0, health: 0, baseline: 0, comparisons: 0 })
            .sort({ createdAt: -1 })
            .skip((page - 1) * PAGE_SIZE)
            .limit(PAGE_SIZE)
            .lean<IPrognosticRun[]>(),
        PrognosticRun.countDocuments(filter),
    ])
    const epics = await epicRefs(runs.map((run) => run.epicId))
    return { items: runs.map((run) => toSummary(run, epics.get(run.epicId) ?? missingEpic(run.epicId))), total, page, pageSize: PAGE_SIZE }
}

export async function getRun(id: string): Promise<RunDetailDto> {
    await dbConnect()
    await interruptStale()
    const run = await loadRun(id)
    if (!run) throw notFound()
    const [epics, facts, proposals, retried] = await Promise.all([
        epicRefs([run.epicId]),
        listFacts(id),
        PrognosticProposal.find({ epicId: run.epicId, $or: [{ fingerprint: { $in: run.proposals.map(({ fingerprint }) => fingerprint) } }, { seenIn: id }, { runId: id }] }).lean<IPrognosticProposal[]>(),
        retryOfRun(id),
    ])
    const { source, settings, provider, providerLabel, model, modelLabel, variant } = run.config
    const now = Date.now()
    return {
        ...toSummary(run, epics.get(run.epicId) ?? missingEpic(run.epicId)),
        appVersion: run.appVersion,
        scope: run.scope,
        previousFrom: iso(run.window.previousFrom),
        config: { source, settings, provider, providerLabel, model, modelLabel, variant },
        consumption: run.consumption,
        stages: run.stages.map(({ id: stage, startedAt, finishedAt, outcome }) => ({ id: stage, startedAt: startedAt ? iso(startedAt) : null, finishedAt: finishedAt ? iso(finishedAt) : null, outcome })),
        steps: run.steps,
        checks: run.checks,
        report: run.report,
        facts,
        proposalsList: await proposalsOf(run, proposals),
        health: run.health,
        comparisons: run.comparisons ?? [],
        failedStage: run.stages.find(({ outcome }) => outcome === "error")?.id ?? null,
        retriedBy: retried ? String(retried._id) : null,
        canCancel: isActiveStatus(run.status),
        canRetry: RETRYABLE.includes(run.status) && !retried,
        expiredFacts: Object.fromEntries(
            facts.flatMap((fact) => {
                const state = expiredState(fact, now)
                return state ? [[fact.id, state] as const] : []
            }),
        ),
    }
}
