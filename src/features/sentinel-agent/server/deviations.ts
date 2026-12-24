import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { getLocalUser } from "@/lib/local-user"
import { publishAppEvent } from "@/lib/pusher/channels"
import { DIFF_BYTES_MAX, REVIEW_OUTCOME_LABELS, SENTINEL_AUDIT_ENTITY, SENTINEL_UPDATED_EVENT, type ReviewOutcome } from "../constants"
import { classifyHunk, forcedByOf } from "../decide"
import { diffCommand, hunkLines, parseUnifiedDiff, type DiffHunk } from "../diff"
import { firstMatchingGlob } from "../globs"
import { diffReadLine, type SentinelTextSink } from "../output"
import { deviationCounts, explanationMissingNote, joinNotes, reviewCoverageNote } from "../progress"
import type { SentinelRunPolicy, SentinelRunSettings } from "../schemas"
import type { DeviationCounts, ModelSwitch, ReviewHunk } from "../types"
import { explainDeviations } from "./explain"
import { log, modelsUsedOf, type SentinelUsage } from "./generate"
import { setSentinelCounters } from "./counters"
import { SentinelReview, sentinelDb, type ISentinelReview } from "./models"
import { scoreEntries } from "./scorer"
import { runHostCommandFull } from "./host-shell"
import { chainOf, scorerLabel, writerLabel, type TriageWorkbench } from "./triage"
import { decidedReference } from "./decisions"

/**
 * Conferência de desvios (OPE-232): ao fim de cada implementação, cada trecho do diff recebe a nota e a
 * pergunta "o plano aprovado descreve esta mudança?"; a tabela de `decide.ts` diz o que é desvio. O diff é
 * lido NO HOST pelo shell do OpenCode (regra do módulo Ambientes). Nas correções do Adversário, só o diff da
 * correção (desde o head já avaliado) é avaliado.
 */

const PLAN_STATE_MAX = 30_000

/** Plano aprovado no limite da avaliação (o mesmo corte na nota e na explicação dos desvios). */
const cutPlan = (planText: string) => (planText.length > PLAN_STATE_MAX ? `${planText.slice(0, PLAN_STATE_MAX)}\n… (plano cortado)` : planText)

export interface HunkEvaluationInput {
    settings: SentinelRunSettings
    policy: SentinelRunPolicy
    taskTitle: string
    planText: string
    /**
     * Decisões do dono na triagem da versão aprovada, em texto (OPE-248, regra 1): a referência da conferência é o
     * plano aprovado MAIS as decisões. Vazio sem triagem (execução desligada ou mesa antiga).
     */
    decisions?: string
    hunks: readonly DiffHunk[]
    /** Hashes de trechos já aprovados nesta mesa (não voltam a parar). */
    approved: ReadonlySet<string>
    subject: string
    origin?: string
    decisionFeature?: string
    signal?: AbortSignal
    /** Saída ao vivo na mesa (OPE-235). */
    onText?: SentinelTextSink
    /** Só o andamento na saída ao vivo, sem as respostas dos modelos (conferência de desvios, OPE-249). */
    progressOnly?: boolean
}

