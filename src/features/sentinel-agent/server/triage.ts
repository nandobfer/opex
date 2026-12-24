import { modelJsonProblemLabel } from "@/lib/ai/model-json"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { getLocalUser } from "@/lib/local-user"
import { publishAppEvent } from "@/lib/pusher/channels"
import { PLAN_ITEMS_MAX, SENTINEL_AUDIT_ENTITY, SENTINEL_EXECUTION_CONSUMPTION_ORIGINS, SENTINEL_EXECUTION_DECISION_FEATURES, SENTINEL_UPDATED_EVENT, TRIAGE_OUTCOME_LABELS, type SentinelExecution } from "../constants"
import { forcedByOf, isPlanDecision } from "../decide"
import { firstMatchingGlob } from "../globs"
import { locateExcerpt, pathsIn } from "../plan-items"
import { cardsInstructions, cardsPrompt, decisionAnswerText, fallbackCard, parseCards, parseSplit, splitInstructions, splitPrompt } from "../prompt"
import { SENTINEL_STEP_TITLES, type SentinelTextSink } from "../output"
import { decisionCounts, triageCoverageNote } from "../progress"
import { reuseDecisions, type PriorDecision } from "../reuse"
import type { SentinelRunPolicy, SentinelRunSettings } from "../schemas"
import type { DecisionCounts, ModelSwitch, PlanDecision, PlanItem } from "../types"
import { generateText, log, modelsUsedOf, sentinelCalls, type SentinelCall, type SentinelUsage } from "./generate"
import { runSentinelChain } from "./model-chain"
import { scoreEntries } from "./scorer"
import { setSentinelCounters } from "./counters"
import { SentinelTriage, sentinelDb, type ISentinelTriage } from "./models"

/**
 * Triagem do plano (OPE-232, D1): divide o plano em itens, dá a nota, transforma em decisões do dono e
 * reaproveita as respostas das versões anteriores. `evaluatePlan` não grava nada (também é usada pela
 * calibração); `runPlanTriage` grava a triagem da versão, audita e publica.
 */

export interface PlanEvaluationInput {
    settings: SentinelRunSettings
    policy: SentinelRunPolicy
    taskTitle: string
    planText: string
    previous: readonly PriorDecision[]
    /** `false` na calibração: só as notas (sem redigir os cards). */
    cards: boolean
    subject: string
    origin?: string
    decisionFeature?: string
    signal?: AbortSignal
    /** Saída ao vivo na mesa (OPE-235). */
    onText?: SentinelTextSink
    /** Preenchido com o que ficou fora da avaliação (F4: nada some sem contagem). */
    stats?: PlanEvaluationStats
}

export interface PlanEvaluationStats {
    proposed: number
    discarded: number
    cut: number
    pathItems: number
}

const emptyStats = (): PlanEvaluationStats => ({ proposed: 0, discarded: 0, cut: 0, pathItems: 0 })

/**
 * Caminhos obrigatórios citados no plano que nenhum item do redator cobre (F4 da revisão adversária): o código cria
 * um item com a linha do plano que cita o caminho, para a regra "sempre exige o dono" não depender do redator.
 */
function uncoveredPathLines(planText: string, paths: readonly string[], covered: ReadonlySet<string>): { line: string; path: string }[] {
    if (!paths.length) return []
    const out: { line: string; path: string }[] = []
    const seen = new Set<string>()
    for (const line of planText.split("\n")) {
        const trimmed = line.trim()
        if (!trimmed) continue
        for (const path of pathsIn(trimmed)) {
            if (covered.has(path) || seen.has(path) || !firstMatchingGlob(path, paths)) continue
            seen.add(path)
            out.push({ line: trimmed, path })
        }
    }
    return out
}

/**
 * Corrente de uma parte (principal + fallbacks, D12) com o consumo desta avaliação: a origem e a feature do JEV são
 * as da execução (OPE-248, D4), salvo quando a calibração passa as dela. `progressOnly` (OPE-249): só o andamento na Saída da IA.
 */
