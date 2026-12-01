import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { getLocalUser } from "@/lib/local-user"
import { publishAppEvent } from "@/lib/pusher/channels"
import { DEVIATION_ANSWER_LABELS, SENTINEL_AUDIT_ENTITY, SENTINEL_UPDATED_EVENT } from "../constants"
import { decisionAnswerText, decisionsFeedback, deviationsFeedback, humanReviewItems } from "../prompt"
import { canApply, canApproveDeviations, canReplanDeviations, decisionCounts, deviationCounts, implementBlock } from "../progress"
import type { DecisionAnswerInput, DeviationAnswerInput } from "../schemas"
import type { HumanReviewItem, PlanItem, ReviewHunk, SentinelReviewDto, SentinelTriageDto, SentinelWorkbenchDto, WorkbenchSentinelDto } from "../types"
import { SentinelReview, SentinelTriage, sentinelDb, type ISentinelReview, type ISentinelTriage } from "./models"

/**
 * Respostas do dono e o estado do Sentinela na mesa (OPE-232): decisões do plano, desvios, guarda do
 * Implementar (D7), textos que voltam ao planejador e a Revisão humana. Só a avaliação mais recente da mesa,
 * na etapa certa, aceita respostas.
 */

const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null)
const duration = (doc: { startedAt: Date; finishedAt: Date | null }) => (doc.finishedAt ? new Date(doc.finishedAt).getTime() - new Date(doc.startedAt).getTime() : null)
const actorId = () => getLocalUser().id

/**
 * Contadores no próprio documento da mesa (`sentinel.pendingDecisions`/`pendingDeviations`): a lista de
 * "Trabalhos em andamento" mostra o motivo da espera sem consultar as coleções do Sentinela.
 */
async function syncPending(workbenchId: string, pending: { decisions?: number; deviations?: number }): Promise<void> {
    const update = Object.fromEntries(Object.entries(pending).map(([key, value]) => [`sentinel.pending${key === "decisions" ? "Decisions" : "Deviations"}`, value]))
    if (Object.keys(update).length) await AgenticWorkbench.updateOne({ _id: workbenchId }, { $set: update }).catch(() => undefined)
}

export function toTriageDto(doc: ISentinelTriage): SentinelTriageDto {
    return {
        id: String(doc._id),
        workbenchId: doc.workbenchId,
        centralId: doc.centralId,
        taskId: doc.taskId,
        taskCode: doc.taskCode,
        taskTitle: doc.taskTitle,
        planVersion: doc.planVersion,
        state: doc.state,
        outcome: doc.outcome ?? null,
        error: doc.error ?? null,
        threshold: doc.threshold,
        scorer: doc.scorer ?? null,
        items: doc.items ?? [],
        counts: decisionCounts(doc.items ?? []),
        costUsd: doc.costUsd ?? 0,
        durationMs: duration(doc),
        createdAt: iso(doc.createdAt)!,
        finishedAt: iso(doc.finishedAt),
    }
}

export function toReviewDto(doc: ISentinelReview): SentinelReviewDto {
    return {
        id: String(doc._id),
        workbenchId: doc.workbenchId,
        centralId: doc.centralId,
        taskId: doc.taskId,
        taskCode: doc.taskCode,
        taskTitle: doc.taskTitle,
        planVersion: doc.planVersion ?? null,
        scope: doc.scope === "fix" ? "fix" : "full",
        baseRef: doc.baseRef ?? null,
        headSha: doc.headSha ?? null,
        mode: doc.mode === "flag" ? "flag" : "pause",
        state: doc.state,
        outcome: doc.outcome ?? null,
        error: doc.error ?? null,
        threshold: doc.threshold,
        scorer: doc.scorer ?? null,
        hunks: doc.hunks ?? [],
        counts: deviationCounts(doc.hunks ?? []),
        truncated: Boolean(doc.truncated),
        costUsd: doc.costUsd ?? 0,
        durationMs: duration(doc),
        createdAt: iso(doc.createdAt)!,
        finishedAt: iso(doc.finishedAt),
    }
}

const publish = (workbenchId: string, kind: "triage" | "review", id: string) => publishAppEvent(SENTINEL_UPDATED_EVENT, { workbenchId, kind, id }).catch(() => undefined)

async function latestTriage(workbenchId: string): Promise<ISentinelTriage | null> {
    return SentinelTriage.findOne({ workbenchId }).sort({ createdAt: -1 }).lean()
}

async function latestReview(workbenchId: string): Promise<ISentinelReview | null> {
    return SentinelReview.findOne({ workbenchId }).sort({ createdAt: -1 }).lean()
}

