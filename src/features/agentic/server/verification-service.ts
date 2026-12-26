import { randomUUID } from "node:crypto"
import { AgenticWorkbench as Mesa, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { githubRequest } from "@/features/github/client"
import { publishAgentic } from "./centrals"
import { cleanHead, contract, publishBranch } from "./verification-branch"
import { canRetryDispatch, type Verification } from "../verification"
import type { CentralConfig, VerificationSettings } from "../schemas"
import { logger } from "@/lib/logger"

const history = () => Mesa.db.getClient().db(Mesa.db.name).collection<{ workbenchId: string; result: Verification }>("agentic_verifications")
export async function supersede(v: Verification, workbenchId: string, remove = false) {
    if (remove) await history().deleteMany({ workbenchId })
    if (v.complement?.runId && ["queued", "running", "rerunning"].includes(v.status))
        await githubRequest(`/repos/${v.repo}/actions/runs/${v.complement.runId}/cancel`, { method: "POST" }).catch(() => undefined)
    if (v.runId && v.source !== "pr" && ["queued", "running", "rerunning"].includes(v.status)) {
        await githubRequest(`/repos/${v.repo}/actions/runs/${v.runId}/cancel`, { method: "POST" }).catch(() =>
            logger.warn({ workbenchId }, "Não foi possível cancelar a execução superada"),
        )
    }
}
export async function pastVerifications(workbenchId: string) {
    return (await history().find({ workbenchId }).sort({ _id: -1 }).limit(30).toArray()).map((row) => row.result)
}
type EnqueueBuild = (verification: Verification, filter: Record<string, unknown>) => Promise<boolean>
export async function saveVerification(doc: IAgenticWorkbench, next: Verification, enqueue?: EnqueueBuild) {
    const v = doc.verification
    const filter = {
            _id: doc._id,
            deletionRequestedAt: null,
            stage: doc.stage,
            pendingTurn: null,
            turnClaim: null,
            ...(v
                ? {
                      "verification.id": v.id,
                      "verification.sha": v.sha,
                      "verification.status": v.status,
                      "verification.runAttempt": v.runAttempt ?? null,
                      "verification.runId": v.runId ?? null,
                      "verification.complement.runId": v.complement?.runId ?? null,
                      "verification.complement.runAttempt": v.complement?.runAttempt ?? null,
                      "verification.retries": v.retries,
                      "verification.dispatch.phase": v.dispatch?.phase ?? null,
                      "verification.dispatch.at": v.dispatch?.at ?? null,
                      "verification.reruns": v.reruns ?? null,
                  }
                : { verification: null }),
        }
    if (enqueue) {
        if (!(await enqueue(next, filter))) return false
        doc.stage = 'build_queued'
        doc.runState = 'idle'
    } else if (!(await Mesa.updateOne(filter,{ $set: { verification: next, updatedAt: new Date() } })).modifiedCount) return false
    const workbenchId = String(doc._id)
    if (v && (v.id !== next.id || (next.status === "rerunning" && v.status !== "rerunning"))) {
        // Só consulta: uma falha aqui não pode derrubar o build que está reservando a verificação.
        try {
            await history().insertOne({ workbenchId, result: v })
        } catch {
            logger.warn({ workbenchId }, "Não foi possível guardar o histórico da verificação")
        }
        if (v.sha !== next.sha) await supersede(v, workbenchId)
    }
    doc.verification = next
    if (!enqueue) await publishAgentic({ workbenchId, centralId: doc.centralId, taskId: doc.taskId })
    return true
}

export async function startVerification(
    doc: IAgenticWorkbench,
    config: CentralConfig,
    settings: VerificationSettings,
    repo: string | null,
    limit: number | null,
    attempt?: string,
    enqueue?: EnqueueBuild,
) {
    const old = doc.verification
    if (!settings.enabled || doc.kind === "plugin" || !doc.worktreePath || !doc.branch) {
        if (old && !settings.enabled) await Mesa.updateOne({ _id: doc._id, "verification.id": old.id }, { $set: { verification: null } })
        return
    }
    const branch = doc.branch,
        remote = !!attempt
    const workflow = remote ? config.environment.githubWorkflow : settings.workflow
    const sha = repo ? await cleanHead(doc.worktreePath, branch) : ""
    if (
        old &&
        old.sha === sha &&
        old.repo === repo &&
        old.branch === branch &&
        old.workflow === workflow &&
        old.status !== "unavailable" &&
        old.status !== "stale" &&
        (!(old.status === "failed" && !old.runId) || canRetryDispatch(old))
    ) {
        if (old.status === "correcting") throw new Error("A correção precisa gerar um novo commit.")
        if (remote && old.attempt !== attempt && old.imageOnly === false) {
            if (old.status === 'passed' && old.source === 'preview' && old.runId && old.attempt && /^[\w-]+$/.test(old.attempt) && /^\d+$/.test(String(old.runId)) && /^[a-f0-9]{40}$/.test(sha)) {
                return `recover:${old.runId}:${old.attempt}:${sha}` as const
            }
            throw new Error(IMAGE_ONLY_UNAVAILABLE)
        }
        if (canRetryDispatch(old)) await retryDispatch(doc, old)
        if (old.dispatch?.phase === "reserved") await resumeDispatch(doc, old)
        if (!remote) return
        if (old.attempt === attempt) return "integrated"
        return "image"
    }
    const v: Verification = {
        id: randomUUID(),
        repo: repo ?? "",
        branch,
        workflow,
        sha,
        source: remote ? "preview" : doc.pr?.state === "open" ? "pr" : "workflow",
        attempt,
        startedAt: new Date().toISOString(),
        expected: [],
        status: "queued",
        jobs: [],
        retries: 0,
        ciFixAttempts: old?.ciFixAttempts ?? 0,
        limit,
    }
    let spec
    try {
        spec = repo ? await contract(repo, workflow, settings, remote, branch) : null
    } catch {
        if (remote) throw new Error("Não foi possível conferir o workflow da prévia. Verifique a integração GitHub.")
        await saveVerification(doc, {
            ...v,
            status: "failed",
            kind: "unknown",
            message: "Falha de acesso ao GitHub. Confira as permissões e gere nova prévia.",
        })
        return
    }
    if (remote && [spec?.ref, "main", config.git.prTargetBranch, config.git.baseBranch].includes(branch))
        throw new Error("A prévia não pode publicar a branch base ou de destino.")
    if (!spec || !repo || [spec.ref, "main", config.git.prTargetBranch, config.git.baseBranch].includes(branch)) {
        await saveVerification(doc, {
            ...v,
            status: "unavailable",
            message: `${workflow}: repositório ou workflow incompatível. Confira o disparo manual, os jobs e os gatilhos. Aprovação sem CI prévio.`,
        })
        return
    }
    v.expected = spec.expected
    v.validationSteps = spec.validationSteps
    v.imageOnly = spec.imageOnly
    if (spec.complement) v.complement = { ...spec.complement, startedAt: v.startedAt }
    if (!remote || v.complement) v.dispatch = { phase: "reserved", ref: spec.ref, revision: spec.revision, at: v.startedAt }
    if (!(await saveVerification(doc, v, enqueue))) throw new Error("A mesa mudou durante a reserva do CI.")
    if (v.dispatch) await resumeDispatch(doc, v)
    if (remote) return "integrated"
}

export const IMAGE_ONLY_UNAVAILABLE =
    "Este workflow não permite reconstruir só a imagem. Para evitar repetir a suíte, mantenha a prévia atual ou gere uma prévia de outro commit."

export async function retryDispatch(doc: IAgenticWorkbench, old: Verification) {
    if (!old.dispatch || !canRetryDispatch(old)) return
    // Reconferir a janela anterior antes de repetir um disparo sem resposta.
    const target = old.complement ? { ...old, ...old.complement, source: "workflow" as const, runId: old.complement.runId } : old
    const found = old.dispatch.phase === "sending" ? await (await import("./verification-watch")).findRun(target) : null
    const at = new Date().toISOString()
    const retry: Verification = {
        ...old,
        status: "queued",
        kind: undefined,
        message: undefined,
        dispatch: { ...old.dispatch, at, phase: found ? "confirmed" : "reserved" },
        ...(old.complement ? { complement: { ...old.complement, runId: found?.id } } : { runId: found?.id }),
    }
    if (!(await saveVerification(doc, retry))) throw new Error("A mesa mudou durante a retomada do CI.")
    if (!found) await resumeDispatch(doc, retry)
}

export async function resumeDispatch(doc: IAgenticWorkbench, v: Verification) {
    const dispatch = v.dispatch
    if (dispatch?.phase !== "reserved" || !doc.worktreePath || doc.branch !== v.branch) return
    const { repo, branch, sha } = v
    try {
        if ((await cleanHead(doc.worktreePath, branch)) !== sha) {
            await saveVerification(doc, { ...v, status: "stale" })
            return
        }
        await publishBranch(doc.worktreePath, branch, repo, sha, dispatch.ref, dispatch.revision)
    } catch {
        await saveVerification(doc, {
            ...v,
            dispatch: { ...dispatch, phase: "rejected" },
            status: "failed",
            kind: "unknown",
            message: "Publicação recusada. Confira origin, alterações nos workflows e a branch.",
        })
        return
    }
    const at = new Date().toISOString()
    const sending: Verification = { ...v, dispatch: { ...dispatch, phase: v.source === "pr" ? "confirmed" : "sending", at } }
    if (!(await saveVerification(doc, sending)) || v.source === "pr") return
    let runId: number | undefined
    try {
        const run = await githubRequest<{ workflow_run_id: number }>(`/repos/${repo}/actions/workflows/${v.complement?.workflow ?? v.workflow}/dispatches`, {
            method: "POST",
            apiVersion: "2026-03-10",
            body: { ref: branch },
        })
        runId = run?.workflow_run_id
    } catch (error) {
        if (
            error instanceof Error &&
            "code" in error &&
            ["NOT_CONFIGURED", "UNAUTHENTICATED", "FORBIDDEN", "REJECTED", "RATE_LIMITED", "NOT_FOUND"].includes(String(error.code))
        ) {
            await saveVerification(doc, {
                ...sending,
                status: "failed",
                kind: "unknown",
                dispatch: { ...dispatch, at, phase: "rejected" },
                message: "O GitHub recusou o disparo. Confira as permissões e tente novamente na aba Verificações.",
            })
            return
        }
    }
    if (!runId) return saveVerification(doc, { ...sending, message: "Disparo sem confirmação. Procurando a execução no GitHub." })
    await saveVerification(doc, {
        ...sending,
        dispatch: { ...dispatch, at, phase: "confirmed" },
        ...(v.complement ? { complement: { ...v.complement, runId } } : { runId }),
    })
}