export function chainOf(settings: SentinelRunSettings, part: "writer" | "scorer", execution: SentinelExecution, input: Pick<PlanEvaluationInput, "subject" | "origin" | "decisionFeature" | "signal" | "onText"> & { progressOnly?: boolean }): SentinelCall[] {
    const chain = sentinelCalls(settings, part, { origin: input.origin ?? SENTINEL_EXECUTION_CONSUMPTION_ORIGINS[execution], decisionFeature: input.decisionFeature ?? SENTINEL_EXECUTION_DECISION_FEATURES[execution], subject: input.subject, signal: input.signal, ...(input.onText ? { onText: input.onText } : {}), ...(input.progressOnly ? { progressOnly: true } : {}) })
    if (!chain.length) throw new Error(`O ${part === "writer" ? "redator" : "modelo que dá a nota"} do Agente Sentinela não está configurado`)
    return chain
}

/** Texto do redator pela corrente (troca de modelo só em falha do provedor; o formato é conferido depois). */
export const writerText = (chain: readonly SentinelCall[], request: { instructions: string; prompt: string; step: string }, usage: SentinelUsage, signal?: AbortSignal) =>
    runSentinelChain("writer", chain, usage, (call) => generateText(call, request, usage), signal).then((result) => result.value)

export const scorerLabel = (settings: Pick<SentinelRunSettings, "scorer">) => (settings.scorer.provider && settings.scorer.model ? `${settings.scorer.provider}/${settings.scorer.model}` : null)

/** Redator principal da execução (`provedor/modelo`), gravado na avaliação para a aba da mesa (OPE-248). */
export const writerLabel = (settings: Pick<SentinelRunSettings, "writer">) => (settings.writer.provider && settings.writer.model ? `${settings.writer.provider}/${settings.writer.model}` : null)

/** Decisão inicial: a recomendada pré-selecionada já conta como resposta (D8, dono em 01/12/2026). */
function initialDecision(card: Omit<PlanDecision, "answer" | "status" | "reusedFrom">): PlanDecision {
    const recommended = card.recommendedIds.length > 0
    return {
        ...card,
        answer: recommended ? { optionIds: card.recommendedIds, otherText: null, freeText: null, source: "recommended", answeredAt: null } : null,
        status: recommended ? "answered" : "pending",
        reusedFrom: null,
    }
}