/** Avalia os trechos (sem gravar nada; também usada pela calibração). */
export async function evaluateHunks(input: HunkEvaluationInput, usage: SentinelUsage): Promise<ReviewHunk[]> {
    if (!input.hunks.length) return []
    const plan = cutPlan(input.planText)
    const ids = input.hunks.map((_, index) => `H${index + 1}`)
    const decisions = input.decisions?.trim() || "(nenhuma)"
    const scores = await scoreEntries(
        chainOf(input.settings, "scorer", "review", input),
        input.hunks.map((hunk, index) => ({
            id: ids[index]!,
            state: { tarefa: input.taskTitle, planoAprovado: plan, decisoesDoDono: decisions, arquivo: hunk.file, linhas: hunkLines(hunk), trecho: hunk.text },
            text: `Arquivo: ${hunk.file} (${hunkLines(hunk)})\n\`\`\`diff\n${hunk.text}\n\`\`\``,
        })),
        { topics: input.policy.alwaysOwner.topics, deviation: true, context: `# Tarefa\n${input.taskTitle}\n\n# Plano aprovado\n${plan}\n\n# Decisões do dono\n${decisions}`, extra: input.settings.instructions },
        usage,
        input.signal,
    )
    return input.hunks.map((hunk, index) => {
        const score = scores.get(ids[index]!) ?? null
        const pathMatch = firstMatchingGlob(hunk.file, input.policy.alwaysOwner.paths)
        const forcedBy = forcedByOf({ topics: score?.topics ?? [], pathMatch })
        const approved = input.approved.has(hunk.hash)
        return {
            id: ids[index]!,
            ...hunk,
            score: score?.score ?? null,
            categories: score?.categories ?? [],
            topics: score?.topics ?? [],
            inPlan: score?.inPlan ?? null,
            reason: forcedBy === "path" ? `Caminho que sempre exige o dono (${pathMatch})${score?.reason ? ` · ${score.reason}` : ""}` : (score?.reason ?? null),
            forcedBy,
            cls: classifyHunk({ score: score?.score ?? null, inPlan: score?.inPlan ?? null, forcedBy, approved, categories: score?.categories ?? [] }, input.policy.threshold),
            answer: null,
        }
    })
}

/** Hashes dos trechos aprovados ("Manter") em conferências anteriores da mesa. */
export async function approvedHashes(workbenchId: string): Promise<Set<string>> {
    const reviews = await SentinelReview.find({ workbenchId, state: "done" }).select({ hunks: 1 }).lean()
    const hashes = new Set<string>()
    for (const review of reviews) for (const hunk of review.hunks ?? []) if (hunk.cls === "carried" || hunk.answer?.answer === "keep") hashes.add(hunk.hash)
    return hashes
}

/** `switches`: trocas de modelo pela corrente de fallback (D12), avisadas na Saída da IA. `costUsd`: custo da conferência (fim do turno). */
export type DeviationOutcomeResult = (

    | { kind: "proceed"; reviewId: string; counts: DeviationCounts; headSha: string | null; message: string | null; note?: string | null; switches?: ModelSwitch[] }
    | { kind: "blocked"; reviewId: string; counts: DeviationCounts; headSha: string | null; message: string; note?: string | null; switches?: ModelSwitch[] }
    /** Falha do Sentinela: nunca trava a mesa (segue o fluxo normal com aviso). */
    | { kind: "failed"; reviewId: string | null; headSha: string | null; message: string; switches?: ModelSwitch[] }
) & { costUsd?: number }

const publish = (workbenchId: string, id: string) => publishAppEvent(SENTINEL_UPDATED_EVENT, { workbenchId, kind: "review", id }).catch(() => undefined)

export interface DeviationReviewInput {
    workbench: TriageWorkbench
    settings: SentinelRunSettings
    policy: SentinelRunPolicy
    worktree: string
    /** `origin/<base>` (ou a base do plugin). */
    baseRef: string
    /** Correção do Adversário: só o que mudou desde este commit. */
    sinceSha: string | null
    planVersion: number | null
    planText: string
    signal?: AbortSignal
    /** Saída ao vivo na mesa (OPE-235). */
    onText?: SentinelTextSink
    /** Rodada criada (OPE-249): a mesa abre o card curto em carregamento na Saída da IA. */
    onStart?: (reviewId: string) => void
    /** Retomada no reinício (OPE-281): aproveita a conferência concluída desde este instante, se a mesa não chegou a avançar. */
    resumeSince?: Date | null
}

/** Conferência concluída → o que a mesa faz. */
function deviationResult(input: { reviewId: string; blocked: boolean; counts: DeviationCounts; headSha: string | null; note: string | null; switches: ModelSwitch[]; costUsd: number }): DeviationOutcomeResult {
    const { blocked, note, ...base } = input
    const { counts } = base
    const suffix = note ? ` ${note}` : ""
    if (blocked) return { kind: "blocked", ...base, note, message: `O Agente Sentinela encontrou ${counts.deviations} desvio(s) do plano aprovado. Decida na aba Sentinela.${suffix}` }
    if (counts.deviations) return { kind: "proceed", ...base, note, message: `Agente Sentinela: ${counts.deviations} desvio(s) sinalizado(s) (modo Só sinalizar); a mesa segue.${suffix}` }
    if (counts.flagged) return { kind: "proceed", ...base, note, message: `Agente Sentinela: sem desvios; ${counts.flagged} trecho(s) de nota alta na Revisão humana.${suffix}` }
    return { kind: "proceed", ...base, note, message: note ? `Agente Sentinela: sem desvios entre os trechos avaliados. ${note}` : null }
}

