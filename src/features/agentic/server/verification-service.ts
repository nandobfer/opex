import { randomUUID } from "node:crypto"
import { AgenticWorkbench as Mesa, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { githubRequest } from "@/features/github/client"
import { publishAgentic } from "./centrals"
import { cleanHead, contract, publishBranch } from "./verification-branch"
import type { Verification } from "../verification"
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
export async function saveVerification(doc: IAgenticWorkbench, next: Verification) {
    const v = doc.verification
    const result = await Mesa.updateOne(
        {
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
                  }
                : { verification: null }),
        },
        { $set: { verification: next, updatedAt: new Date() } },
    )
    if (!result.modifiedCount) return false
    const workbenchId = String(doc._id)
    if (v && (v.id !== next.id || (next.status === "rerunning" && v.status !== "rerunning"))) {
        await history().insertOne({ workbenchId, result: v })
        if (v.sha !== next.sha) await supersede(v, workbenchId)
    }
    doc.verification = next
    await publishAgentic({ workbenchId, centralId: doc.centralId, taskId: doc.taskId })
    return true
}

export async function startVerification(
    doc: IAgenticWorkbench,
    config: CentralConfig,
    settings: VerificationSettings,
    repo: string | null,
    limit: number | null,
    attempt?: string,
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
        !(old.status === "failed" && !old.runId)
    ) {
        if (old.status === "correcting") throw new Error("A correção precisa gerar um novo commit.")
        return remote && old.attempt !== attempt && old.imageOnly !== false ? "image" : remote ? "integrated" : undefined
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
    v.imageOnly = spec.imageOnly
    if (spec.complement) v.complement = { ...spec.complement, startedAt: v.startedAt }
    if (!(await saveVerification(doc, v))) throw new Error("A mesa mudou durante a reserva do CI.")
    if (remote && !v.complement) return "integrated"
    try {
        await publishBranch(doc.worktreePath, branch, repo, sha, spec.ref, spec.revision)
    } catch {
        if (remote) throw new Error("Não foi possível publicar a branch para verificar o TypeScript.")
        await saveVerification(doc, {
            ...v,
            status: "failed",
            kind: "unknown",
            message: "Publicação recusada. Confira origin, alterações nos workflows e a branch.",
        })
        return
    }
    if (v.source === "pr") return
    try {
        const run = await githubRequest<{ workflow_run_id: number }>(`/repos/${repo}/actions/workflows/${v.complement?.workflow ?? workflow}/dispatches`, {
            method: "POST",
            apiVersion: "2026-03-10",
            body: { ref: branch },
        })
        if (run?.workflow_run_id)
            await saveVerification(
                doc,
                v.complement ? { ...v, complement: { ...v.complement, runId: run.workflow_run_id } } : { ...v, runId: run.workflow_run_id },
            )
    } catch {
        await saveVerification(doc, { ...v, message: "Disparo sem confirmação. Procurando a execução no GitHub." })
    }
    if (remote) return "integrated"
}