/** Revisão humana vigente: a última conferência completa e as de correção depois dela. */
export async function humanReviewFor(workbenchId: string): Promise<HumanReviewItem[]> {
    await sentinelDb()
    const reviews = await SentinelReview.find({ workbenchId, state: "done" }).sort({ createdAt: -1 }).limit(20).lean()
    const current: ISentinelReview[] = []
    for (const review of reviews) {
        current.push(review)
        if (review.scope !== "fix") break
    }
    const seen = new Set<string>()
    const hunks: ReviewHunk[] = []
    for (const review of current)
        for (const hunk of review.hunks ?? []) {
            if (seen.has(hunk.hash)) continue
            seen.add(hunk.hash)
            hunks.push(hunk)
        }
    return humanReviewItems(hunks, current[0]?.threshold ?? 100)
}

/** Triagens e conferências da mesa (aba Sentinela, plano e Saída da IA), da mais antiga para a mais nova. */
export async function getWorkbenchSentinel(workbenchId: string): Promise<SentinelWorkbenchDto> {
    await sentinelDb()
    const [triages, reviews, humanReview] = await Promise.all([
        SentinelTriage.find({ workbenchId }).sort({ createdAt: 1 }).lean(),
        SentinelReview.find({ workbenchId }).sort({ createdAt: 1 }).lean(),
        humanReviewFor(workbenchId),
    ])
    return { triages: triages.map(toTriageDto), reviews: reviews.map(toReviewDto), humanReview }
}

/** Resumo para o `WorkbenchDto` (a mesa mostra a aba e os botões a partir dele). */
export async function workbenchSentinelSummary(workbenchId: string, applies: boolean): Promise<WorkbenchSentinelDto> {
    try {
        await sentinelDb()
        const [triage, review] = await Promise.all([latestTriage(workbenchId), latestReview(workbenchId)])
        const triageCounts = triage ? decisionCounts(triage.items ?? []) : null
        const reviewCounts = review ? deviationCounts(review.hunks ?? []) : null
        return {
            applies,
            triage: triage ? { id: String(triage._id), planVersion: triage.planVersion, state: triage.state, outcome: triage.outcome ?? null, total: triageCounts!.total, pending: triageCounts!.pending, differs: triageCounts!.differs } : null,
            review: review ? { id: String(review._id), state: review.state, outcome: review.outcome ?? null, deviations: reviewCounts!.deviations, pending: reviewCounts!.pending, changed: reviewCounts!.changed } : null,
        }
    } catch {
        return { applies, triage: null, review: null }
    }
}

/** Guarda do Implementar (D7): a triagem concluída da versão a implementar precisa estar toda decidida e igual ao plano. */
export async function implementBlockFor(workbenchId: string, planVersion: number): Promise<{ code: string; message: string } | null> {
    await sentinelDb()
    const triage = await SentinelTriage.findOne({ workbenchId, planVersion, state: "done" }).sort({ createdAt: -1 }).lean()
    if (!triage) return null
    return implementBlock(decisionCounts(triage.items ?? []))
}

async function assertStage(workbenchId: string, stage: "plan_review" | "sentinel_blocked"): Promise<{ taskCode: string }> {
    const workbench = await AgenticWorkbench.findById(workbenchId).select({ stage: 1, taskCode: 1, pendingTurn: 1 }).lean()
    if (!workbench) throw new DomainError(404, "Mesa de trabalho não encontrada", "WORKBENCH_NOT_FOUND")
    if (workbench.stage !== stage || workbench.pendingTurn) throw new DomainError(409, stage === "plan_review" ? "As decisões só podem ser respondidas com o plano pronto" : "Os desvios só podem ser respondidos com a mesa aguardando a decisão", "SENTINEL_NOT_AWAITING")
    return { taskCode: workbench.taskCode }
}