const unscoredHunks = (hunks: readonly ReviewHunk[]) => hunks.filter((hunk) => hunk.score === null).length

/** Conferência que terminou antes de o app reiniciar, sem a mesa ter avançado (OPE-281). */
const findSavedReview = (workbenchId: string, since: Date) => SentinelReview.findOne({ workbenchId, state: "done", startedAt: { $gte: since } }).sort({ createdAt: -1 }).lean()

export async function hasSavedDeviationReview(workbenchId: string, since: Date): Promise<boolean> {
    await sentinelDb()
    return Boolean(await findSavedReview(workbenchId, since))
}

async function savedReview(input: DeviationReviewInput, since: Date): Promise<DeviationOutcomeResult | null> {
    const doc = await findSavedReview(input.workbench.id, since)
    if (!doc) return null
    const hunks = doc.hunks ?? []
    const counts = deviationCounts(hunks)
    input.onStart?.(String(doc._id))
    await setSentinelCounters(input.workbench.id, { pendingDeviations: counts.pending })
    const note = reviewCoverageNote({ unscored: unscoredHunks(hunks), unreadableFiles: doc.unreadableFiles ?? [] }, doc.truncated)
    return deviationResult({ reviewId: String(doc._id), blocked: doc.outcome === "blocked", counts, headSha: doc.headSha ?? null, note, switches: [], costUsd: doc.costUsd })
}

