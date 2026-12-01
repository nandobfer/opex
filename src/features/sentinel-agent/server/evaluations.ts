import { AgenticCentral } from "@/lib/db/models/Agentic"
import { createdAtRange, mergeAnd, pageInfo, searchPattern } from "@/lib/list/query"
import { REVIEW_OUTCOMES, TRIAGE_OUTCOMES, type ReviewOutcome, type TriageOutcome } from "../constants"
import { decisionCounts, deviationCounts } from "../progress"
import type { EvaluationListQuery } from "../schemas"
import type { EvaluationListDto, EvaluationListItemDto } from "../types"
import { SentinelReview, SentinelTriage, sentinelDb, type ISentinelReview, type ISentinelTriage } from "./models"

/** Filtro do Mongo das avaliações (puro): busca no código/título da tarefa, desfecho, central e período. */
export function evaluationFilter(query: EvaluationListQuery, outcomes: readonly string[]): Record<string, unknown> {
    const and: Record<string, unknown>[] = []
    if (query.q) and.push({ $or: [{ taskCode: searchPattern(query.q) }, { taskTitle: searchPattern(query.q) }] })
    if (outcomes.length) and.push({ outcome: { $in: outcomes } })
    if (query.centrals.length) and.push({ centralId: { $in: query.centrals } })
    const range = createdAtRange(query.from, query.to)
    if (range) and.push({ createdAt: range })
    return mergeAnd({}, and)
}

const duration = (doc: { startedAt: Date; finishedAt: Date | null }) => (doc.finishedAt ? new Date(doc.finishedAt).getTime() - new Date(doc.startedAt).getTime() : null)

function triageItem(doc: ISentinelTriage): EvaluationListItemDto {
    const counts = decisionCounts(doc.items ?? [])
    return {
        id: String(doc._id),
        kind: "triage",
        workbenchId: doc.workbenchId,
        taskId: doc.taskId,
        taskCode: doc.taskCode,
        taskTitle: doc.taskTitle,
        centralId: doc.centralId,
        state: doc.state,
        outcome: doc.outcome ?? null,
        summary: doc.state === "done" ? `Plano v${doc.planVersion} · ${(doc.items ?? []).length} item(ns) · ${counts.total} decisão(ões)` : `Plano v${doc.planVersion}`,
        costUsd: doc.costUsd ?? 0,
        durationMs: duration(doc),
        createdAt: new Date(doc.createdAt).toISOString(),
    }
}

function reviewItem(doc: ISentinelReview): EvaluationListItemDto {
    const counts = deviationCounts(doc.hunks ?? [])
    return {
        id: String(doc._id),
        kind: "review",
        workbenchId: doc.workbenchId,
        taskId: doc.taskId,
        taskCode: doc.taskCode,
        taskTitle: doc.taskTitle,
        centralId: doc.centralId,
        state: doc.state,
        outcome: doc.outcome ?? null,
        summary: doc.state === "done" ? `${doc.scope === "fix" ? "Correção" : "Implementação"} · ${counts.hunks} trecho(s) · ${counts.deviations} desvio(s)` : doc.scope === "fix" ? "Correção" : "Implementação",
        costUsd: doc.costUsd ?? 0,
        durationMs: duration(doc),
        createdAt: new Date(doc.createdAt).toISOString(),
    }
}

/** Triagens e conferências de todas as mesas, mais recentes primeiro (aba Avaliações de `/agente-sentinela`). */
export async function listEvaluations(query: EvaluationListQuery): Promise<EvaluationListDto> {
    await sentinelDb()
    const kinds = query.kinds.length ? query.kinds : (["triage", "review"] as const)
    const triageOutcomes = query.outcomes.filter((outcome): outcome is TriageOutcome => (TRIAGE_OUTCOMES as readonly string[]).includes(outcome))
    const reviewOutcomes = query.outcomes.filter((outcome): outcome is ReviewOutcome => (REVIEW_OUTCOMES as readonly string[]).includes(outcome))
    const wantTriage = kinds.includes("triage") && (!query.outcomes.length || triageOutcomes.length > 0)
    const wantReview = kinds.includes("review") && (!query.outcomes.length || reviewOutcomes.length > 0)
    const take = query.page * query.limit
    const [triages, reviews, triageTotal, reviewTotal, centrals] = await Promise.all([
        wantTriage ? SentinelTriage.find(evaluationFilter(query, triageOutcomes)).sort({ createdAt: -1 }).limit(take).lean() : Promise.resolve([]),
        wantReview ? SentinelReview.find(evaluationFilter(query, reviewOutcomes)).sort({ createdAt: -1 }).limit(take).lean() : Promise.resolve([]),
        wantTriage ? SentinelTriage.countDocuments(evaluationFilter(query, triageOutcomes)) : Promise.resolve(0),
        wantReview ? SentinelReview.countDocuments(evaluationFilter(query, reviewOutcomes)) : Promise.resolve(0),
        AgenticCentral.find().select({ projectName: 1 }).lean(),
    ])
    const merged = [...triages.map(triageItem), ...reviews.map(reviewItem)].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const items = merged.slice((query.page - 1) * query.limit, take)
    return { items, ...pageInfo(query.page, query.limit, triageTotal + reviewTotal), centrals: centrals.map((central) => ({ id: String(central._id), projectName: central.projectName })) }
}