export async function evaluatePlan(input: PlanEvaluationInput, usage: SentinelUsage): Promise<PlanItem[]> {
    const { settings, policy } = input
    const writer = chainOf(settings, "writer", "triage", input)
    const scorer = chainOf(settings, "scorer", "triage", input)
    const previousForWriter = input.previous.filter((entry) => entry.decision.answer).map((entry) => ({ id: entry.decision.id, question: entry.decision.question, answer: decisionAnswerText(entry.decision) }))
    const splitText = await writerText(writer, { instructions: splitInstructions(settings.instructions), prompt: splitPrompt({ taskTitle: input.taskTitle, plan: input.planText, previous: previousForWriter }), step: SENTINEL_STEP_TITLES.split }, usage, input.signal)
    const parsedSplit = parseSplit(splitText)
    if ("problem" in parsedSplit) {
        // Só o diagnóstico (motivo, contagens, caminhos do schema): nunca o texto da resposta.
        log.warn({ subject: input.subject, ...parsedSplit.problem, length: splitText.length }, "[sentinela] resposta do redator sem a lista de itens do plano")
        throw new Error(`O redator do Agente Sentinela respondeu sem a lista de itens do plano (${modelJsonProblemLabel(parsedSplit.problem)})`)
    }
    const split = parsedSplit.items
    const stats = input.stats ?? emptyStats()
    stats.proposed = split.length
    const seen = new Set<string>()
    const located: { id: string; summary: string; previousDecisionId: string | null; at: NonNullable<ReturnType<typeof locateExcerpt>> }[] = []
    for (const entry of split) {
        const at = locateExcerpt(input.planText, entry.excerpt)
        if (!at) {
            stats.discarded += 1
            continue
        }
        if (seen.has(at.hash)) continue
        if (located.length >= PLAN_ITEMS_MAX) {
            stats.cut += 1
            continue
        }
        seen.add(at.hash)
        located.push({ id: `I${located.length + 1}`, summary: entry.summary, previousDecisionId: entry.previousDecisionId, at })
    }
    // Caminho obrigatório citado no plano e fora dos itens do redator: vira item (e decisão) mesmo assim.
    const covered = new Set(located.flatMap((entry) => pathsIn(entry.at.excerpt)))
    for (const { line, path } of uncoveredPathLines(input.planText, policy.alwaysOwner.paths, covered)) {
        const at = locateExcerpt(input.planText, line)
        if (!at || seen.has(at.hash)) continue
        seen.add(at.hash)
        stats.pathItems += 1
        located.push({ id: `I${located.length + 1}`, summary: `Trecho do plano que cita ${path}`, previousDecisionId: null, at })
    }
    if (!located.length) throw new Error("Nenhum item do plano pôde ser localizado no texto (o redator não copiou os trechos literalmente)")
    const scores = await scoreEntries(
        scorer,
        located.map((entry) => ({
            id: entry.id,
            state: { tarefa: input.taskTitle, secao: entry.at.heading, trecho: entry.at.excerpt, resumo: entry.summary, contexto: "Item de um plano de implementação, antes de implementar." },
            text: `Seção: ${entry.at.heading ?? "—"}\nResumo: ${entry.summary}\nTrecho:\n${entry.at.excerpt}`,
        })),
        { topics: policy.alwaysOwner.topics, deviation: false, context: `# Tarefa\n${input.taskTitle}`, extra: settings.instructions },
        usage,
        input.signal,
    )
    let items: PlanItem[] = located.map((entry) => {
        const score = scores.get(entry.id) ?? null
        const paths = pathsIn(entry.at.excerpt)
        const pathMatch = paths.map((path) => firstMatchingGlob(path, policy.alwaysOwner.paths)).find(Boolean) ?? null
        const forcedBy = forcedByOf({ topics: score?.topics ?? [], pathMatch })
        return {
            id: entry.id,
            excerpt: entry.at.excerpt,
            summary: entry.summary,
            start: entry.at.start,
            end: entry.at.end,
            heading: entry.at.heading,
            hash: entry.at.hash,
            score: score?.score ?? null,
            categories: score?.categories ?? [],
            topics: score?.topics ?? [],
            paths,
            reason: forcedBy === "path" ? `Caminho que sempre exige o dono (${pathMatch})${score?.reason ? ` · ${score.reason}` : ""}` : (score?.reason ?? null),
            forcedBy,
            decision: null,
            decidedIn: null,
        }
    })
    if (!input.cards) return items
    const flagged = items.filter((item) => isPlanDecision(item, policy.threshold))
    let cards = new Map<string, ReturnType<typeof fallbackCard>>()
    if (flagged.length) {
        try {
            const cardsText = await writerText(writer, { instructions: cardsInstructions(settings.instructions), prompt: cardsPrompt({ taskTitle: input.taskTitle, items: flagged }), step: SENTINEL_STEP_TITLES.cards }, usage, input.signal)
            const parsedCards = parseCards(cardsText)
            if (parsedCards.problem) log.warn({ subject: input.subject, ...parsedCards.problem, length: cardsText.length }, "[sentinela] resposta do redator sem os cards: usando cards de resposta livre")
            cards = parsedCards.cards
        } catch (error) {
            if (input.signal?.aborted) throw error
            log.warn({ subject: input.subject, reason: error instanceof Error ? error.message : String(error) }, "[sentinela] o redator não redigiu os cards: usando cards de resposta livre")
        }
    }
    items = items.map((item) => (flagged.includes(item) ? { ...item, decision: initialDecision(cards.get(item.id) ?? fallbackCard(item)) } : item))
    return reuseDecisions(items, input.previous, new Map(located.map((entry) => [entry.id, entry.previousDecisionId])))
}

/** Decisões respondidas das triagens anteriores da mesa (da mais antiga para a mais nova). */
async function priorDecisions(workbenchId: string): Promise<PriorDecision[]> {
    const triages = await SentinelTriage.find({ workbenchId, state: "done" }).sort({ createdAt: 1 }).select({ planVersion: 1, items: 1 }).lean()
    return triages.flatMap((triage) => (triage.items ?? []).flatMap((item) => (item.decision ? [{ triageId: String(triage._id), planVersion: triage.planVersion, itemHash: item.hash, decision: item.decision }] : [])))
}

