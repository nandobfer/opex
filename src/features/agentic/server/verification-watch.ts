import { dbConnect } from "@/lib/db"
import { isPreviewInstance } from "@/lib/instance"
import { logger } from "@/lib/logger"
import { AgenticWorkbench as Mesa, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { githubRequest, githubRequestText } from "@/features/github/client"
import { evaluateJobs, failureKind, type Verification } from "../verification"
import { failureExcerpt, type GithubJob } from "../github-run-log"
import { resumeDispatch, saveVerification } from "./verification-service"
import { ciFailureState, ciFixDecision } from "../ci"
import { loadCentral } from "./centrals"
import { loadAgenticSettings } from "./settings"
import { resolveCentralCi } from "../logic"

interface Run {
    id: number
    run_attempt: number
    head_sha: string
    head_branch: string
    display_title: string
    event: string
    status: string
    created_at: string
    path: string
}
export function matchesRun(v: Verification, r: Run) {
    return (
        r.path === `.github/workflows/${v.workflow}` &&
        r.event === (v.source === "pr" ? "pull_request" : "workflow_dispatch") &&
        (v.source === "preview" ? r.display_title === `preview-${v.attempt}` : r.head_sha === v.sha && r.head_branch === v.branch)
    )
}
export async function findRun(v: Verification) {
    const base = `/repos/${v.repo}/actions`
    if (v.runId) {
        const run = await githubRequest<Run>(`${base}/runs/${v.runId}`)
        return matchesRun(v, run) ? run : null
    }
    const query = v.source === "preview" ? "event=workflow_dispatch" : `head_sha=${v.sha}&branch=${encodeURIComponent(v.branch)}`
    const { workflow_runs } = await githubRequest<{ workflow_runs: Run[] }>(`${base}/workflows/${v.workflow}/runs?per_page=100&${query}`)
    const matches = workflow_runs.filter(
        (r) => matchesRun(v, r) && (v.source !== "workflow" || Date.parse(r.created_at) >= Date.parse(v.dispatch?.at ?? v.startedAt) - 5000),
    )
    if (matches.length > 1 || (!matches.length && workflow_runs.length === 100)) throw new Error("Execução ambígua")
    return matches.length === 1 ? matches[0] : null
}
export async function rerun(doc: IAgenticWorkbench, v: Verification) {
    if (!v.runId || v.status !== "failed" || v.waitingFix) return
    // Após o prazo, uma confirmação tardia pode ter chegado antes do clique manual.
    if (v.reruns?.length) {
        const pending: NonNullable<Verification['reruns']> = []
        for (const intent of v.reruns) {
            const target = v.complement?.runId === intent.id ? {...v,...v.complement,source:'workflow' as const} : v
            const run = await findRun(target)
            if (!run || run.id !== intent.id || run.run_attempt < intent.attempt) throw new Error('Tentativa não confirmada.')
            if (run.run_attempt === intent.attempt) pending.push({id:intent.id,attempt:intent.attempt})
        }
        const resumed:Verification = {...v,status:'rerunning',reruns:pending,finishedAt:undefined,message:undefined,retries:v.retries+Number(pending.length>0)}
        if (await saveVerification(doc,resumed)) await sendRetries(doc,resumed,pending.map(r=>r.id))
        return
    }
    const reruns = retryRuns(v).map((id) => ({ id, attempt: (id === v.runId ? v.runAttempt : v.complement?.runAttempt) ?? 1 }))
    if (!reruns.length) return
    const next: Verification = { ...v, reruns, status: "rerunning", retries: v.retries + 1, finishedAt: undefined, message: undefined }
    if (!(await saveVerification(doc, next))) return
    await sendRetries(
        doc,
        next,
        reruns.map((r) => r.id),
    )
}
const confirmationMs = 180_000
async function sendRetries(doc: IAgenticWorkbench, v: Verification, pending: number[]) {
    let state = v
    for (const id of pending) {
        const intent = state.reruns?.find((r) => r.id === id)
        if (!intent || (intent.sentAt && Date.now() - Date.parse(intent.sentAt) >= confirmationMs)) {
            await saveVerification(doc, {
                ...state,
                status: "failed",
                kind: "infrastructure",
                message: "O GitHub não confirmou a reexecução. Confira a execução e tente novamente.",
            })
            return
        }
        if (intent.sentAt) continue
        state = { ...state, reruns: state.reruns?.map((r) => (r.id === id ? { ...r, sentAt: new Date().toISOString() } : r)) }
        if (!(await saveVerification(doc, state))) return
        // Uma resposta perdida também pode significar que o GitHub já aceitou o POST.
        try {
            await githubRequest(`/repos/${v.repo}/actions/runs/${id}/rerun-failed-jobs`, { method: "POST" })
        } catch {
            logger.warn({ runId: id }, "Reexecução sem resposta. Aguardando confirmação da tentativa no GitHub.")
        }
    }
}
function retryRuns(v: Verification) {
    const failed = v.expected.filter((name) => !v.jobs.some((j) => j.name === name && j.conclusion === "success"))
    return [...new Set(failed.map((name) => (v.complement?.name === name ? v.complement.runId : v.runId)))].filter((id): id is number => !!id)
}

async function runJobs(v: Verification, run: Run, names: string[]) {
    const { jobs } = await githubRequest<{ jobs: (GithubJob & { run_attempt?: number })[] }>(
        `/repos/${v.repo}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`,
    )
    // A reexecução dos jobs falhos mantém os sucessos anteriores do mesmo run.
    return jobs
        .filter(
            (j) =>
                names.includes(j.name) &&
                (!j.run_attempt || j.run_attempt === run.run_attempt || (j.run_attempt < run.run_attempt && j.conclusion === "success")),
        )
        .map((j) => ({ ...j, runId: run.id }))
}
export async function reconcile(doc: IAgenticWorkbench): Promise<unknown> {
    const v = doc.verification
    if (!v) return
    if (v.status === "queued" && v.dispatch?.phase === "reserved") return resumeDispatch(doc, v)
    if (v.status === "failed") {
        if (v.kind === "infrastructure" && !v.retries) return rerun(doc, v)
        if (
            !v.waitingFix ||
            !(
                (doc.stage === "preview" && doc.runState === "idle") ||
                (doc.stage === "building" && doc.runState === "failed" && doc.failedImageVerification === v.id)
            )
        )
            return
        const { fixVerification } = await import("./workflow")
        return fixVerification(String(doc._id), v.id)
    }
    const run = await findRun(v)
    if (!run) {
        if (v.source === "workflow" && !v.runId && Date.now() - Date.parse(v.dispatch?.at ?? v.startedAt) > confirmationMs && v.status !== "rerunning")
            await saveVerification(doc, {
                ...v,
                status: "failed",
                kind: "unknown",
                message: "Execução sem identificação segura. Confira a integração e gere nova prévia.",
            })
        return
    }
    const extra = v.complement
    const types = extra ? await findRun({ ...v, ...extra, source: "workflow", runId: extra.runId }) : null
    if (extra && !types) {
        if (v.dispatch?.phase === "sending" && Date.now() - Date.parse(v.dispatch.at) > confirmationMs) {
            await saveVerification(doc, {
                ...v,
                runId: run.id,
                status: "failed",
                kind: "unknown",
                message: "Não foi possível confirmar o disparo do TypeScript. Confira a integração e tente novamente.",
            })
            return
        }
        if (!v.runId || !v.message) await saveVerification(doc, { ...v, runId: run.id, message: "Aguardando a identificação da execução de TypeScript." })
        return
    }
    if (v.status === "rerunning") {
        const intents = v.reruns ?? retryRuns(v).map((id) => ({ id, attempt: (id === run.id ? v.runAttempt : extra?.runAttempt) ?? 1 }))
        const pending = intents.filter((r) => (r.id === run.id ? run.run_attempt : (types?.run_attempt ?? 0)) <= r.attempt)
        if (pending.length)
            return sendRetries(
                doc,
                v,
                pending.map((r) => r.id),
            )
    }
    if (run.run_attempt < (v.runAttempt ?? 1) || (types && types.run_attempt < (extra?.runAttempt ?? 1))) return
    const selected = await runJobs(
        v,
        run,
        v.expected.filter((n) => n !== extra?.name),
    )
    if (types && extra) selected.push(...(await runJobs(v, types, [extra.name])))
    const status = evaluateJobs(v.expected, selected, run.status === "completed" && (!types || types.status === "completed"))
    const next: Verification = {
        ...v,
        reruns: undefined,
        dispatch: v.dispatch ? { ...v.dispatch, phase: "confirmed" } : undefined,
        status,
        runId: run.id,
        runAttempt: run.run_attempt,
        message: undefined,
        jobs: selected.map(({ id, name, status, conclusion, started_at, completed_at, runId }) => ({
            id,
            name,
            status,
            conclusion,
            started_at,
            completed_at,
            html_url: `https://github.com/${v.repo}/actions/runs/${runId}/job/${id}`,
        })),
    }
    if (extra && types) next.complement = { ...extra, runId: types.id, runAttempt: types.run_attempt }
    if (status === "passed" || status === "failed") next.finishedAt = new Date().toISOString()
    if (status === "passed") Object.assign(next, { ciFixAttempts: 0, ciFixLimitNotified: false, ciFixKey: undefined, kind: undefined })
    if (status === "failed") {
        for (const job of next.jobs.filter((j) => j.conclusion === "failure")) {
            const log = await githubRequestText(`/repos/${v.repo}/actions/jobs/${job.id}/logs`).catch(() => "")
            const snippet =
                failureExcerpt(
                    selected.filter((j) => j.id === job.id),
                    new Map([[job.id, log]]),
                ) || log.slice(-3000)
            job.output = {
                summary: snippet
                    .replace(
                        /^.*(?:token|secret|password|authorization|private.key|api.key|cookie|bearer |gh[pousr]_|github_pat_|\w+:\/\/\S+@).*$/gim,
                        "[oculto]",
                    )
                    .slice(-4000),
            }
        }
        next.kind = failureKind(
            next.jobs.map((j) => ({ ...j, steps: selected.find((s) => s.id === j.id)?.steps })),
            v.validationSteps,
        )
        const ci = resolveCentralCi((await loadAgenticSettings()).settings.ci, (await loadCentral(doc.centralId)).config.git)
        const decision = ciFixDecision(v, ci, v.sha, ciFailureState(next.jobs).failures)
        next.waitingFix = next.kind === "code" && decision.action === "fix"
        if (next.kind === "code" && decision.action === "limit") {
            next.ciFixLimitNotified = true
            next.message = "Limite de correções atingido. Revise as falhas antes de aprovar."
        } else if (next.kind === "unknown") next.message = "Resultado incompleto ou falha inconclusiva. Confira os jobs."
        else if (next.kind === "infrastructure") next.message = "Falha de infraestrutura do GitHub."
    }
    if (JSON.stringify(next) !== JSON.stringify(v) && (await saveVerification(doc, next)) && status === "failed") await reconcile(doc)
}

export async function watchVerifications() {
    if (isPreviewInstance()) return "Prévia"
    await dbConnect()
    const docs = await Mesa.find({
        stage: { $in: ["building", "build_queued", "preview"] },
        deletionRequestedAt: null,
        pendingTurn: null,
        $or: [
            { "verification.status": { $in: ["running", "queued", "rerunning"] } },
            { "verification.waitingFix": true },
            { "verification.status": "failed", "verification.kind": "infrastructure", "verification.retries": 0 },
        ],
    }).lean()
    for (const doc of docs) {
        try {
            await reconcile(doc)
        } catch {
            logger.warn({ workbenchId: String(doc._id) }, "Falha ao acompanhar verificações da mesa")
            const v = doc.verification
            if (v && !v.message)
                await saveVerification(doc, {
                    ...v,
                    message: "Não foi possível atualizar o CI. Confira o acesso ao GitHub. O acompanhamento continuará automaticamente.",
                }).catch(() => false)
        }
    }
    return `${docs.length} verificações acompanhadas`
}