export async function runDeviationReview(input: DeviationReviewInput): Promise<DeviationOutcomeResult> {
    const { workbench, settings, policy } = input
    let doc: ISentinelReview | null = null
    let headSha: string | null = null
    const usage: SentinelUsage = { costUsd: 0 }
    try {
        await sentinelDb()
        const saved = input.resumeSince ? await savedReview(input, input.resumeSince) : null
        if (saved) return saved
        doc = (
            await SentinelReview.create({
                workbenchId: workbench.id,
                centralId: workbench.centralId,
                taskId: workbench.taskId,
                taskCode: workbench.taskCode,
                taskTitle: workbench.taskTitle,
                planVersion: input.planVersion,
                scope: input.sinceSha ? "fix" : "full",
                baseRef: input.sinceSha ?? input.baseRef,
                mode: policy.deviationMode,
                state: "running",
                threshold: policy.threshold,
                scorer: scorerLabel(settings),
                writer: writerLabel(settings),
                startedAt: new Date(),
            })
        ).toObject()
        await publish(workbench.id, String(doc._id))
        input.onStart?.(String(doc._id))
        const { getOpencodeClient, runOpencodeShell } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client")
        const client = await getOpencodeClient()
        const head = await runOpencodeShell(client, input.worktree, "git rev-parse HEAD", { timeoutMs: 15_000, signal: input.signal })
        // Worktree ausente ou git com erro: falha da conferência (aviso e o fluxo segue), nunca "sem desvios" (F3).
        if (head.exitCode !== 0) throw new Error(`o git não respondeu no worktree (código ${head.exitCode})`)
        headSha = head.output.trim().split(/\s+/)[0] || null
        // Saída inteira, paginada (o `runOpencodeShell` lê só 20.000 caracteres; revisão da prévia, OPE-234).
        const diff = await runHostCommandFull(client, input.worktree, diffCommand({ worktree: input.worktree, baseRef: input.baseRef, sinceSha: input.sinceSha }), { maxBytes: DIFF_BYTES_MAX, timeoutMs: 60_000, signal: input.signal })
        if (diff.exitCode !== 0) throw new Error(`o git diff falhou (código ${diff.exitCode})`)
        // Cada arquivo é lido à parte: o cortado no teto vira "não avaliado"; só falha se NENHUM pôde ser lido.
        const parsed = parseUnifiedDiff(diff.output)
        if (parsed.unreadable) throw new Error("a saída do git diff não pôde ser lida")
        input.onText?.(diffReadLine(parsed.hunks.length, new Set(parsed.hunks.map((hunk) => hunk.file)).size))
        // Referência: o plano aprovado mais as decisões do dono na triagem dessa versão (OPE-248, regra 1).
        const decisions = input.planVersion !== null ? await decidedReference(workbench.id, input.planVersion) : ""
        // Saída da IA só com o andamento (OPE-249): as notas e explicações por trecho ficam na aba Sentinela.
        const scored = await evaluateHunks({ settings, policy, taskTitle: workbench.taskTitle, planText: input.planText, decisions, hunks: parsed.hunks, approved: await approvedHashes(workbench.id), subject: workbench.taskId, signal: input.signal, onText: input.onText, progressOnly: true }, usage)
        // Cada desvio ganha a explicação do redator (OPE-238); a falha só deixa o card com o código, com aviso.
        const { hunks, missing } = await explainDeviations({ settings, taskTitle: workbench.taskTitle, planText: cutPlan(input.planText), decisions, hunks: scored, subject: workbench.taskId, signal: input.signal, onText: input.onText, progressOnly: true }, usage)
        const counts = deviationCounts(hunks)
        const blocked = counts.deviations > 0 && policy.deviationMode === "pause"
        const outcome: ReviewOutcome = blocked ? "blocked" : counts.deviations + counts.flagged > 0 ? "flagged" : "clear"
        const truncated = parsed.truncated || diff.truncated
        // Trechos sem nota, arquivos não lidos e o diff cortado ficam contados e avisados, nunca em silêncio (F4).
        const note = joinNotes(reviewCoverageNote({ unscored: unscoredHunks(hunks), unreadableFiles: parsed.unreadableFiles }, truncated), explanationMissingNote(missing))
        await SentinelReview.updateOne({ _id: doc._id }, { $set: { state: "done", outcome, headSha, hunks, truncated, excludedFiles: parsed.excludedFiles, unreadableFiles: parsed.unreadableFiles, modelSwitches: usage.switches ?? [], modelsUsed: modelsUsedOf(usage), costUsd: usage.costUsd, finishedAt: new Date() } })
        // Motivo da espera na lista de "Trabalhos em andamento", sem consultar esta coleção.
        await setSentinelCounters(workbench.id, { pendingDeviations: counts.pending })
        await recordAudit({
            userId: getLocalUser().id,
            entidade: SENTINEL_AUDIT_ENTITY,
            entidadeId: String(doc._id),
            acao: AcaoAuditoria.CRIAR,
            depois: { tarefa: workbench.taskCode, conferencia: input.sinceSha ? "correção" : "implementação", trechos: counts.hunks, desvios: counts.deviations, sinalizados: counts.flagged, desfecho: REVIEW_OUTCOME_LABELS[outcome] },
        })
        await publish(workbench.id, String(doc._id))
        return deviationResult({ reviewId: String(doc._id), blocked, counts, headSha, note, switches: usage.switches ?? [], costUsd: usage.costUsd })
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.warn({ workbenchId: workbench.id, reason: message }, "[sentinela] conferência de desvios falhou")
        if (doc) {
            await SentinelReview.updateOne({ _id: doc._id }, { $set: { state: "failed", outcome: "failed", error: message, headSha, modelSwitches: usage.switches ?? [], modelsUsed: modelsUsedOf(usage), costUsd: usage.costUsd, finishedAt: new Date() } }).catch(() => undefined)
            await publish(workbench.id, String(doc._id))
        }
        return { kind: "failed", reviewId: doc ? String(doc._id) : null, headSha, switches: usage.switches ?? [], costUsd: usage.costUsd, message: `O Agente Sentinela não conseguiu conferir os desvios (${message}); a mesa seguiu sem a conferência.` }
    }
}