export interface TriageWorkbench {
    id: string
    centralId: string
    taskId: string
    taskCode: string
    taskTitle: string
}

/** `switches`: trocas de modelo pela corrente de fallback (D12), avisadas na Saída da IA. `costUsd`: custo da avaliação (fim do turno). */
export type TriageOutcomeResult = (

    /** Plano com decisões (ou sem aprovação automática): a mesa para em "Plano pronto". `note`: o que ficou sem avaliar. */
    | { kind: "review"; triageId: string; counts: DecisionCounts; message: string; note?: string | null; switches?: ModelSwitch[] }
    /** Sem decisão aberta e aprovação automática (ou ciclo de desvios, D10): implementa sozinho. */
    | { kind: "implement"; triageId: string; counts: DecisionCounts; message: string; note?: string | null; switches?: ModelSwitch[] }
    /** Falha do Sentinela: nunca trava a mesa — segue para "Plano pronto" com aviso. */
    | { kind: "failed"; triageId: string | null; message: string; switches?: ModelSwitch[] }
) & { costUsd?: number }

const publish = (workbenchId: string, id: string) => publishAppEvent(SENTINEL_UPDATED_EVENT, { workbenchId, kind: "triage", id }).catch(() => undefined)

/** Zera o contador de decisões pendentes da mesa (motivo da espera em "Trabalhos em andamento"). */
export async function clearPendingDecisions(workbenchId: string): Promise<void> {
    await setSentinelCounters(workbenchId, { pendingDecisions: 0 })
}

/** Triagem concluída → o que a mesa faz. */
function triageResult(input: { triageId: string; planVersion: number; implement: boolean; autoImplement: boolean; counts: DecisionCounts; note: string | null; switches: ModelSwitch[]; costUsd: number }): TriageOutcomeResult {
    const { triageId, counts, note, switches, costUsd, planVersion } = input
    const suffix = note ? ` ${note}` : ""
    if (input.implement) return { kind: "implement", triageId, counts, note, switches, costUsd, message: `Agente Sentinela: nada a decidir no plano v${planVersion}${input.autoImplement ? " (decisões dos desvios já aplicadas)" : ""}; a implementação começa sozinha.${suffix}` }
    if (counts.total === 0) return { kind: "review", triageId, counts, note, switches, costUsd, message: `Agente Sentinela: nada pede sua decisão no plano v${planVersion}.${suffix}` }
    return { kind: "review", triageId, counts, note, switches, costUsd, message: `Agente Sentinela: ${counts.total} decisão(ões) no plano v${planVersion}${counts.pending ? ` (${counts.pending} sem resposta)` : ""}. Decida nos cards abaixo.${suffix}` }
}

const triageNote = (stats: PlanEvaluationStats, items: readonly PlanItem[]) => triageCoverageNote({ ...stats, unscored: items.filter((item) => item.score === null).length })

/** Triagem desta versão que terminou antes de o app reiniciar, sem a mesa ter avançado (OPE-281). */
const findSavedTriage = (workbenchId: string, planVersion: number, since: Date) => SentinelTriage.findOne({ workbenchId, planVersion, state: "done", startedAt: { $gte: since } }).sort({ createdAt: -1 }).lean()

export async function hasSavedTriage(workbenchId: string, planVersion: number | null, since: Date): Promise<boolean> {
    if (planVersion === null) return false
    await sentinelDb()
    return Boolean(await findSavedTriage(workbenchId, planVersion, since))
}

async function savedTriage(workbenchId: string, planVersion: number, since: Date, autoImplement: boolean): Promise<TriageOutcomeResult | null> {
    const doc = await findSavedTriage(workbenchId, planVersion, since)
    if (!doc) return null
    const counts = decisionCounts(doc.items ?? [])
    await setSentinelCounters(workbenchId, { pendingDecisions: counts.pending })
    return triageResult({ triageId: String(doc._id), planVersion, implement: doc.outcome === "auto-approved", autoImplement, counts, note: triageNote(doc.coverage ?? emptyStats(), doc.items ?? []), switches: [], costUsd: doc.costUsd })
}