/** Responde uma decisão do plano (só a triagem mais recente, com a mesa em "Plano pronto"). */
export async function answerDecision(triageId: string, decisionId: string, input: DecisionAnswerInput): Promise<SentinelTriageDto> {
    await sentinelDb()
    const triage = await SentinelTriage.findById(triageId).lean()
    if (!triage) throw new DomainError(404, "Triagem não encontrada", "SENTINEL_TRIAGE_NOT_FOUND")
    const latest = await latestTriage(triage.workbenchId)
    if (!latest || String(latest._id) !== triageId || triage.state !== "done" || triage.outcome === "applied") throw new DomainError(409, "Esta triagem não é mais a vigente: atualize a mesa", "SENTINEL_TRIAGE_STALE")
    const { taskCode } = await assertStage(triage.workbenchId, "plan_review")
    const items: PlanItem[] = triage.items ?? []
    const item = items.find((entry) => entry.decision?.id === decisionId)
    const decision = item?.decision
    if (!item || !decision || decision.status === "reused") throw new DomainError(404, "Decisão não encontrada", "SENTINEL_DECISION_NOT_FOUND")
    const valid = new Set(decision.options.map((option) => option.id))
    if (input.optionIds.some((id) => !valid.has(id))) throw new DomainError(400, "Opção inválida para esta decisão", "SENTINEL_INVALID_OPTION")
    if (decision.kind === "single" && input.optionIds.length > 1) throw new DomainError(400, "Escolha uma única opção", "SENTINEL_INVALID_OPTION")
    if (decision.kind === "free" && !input.freeText) throw new DomainError(400, "Escreva a resposta", "SENTINEL_INVALID_OPTION")
    const before = decisionAnswerText(decision)
    const answer = { optionIds: decision.kind === "free" ? [] : input.optionIds, otherText: decision.kind === "free" ? null : input.otherText, freeText: decision.kind === "free" ? input.freeText : null, source: "owner" as const, answeredAt: new Date().toISOString() }
    const next = items.map((entry) => (entry.id === item.id ? { ...entry, decision: { ...decision, answer, status: "answered" as const } } : entry))
    await SentinelTriage.updateOne({ _id: triage._id }, { $set: { items: next } })
    await syncPending(triage.workbenchId, { decisions: decisionCounts(next).pending })
    await recordAudit({ userId: actorId(), entidade: SENTINEL_AUDIT_ENTITY, entidadeId: triageId, acao: AcaoAuditoria.ATUALIZAR, antes: { tarefa: taskCode, decisao: decision.question, resposta: before }, depois: { tarefa: taskCode, decisao: decision.question, resposta: decisionAnswerText({ ...decision, answer }) } })
    await publish(triage.workbenchId, "triage", triageId)
    return toTriageDto({ ...triage, items: next })
}

/** Responde um desvio (só a conferência mais recente, com a mesa em "Desvios para decidir"). */
export async function answerDeviation(reviewId: string, deviationId: string, input: DeviationAnswerInput): Promise<SentinelReviewDto> {
    await sentinelDb()
    const review = await SentinelReview.findById(reviewId).lean()
    if (!review) throw new DomainError(404, "Conferência não encontrada", "SENTINEL_REVIEW_NOT_FOUND")
    const latest = await latestReview(review.workbenchId)
    if (!latest || String(latest._id) !== reviewId || review.outcome !== "blocked") throw new DomainError(409, "Esta conferência não é mais a vigente: atualize a mesa", "SENTINEL_REVIEW_STALE")
    const { taskCode } = await assertStage(review.workbenchId, "sentinel_blocked")
    const hunks: ReviewHunk[] = review.hunks ?? []
    const hunk = hunks.find((entry) => entry.id === deviationId && entry.cls === "deviation")
    if (!hunk) throw new DomainError(404, "Desvio não encontrado", "SENTINEL_DEVIATION_NOT_FOUND")
    const answer = { answer: input.answer, text: input.answer === "keep" ? null : input.text, answeredAt: new Date().toISOString() }
    const next = hunks.map((entry) => (entry.id === hunk.id ? { ...entry, answer } : entry))
    await SentinelReview.updateOne({ _id: review._id }, { $set: { hunks: next } })
    await syncPending(review.workbenchId, { deviations: deviationCounts(next).pending })
    await recordAudit({
        userId: actorId(),
        entidade: SENTINEL_AUDIT_ENTITY,
        entidadeId: reviewId,
        acao: AcaoAuditoria.ATUALIZAR,
        antes: { tarefa: taskCode, desvio: hunk.file, resposta: hunk.answer ? DEVIATION_ANSWER_LABELS[hunk.answer.answer].label : null },
        depois: { tarefa: taskCode, desvio: hunk.file, resposta: DEVIATION_ANSWER_LABELS[input.answer].label },
    })
    await publish(review.workbenchId, "review", reviewId)
    return toReviewDto({ ...review, hunks: next })
}

/** "Aplicar decisões e revisar o plano": o texto ao planejador (a triagem fica como "enviada"). */
export async function prepareApply(workbenchId: string): Promise<{ triageId: string; feedback: string }> {
    await sentinelDb()
    const triage = await latestTriage(workbenchId)
    if (!triage || triage.state !== "done" || triage.outcome === "applied") throw new DomainError(409, "Não há decisões do Agente Sentinela para aplicar", "SENTINEL_NOTHING_TO_APPLY")
    const counts = decisionCounts(triage.items ?? [])
    if (!canApply(counts)) throw new DomainError(409, counts.pending ? `Responda as ${counts.pending} decisão(ões) pendente(s) antes de aplicar` : "Todas as respostas coincidem com o plano: implemente direto", "SENTINEL_CANNOT_APPLY")
    await SentinelTriage.updateOne({ _id: triage._id }, { $set: { outcome: "applied" } })
    await syncPending(workbenchId, { decisions: 0 })
    await recordAudit({ userId: actorId(), entidade: SENTINEL_AUDIT_ENTITY, entidadeId: String(triage._id), acao: AcaoAuditoria.ATUALIZAR, depois: { tarefa: triage.taskCode, decisoesAplicadas: counts.differs, plano: `v${triage.planVersion}` } })
    await publish(workbenchId, "triage", String(triage._id))
    return { triageId: String(triage._id), feedback: decisionsFeedback(triage.items ?? []) }
}

