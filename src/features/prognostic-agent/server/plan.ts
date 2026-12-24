import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { PrognosticRun, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { ACTIVE_STATUSES, type ConfigSource } from "../constants"
import { activeChoice } from "../logic/config"
import type { PrognosticSettings, StartRunData } from "../schemas"
import type { ConsumptionDto, DeliveryScopeDto, FrozenConfigDto, PreviewDto } from "../types"
import { engineStatus } from "./consumption"
import { loadDependents, loadEpicRef, loadEpicScope, loadLinks, resolveAnalysisWindow, type AnalysisWindow } from "./scope"
import { settingsForRun } from "./settings"
import { interruptStale } from "./sweep"

/** O que será analisado: prévia da tela de nova análise e a versão conferida e congelada do disparo. */

type Request = Pick<StartRunData, "epicId" | "taskIds" | "period" | "from" | "to">

const NOTHING_PUBLISHED = "Nenhuma entrega deste épico tem registro em produção no período."

export async function previewRun(input: Request, now = Date.now()): Promise<PreviewDto> {
    await dbConnect()
    await interruptStale(new Date(now))
    const window = resolveAnalysisWindow(input, now)
    const [epic, scope, resolved, active] = await Promise.all([
        loadEpicRef(input.epicId),
        loadEpicScope(input.epicId, window, now),
        settingsForRun(input.epicId),
        PrognosticRun.findOne({ epicId: input.epicId, status: { $in: [...ACTIVE_STATUSES] } }).select({ status: 1 }).lean<Pick<IPrognosticRun, "_id" | "status"> | null>(),
    ])
    const selectable = scope.deliveries.filter((delivery) => delivery.selectable)
    const [dependents, links] = await Promise.all([loadDependents(scope.deliveries.map(({ taskId }) => taskId)), loadLinks(scope, selectable)])
    return {
        epic,
        window: { from: new Date(window.from).toISOString(), to: new Date(window.to).toISOString(), previousFrom: new Date(window.previousFrom).toISOString() },
        deliveries: scope.deliveries,
        dependents,
        links,
        settings: { source: resolved.source === "epic" ? "epic" : "agent", settings: resolved.settings },
        activeRun: active ? { id: String(active._id), status: active.status } : null,
        blocked: scope.deliveries.length === 0 ? "Este épico ainda não tem tarefas." : selectable.length === 0 ? NOTHING_PUBLISHED : null,
    }
}

export interface RunPlan {
    window: AnalysisWindow
    whole: boolean
    deliveries: DeliveryScopeDto[]
    excluded: { taskId: string; code: string; title: string; reason: string }[]
    config: FrozenConfigDto
    consumption: ConsumptionDto
}

export async function planRun(input: Request, chosen: { source: ConfigSource; settings: PrognosticSettings }, now = Date.now()): Promise<RunPlan> {
    const window = resolveAnalysisWindow(input, now)
    const [scope, status] = await Promise.all([loadEpicScope(input.epicId, window, now), engineStatus(chosen.settings)])
    const wanted = new Set(input.taskIds)
    const whole = wanted.size === 0
    const known = new Set(scope.deliveries.map(({ taskId }) => taskId))
    if (input.taskIds.some((id) => !known.has(id))) throw new DomainError(422, "Uma das entregas escolhidas não é deste épico", "INVALID_SCOPE")
    const deliveries = scope.deliveries.filter(({ taskId, selectable }) => selectable && (whole || wanted.has(taskId)))
    const refused = scope.deliveries.find(({ taskId, selectable }) => !selectable && wanted.has(taskId))
    if (refused) throw new DomainError(422, `${refused.code} não pode ser analisada: ${refused.reason}`, "INVALID_SCOPE")
    if (deliveries.length === 0) throw new DomainError(422, NOTHING_PUBLISHED, "NOTHING_PUBLISHED")
    if (!status.ok) throw new DomainError(422, status.reason ?? "O motor escolhido não está disponível.", "ENGINE_BLOCKED")
    const { provider, model, variant } = activeChoice(chosen.settings)
    const included = new Set(deliveries.map(({ taskId }) => taskId))
    return {
        window,
        whole,
        deliveries,
        excluded: scope.deliveries.filter(({ taskId }) => !included.has(taskId)).map(({ taskId, code, title, reason }) => ({ taskId, code, title, reason: reason ?? "Não foi escolhida para esta análise." })),
        config: { source: chosen.source, settings: chosen.settings, provider, providerLabel: status.providerLabel, model, modelLabel: status.modelLabel, variant },
        consumption: status.consumption,
    }
}
