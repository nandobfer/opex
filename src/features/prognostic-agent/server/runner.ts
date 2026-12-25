import { DomainError } from "@/lib/api/route"
import { PrognosticHealth, PrognosticProposal, PrognosticRun, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { loadNodeStates } from "@/features/epics/server/states"
import { taskKey } from "@/features/epics/keys"
import { DevTask } from "@/lib/db/models/DevTask"
import { loggerFor } from "@/lib/logger"
import { telemetry } from "@/lib/telemetry/server"
import { HEARTBEAT_MS, HEARTBEAT_STALE_MS, STAGE_LABELS, type RunStage } from "../constants"
import { timeLimitMessage, type Spent } from "../logic/budget"
import { decideHealth } from "../logic/health"
import { checkReport, isUnusable, type ReportCheck } from "../logic/report"
import { proposalSignal } from "../logic/signals"
import { buildInstructions, buildRepair, buildRequest, type DossierInput } from "../prompt"
import { collectEvidence } from "./collect"
import { StopError, type EngineSession } from "./engines/types"
import { addFacts, listFacts } from "./fact-store"
import { loadEpicScope, loadLineage, loadLinks, splitOwnership } from "./scope"
import { compareCorrections } from "./comparison"
import { addStep, addUsage, beat, beginCall, endCall, finishRun, loadRun, patchRun, saveResources, scopeOfRun, startStage, toolContextOf } from "./store"
import { refreshCost } from "./outcome"
import { settleRun } from "./sweep"
import { errorForLog } from "./log"

/**
 * Execução de uma análise, solta da requisição que a pediu: coleta sem IA, análise pelo motor escolhido e validação. O estado
 * fica no banco; aqui só vivem o relógio, o batimento e o sinal de cancelamento.
 */

const log = loggerFor({ feature: "prognostic-agent" })

/** As rotas ficam em bundles separados: o registro precisa ser o mesmo no processo inteiro. */
const store = globalThis as typeof globalThis & { __opexPrognosticRuns?: Map<string, AbortController> }
const live = () => (store.__opexPrognosticRuns ??= new Map())

/** Interrompe já a execução deste processo; em outro, o batimento percebe em até 15 segundos. */
export function abortLocalRun(runId: string, reason: StopError): boolean {
    const controller = live().get(runId)
    controller?.abort(reason)
    return controller !== undefined
}

const lost = () => new StopError("lost", "A análise não pertence mais a esta execução.")

async function loadDossier(run: IPrognosticRun): Promise<Omit<DossierInput, "facts">> {
    const taskIds = run.scope.deliveries.map(({ taskId }) => taskId)
    const [root, previous, health, proposals, tasks] = await Promise.all([
        DevTask.findById(run.epicId).select({ code: 1, title: 1 }).lean(),
        PrognosticRun.findOne({ epicId: run.epicId, status: "completed" }).sort({ createdAt: -1 }).select({ report: 1, finishedAt: 1 }).lean<Pick<IPrognosticRun, "report" | "finishedAt"> | null>(),
        PrognosticHealth.find({ epicId: run.epicId, taskId: { $in: taskIds } }).lean(),
        PrognosticProposal.find({ epicId: run.epicId }).sort({ createdAt: -1 }).limit(100).lean(),
        DevTask.find({ epicId: run.epicId, archived: { $ne: true }, _id: { $nin: taskIds } }).select({ code: 1, title: 1 }).lean(),
    ])
    const states = await loadNodeStates(tasks.map(({ _id }) => taskKey(String(_id))))
    const codes = new Map(run.scope.deliveries.map(({ taskId, code }) => [taskId, code]))
    return {
        epic: { code: root?.code ?? "Épico", title: root?.title ?? "" },
        window: { from: new Date(run.window.from).toISOString(), to: new Date(run.window.to).toISOString(), previousFrom: new Date(run.window.previousFrom).toISOString() },
        deliveries: run.scope.deliveries,
        checks: run.checks,
        comparisons: run.comparisons ?? [],
        previous: previous?.report
            ? {
                  at: new Date(previous.finishedAt ?? run.createdAt).toISOString(),
                  findings: previous.report.findings.map(({ title, code, severity }) => ({ title, code, severity })),
                  health: health.flatMap(({ taskId, result }) => (result ? [{ code: codes.get(taskId) ?? taskId, state: result.state }] : [])),
              }
            : null,
        proposals: proposals.map(({ title, type, code, status }) => ({ title, type, code, status })),
        openTasks: tasks.filter(({ _id }) => {
            const state = states.get(taskKey(String(_id)))
            return !state?.concluded && !state?.cancelled
        }),
    }
}

const discardedOf = ({ report }: ReportCheck) => (report ? report.discarded.findings + report.discarded.proposals : Number.MAX_SAFE_INTEGER)
/** A correção só substitui o primeiro relatório quando não piora. */
const better = (first: ReportCheck, second: ReportCheck) => (isUnusable(second) && !isUnusable(first) ? first : discardedOf(second) <= discardedOf(first) ? second : first)

async function analyze(initial: IPrognosticRun, controller: AbortController): Promise<void> {
    const { signal } = controller
    const stop = (reason: StopError) => {
        if (!signal.aborted) controller.abort(reason)
    }
    const runId = String(initial._id)
    const step = (stage: RunStage, kind: "info" | "read" | "model" | "warning", label: string) => addStep(initial, stage, kind, label)
    let current: RunStage = "collecting"
    const enter = async (stage: RunStage) => {
        signal.throwIfAborted()
        const saved = await startStage(initial, stage)
        if (!saved) throw lost()
        current = stage
        await step(stage, "info", STAGE_LABELS[stage])
        return saved
    }

    await step("collecting", "info", STAGE_LABELS.collecting)
    const { deliveries } = initial.scope
    const window = { from: new Date(initial.window.from).getTime(), to: new Date(initial.window.to).getTime(), previousFrom: new Date(initial.window.previousFrom).getTime() }
    const [epicScope, lineage] = await Promise.all([loadEpicScope(initial.epicId, window), loadLineage()])
    const ownership = splitOwnership(await loadLinks(epicScope, deliveries, lineage), lineage)
    const minSample = initial.trigger?.minSample
    signal.throwIfAborted()
    const root = await DevTask.findById(initial.epicId).select({ code: 1, title: 1 }).lean()
    const collected = await collectEvidence({
        scope: scopeOfRun(initial),
        window,
        epic: { code: root?.code ?? "", title: root?.title ?? "Épico" },
        deliveries,
        ownership,
        minSample,
        signal,
        onCheck: async (checks) => {
            if (!(await patchRun(initial, { checks: [...checks] }))) throw lost()
        },
        onStep: (label, kind = "read") => step("collecting", kind, label),
    })
    const { omitted } = await addFacts(runId, collected.facts)
    if (omitted > 0) await step("collecting", "warning", `${omitted} medições passaram do limite da análise`)

    // Gravadas antes da IA: valem mesmo que ela falhe.
    const comparisons = await telemetry.measure("prognostic.cycle.compare", () => compareCorrections({ run: initial, scope: scopeOfRun(initial), window, epicScope, lineage, minSample, signal }))
    if (!(await patchRun(initial, { baseline: collected.baseline, comparisons }))) throw lost()
    if (comparisons.length > 0) await step("collecting", "read", `${comparisons.length} ${comparisons.length === 1 ? "correção reavaliada" : "correções reavaliadas"}`)

    if (!collected.checks.some(({ ready }) => ready)) {
        await finishRun(initial, { status: "no_evidence", message: "Ainda não há dados suficientes para avaliar este recorte. Nenhuma IA foi usada.", fields: { health: decideHealth(collected.checks, null, collected.stability, comparisons) } })
        return
    }

    const analyzing = await enter("analyzing")
    const { settings } = analyzing.config
    const spent: Spent = { steps: 0, tokens: 0 }
    const context = toolContextOf(analyzing, signal)
    const dossier = await loadDossier(analyzing)
    const engineModule = settings.engine === "opex" ? (await import("./engines/opex")).openOpexEngine : (await import("./engines/opencode")).openOpencodeEngine
    let engine: EngineSession | null = null
    try {
        engine = await engineModule({
            runId,
            code: dossier.epic.code,
            config: analyzing.config,
            instructions: (toolName) => buildInstructions({ extra: settings.instructions, readCode: settings.readCode, toolName }),
            context,
            spent,
            onUsage: async (delta) => {
                spent.steps++
                spent.tokens += delta.totalTokens
                await addUsage(initial, delta)
                await step(current, "model", `Passo ${spent.steps} do agente`)
            },
            beginCall: async () => {
                if (!(await beginCall(initial))) throw lost()
                signal.throwIfAborted()
            },
            endCall: () => endCall(initial),
            saveResources: async (patch) => {
                if (!(await saveResources(initial, patch))) stop(lost())
            },
            signal,
            stop,
        })
        const answer = await engine.ask(buildRequest({ ...dossier, facts: await listFacts(runId) }))

        await enter("validating")
        const check = async (text: string) => checkReport(text, { deliveries, facts: await listFacts(runId) })
        let result = await check(answer)
        if (result.problems.length > 0) {
            await step("validating", "warning", "O relatório voltou ao agente para a única correção")
            try {
                result = better(result, await check(await engine.ask(buildRepair(result.problems))))
            } catch (error) {
                signal.throwIfAborted()
                // Sem espaço para corrigir, vale o que já passou na conferência.
                if (!(error instanceof StopError) || error.kind === "isolation") throw error
                await step("validating", "warning", `Correção não concluída: ${error.message}`)
            }
        }
        signal.throwIfAborted()
        if (isUnusable(result) || !result.report) throw new StopError("engine", "O agente não entregou um relatório válido, mesmo depois da correção.")
        const { report } = result
        const cited = new Map((await listFacts(runId)).map((fact) => [fact.id, fact]))
        const proposals = result.proposals.map((proposal) => ({ ...proposal, signalKey: proposalSignal(proposal, report.findings, cited) }))
        await finishRun(initial, { status: "completed", message: null, fields: { report, proposals, health: decideHealth(collected.checks, report, collected.stability, comparisons) } })
    } finally {
        await engine?.close()
    }
}

async function fail(run: IPrognosticRun, error: unknown): Promise<void> {
    // Cancelada ou assumida por outro caminho: já foi encerrada lá.
    if (error instanceof StopError && (error.kind === "cancelled" || error.kind === "lost")) return
    const known = error instanceof StopError || error instanceof DomainError
    if (!known) log.error({ ...errorForLog(error), runId: String(run._id) }, "[prognostic] falha inesperada na análise")
    const message = known ? error.message : "A análise falhou por um erro interno. Tente de novo."
    const current = await loadRun(String(run._id))
    if (current) await addStep(run, current.stage, "error", message)
    await finishRun(run, { status: "failed", message })
}

export async function executeRun(runId: string, activationId: string): Promise<void> {
    const run = await loadRun(runId)
    if (!run || run.activationId !== activationId) return
    const controller = new AbortController()
    const { signal } = controller
    const { limits } = run.config.settings
    const abort = (reason: StopError) => {
        if (!signal.aborted) controller.abort(reason)
    }
    let lastBeat = Date.now()
    const heartbeat = setInterval(() => {
        beat(run).then(
            (alive) => {
                if (alive) lastBeat = Date.now()
                else abort(lost())
            },
            (error: unknown) => {
                log.warn({ ...errorForLog(error), runId }, "[prognostic] batimento não gravado")
                // Outro processo já pode ter dado a análise como interrompida.
                if (Date.now() - lastBeat >= HEARTBEAT_STALE_MS) abort(lost())
            },
        )
    }, HEARTBEAT_MS)
    const timer = setTimeout(() => abort(new StopError("limit", timeLimitMessage(limits))), limits.maxMinutes * 60_000)
    live().set(runId, controller)
    try {
        await analyze(run, controller)
    } catch (error) {
        await fail(run, signal.aborted ? signal.reason : error)
    } finally {
        clearInterval(heartbeat)
        clearTimeout(timer)
        live().delete(runId)
        // O último passo pode ter sido cobrado depois do cancelamento: o custo é refeito com ele.
        await refreshCost(run).catch((error: unknown) => log.warn({ ...errorForLog(error), runId }, "[prognostic] custo não calculado"))
        await settleRun(runId)
    }
}

export function launchRun(runId: string, activationId: string): void {
    void executeRun(runId, activationId).catch((error: unknown) => log.error({ ...errorForLog(error), runId }, "[prognostic] execução encerrada com erro"))
}