/** Desfaz a marcação quando o turno não pôde começar. */
export async function restoreTriage(triageId: string): Promise<void> {
    await SentinelTriage.updateOne({ _id: triageId, outcome: "applied" }, { $set: { outcome: "review" } })
}

/**
 * "Aprovar e seguir" (D10): marca como "Manter" os desvios escolhidos (ou todos os pendentes). `proceed` quando
 * nenhum desvio fica pendente nem pede mudança — só então a mesa segue.
 */
export async function approveDeviations(workbenchId: string, deviationIds?: readonly string[]): Promise<{ reviewId: string; proceed: boolean }> {
    await sentinelDb()
    const review = await latestReview(workbenchId)
    if (!review || review.outcome !== "blocked") throw new DomainError(409, "Não há desvios do Agente Sentinela aguardando decisão", "SENTINEL_NOTHING_TO_APPROVE")
    const hunks: ReviewHunk[] = review.hunks ?? []
    if (deviationCounts(hunks).changed > 0 && !deviationIds) throw new DomainError(409, 'Há desvios com outra decisão além de "Manter": envie as decisões ao planejador', "SENTINEL_CANNOT_APPROVE")
    const targets = new Set(deviationIds ?? hunks.filter((hunk) => hunk.cls === "deviation" && !hunk.answer).map((hunk) => hunk.id))
    const now = new Date().toISOString()
    const next = hunks.map((hunk) => (hunk.cls === "deviation" && targets.has(hunk.id) ? { ...hunk, answer: { answer: "keep" as const, text: null, answeredAt: now } } : hunk))
    const counts = deviationCounts(next)
    const proceed = counts.pending === 0 && canApproveDeviations(counts)
    await SentinelReview.updateOne({ _id: review._id }, { $set: { hunks: next, ...(proceed ? { outcome: "approved" } : {}) } })
    await syncPending(workbenchId, { deviations: counts.pending })
    await recordAudit({ userId: actorId(), entidade: SENTINEL_AUDIT_ENTITY, entidadeId: String(review._id), acao: AcaoAuditoria.APROVAR, depois: { tarefa: review.taskCode, desviosAprovados: targets.size, seguiu: proceed } })
    await publish(workbenchId, "review", String(review._id))
    return { reviewId: String(review._id), proceed }
}

/** Desfaz "Aprovar e seguir" quando a mesa não pôde seguir (volta a aguardar a decisão). */
export async function restoreReview(reviewId: string): Promise<void> {
    await SentinelReview.updateOne({ _id: reviewId, outcome: { $in: ["approved", "replanned"] } }, { $set: { outcome: "blocked" } })
}

/** "Enviar decisões ao planejador" (D10): o texto com as respostas dos desvios. */
export async function prepareReplan(workbenchId: string): Promise<{ reviewId: string; feedback: string }> {
    await sentinelDb()
    const review = await latestReview(workbenchId)
    if (!review || review.outcome !== "blocked") throw new DomainError(409, "Não há desvios do Agente Sentinela aguardando decisão", "SENTINEL_NOTHING_TO_REPLAN")
    const counts = deviationCounts(review.hunks ?? [])
    if (!canReplanDeviations(counts)) throw new DomainError(409, counts.pending ? `Responda os ${counts.pending} desvio(s) pendente(s) antes de enviar` : 'Todos os desvios estão como "Manter": use "Aprovar e seguir"', "SENTINEL_CANNOT_REPLAN")
    await SentinelReview.updateOne({ _id: review._id }, { $set: { outcome: "replanned" } })
    await recordAudit({ userId: actorId(), entidade: SENTINEL_AUDIT_ENTITY, entidadeId: String(review._id), acao: AcaoAuditoria.ATUALIZAR, depois: { tarefa: review.taskCode, desviosAoPlanejador: counts.deviations, mudancas: counts.changed } })
    await publish(workbenchId, "review", String(review._id))
    return { reviewId: String(review._id), feedback: deviationsFeedback(review.hunks ?? []) }
}

/** Avaliação "avaliando" sem processo (o app reiniciou): vira falha. */
export async function failOrphanEvaluations(workbenchId: string, error: string): Promise<void> {
    await sentinelDb()
    const set = { state: "failed", outcome: "failed", error, finishedAt: new Date() }
    await Promise.all([SentinelTriage.updateMany({ workbenchId, state: "running" }, { $set: set }), SentinelReview.updateMany({ workbenchId, state: "running" }, { $set: set })])
}