export async function runPlanTriage(input: { workbench: TriageWorkbench; settings: SentinelRunSettings; policy: SentinelRunPolicy; planVersion: number; planText: string; autoImplement: boolean; signal?: AbortSignal; onText?: SentinelTextSink; /** Retomada no reinício (OPE-281). */ resumeSince?: Date | null }): Promise<TriageOutcomeResult> {
    const { workbench, settings, policy } = input
    const startedAt = new Date()
    let doc: ISentinelTriage | null = null
    const usage: SentinelUsage = { costUsd: 0 }
    try {
        await sentinelDb()
        const saved = input.resumeSince ? await savedTriage(workbench.id, input.planVersion, input.resumeSince, input.autoImplement) : null
        if (saved) return saved
        doc = (
            await SentinelTriage.create({
                workbenchId: workbench.id,
                centralId: workbench.centralId,
                taskId: workbench.taskId,
                taskCode: workbench.taskCode,
                taskTitle: workbench.taskTitle,
                planVersion: input.planVersion,
                state: "running",
                outcome: null,
                items: [],
                threshold: policy.threshold,
                scorer: scorerLabel(settings),
                writer: writerLabel(settings),
                startedAt,
            })
        ).toObject()
        await publish(workbench.id, String(doc._id))
        // Triagem nova: as pendências da versão anterior não valem mais (F9), nem se esta falhar.
        await clearPendingDecisions(workbench.id)
        const stats = emptyStats()
        const items = await evaluatePlan({ settings, policy, taskTitle: workbench.taskTitle, planText: input.planText, previous: await priorDecisions(workbench.id), cards: true, subject: workbench.taskId, signal: input.signal, onText: input.onText, stats }, usage)
        const counts = decisionCounts(items)
        const implement = counts.total === 0 && (policy.autoApprove || input.autoImplement)
        const outcome = counts.total === 0 ? (implement ? "auto-approved" : "no-decisions") : "review"
        const note = triageNote(stats, items)
        await SentinelTriage.updateOne({ _id: doc._id }, { $set: { state: "done", outcome, items, coverage: stats, modelSwitches: usage.switches ?? [], modelsUsed: modelsUsedOf(usage), costUsd: usage.costUsd, finishedAt: new Date() } })
        // Motivo da espera na lista de "Trabalhos em andamento", sem consultar esta coleção.
        await setSentinelCounters(workbench.id, { pendingDecisions: counts.pending })
        await recordAudit({
            userId: getLocalUser().id,
            entidade: SENTINEL_AUDIT_ENTITY,
            entidadeId: String(doc._id),
            acao: AcaoAuditoria.CRIAR,
            depois: { tarefa: workbench.taskCode, triagem: `plano v${input.planVersion}`, itens: items.length, decisoes: counts.total, pendentes: counts.pending, desfecho: TRIAGE_OUTCOME_LABELS[outcome] },
        })
        await publish(workbench.id, String(doc._id))
        return triageResult({ triageId: String(doc._id), planVersion: input.planVersion, implement, autoImplement: input.autoImplement, counts, note, switches: usage.switches ?? [], costUsd: usage.costUsd })
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.warn({ workbenchId: workbench.id, reason: message }, "[sentinela] triagem do plano falhou")
        if (doc) {
            await SentinelTriage.updateOne({ _id: doc._id }, { $set: { state: "failed", outcome: "failed", error: message, modelSwitches: usage.switches ?? [], modelsUsed: modelsUsedOf(usage), costUsd: usage.costUsd, finishedAt: new Date() } }).catch(() => undefined)
            await publish(workbench.id, String(doc._id))
        }
        return { kind: "failed", triageId: doc ? String(doc._id) : null, switches: usage.switches ?? [], costUsd: usage.costUsd, message: `O Agente Sentinela não conseguiu fazer a triagem do plano (${message}); a mesa seguiu sem ela.` }
    }
}
