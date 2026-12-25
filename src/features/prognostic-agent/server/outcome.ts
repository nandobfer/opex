import { PrognosticHealth, PrognosticProposal, PrognosticRun, type IPrognosticProposal, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { publishAppEvent } from "@/lib/pusher/channels"
import { PROGNOSTIC_HEALTH_EVENT } from "../constants"
import { loadNodeStates } from "@/features/epics/server/states"
import { taskKey } from "@/features/epics/keys"
import { matchProposal, repeatedFingerprint } from "../logic/proposals"
import { settleMonitor } from "../monitor/server/settle"
import { hostRunCost, opexRunCost } from "./costs"

/** Efeitos de uma análise encerrada: custo, saúde e propostas. Pode ser repetido sem duplicar nada. */

const UNSETTLED_NOTE = "Uma chamada ao modelo terminou sem informar o consumo: o custo total é desconhecido e pode ser maior que o registrado."

const isDuplicate = (error: unknown) => (error as { code?: number } | null)?.code === 11000

export async function refreshCost(run: Pick<IPrognosticRun, "_id" | "config">): Promise<void> {
    const id = String(run._id)
    const current = await PrognosticRun.findById(id).select({ reportedUsd: 1, calls: 1 }).lean<Pick<IPrognosticRun, "reportedUsd" | "calls"> | null>()
    if (!current) return
    const { started, settled } = current.calls
    // Só é zero quando nada foi enviado ao modelo; uma chamada sem consumo informado pode ter sido cobrada.
    const cost = started === 0 ? { tableUsd: 0, effectiveUsd: 0, estimatedUsd: null, note: "Nenhum uso de IA." } : run.config.settings.engine === "opencode" ? hostRunCost(current.reportedUsd) : await opexRunCost(id)
    await PrognosticRun.updateOne({ _id: id }, { $set: { cost: started > settled ? { ...cost, tableUsd: null, effectiveUsd: null, note: UNSETTLED_NOTE } : cost } })
}

async function applyHealth(run: IPrognosticRun): Promise<void> {
    const runId = String(run._id)
    const at = run.finishedAt ?? new Date()
    const decisions = new Map(run.health.map((decision) => [decision.taskId, decision]))
    await Promise.all(
        run.scope.deliveries.map(async ({ taskId }) => {
            const id = `${run.epicId}|${taskId}`
            const decision = decisions.get(taskId)
            await PrognosticHealth.updateOne({ _id: id }, { $setOnInsert: { epicId: run.epicId, taskId, result: null, lastAttempt: null } }, { upsert: true }).catch((error: unknown) => {
                if (!isDuplicate(error)) throw error
            })
            const reason = decision?.reason || run.message || "A análise terminou sem avaliar esta entrega."
            // Uma aplicação atrasada nunca passa por cima de uma análise mais nova.
            await PrognosticHealth.updateOne({ _id: id, $or: [{ lastAttempt: null }, { "lastAttempt.at": { $lte: at } }] }, { $set: { lastAttempt: { runId, status: run.status, at, reason } } })
            if (run.status !== "completed" || !decision?.state) return
            await PrognosticHealth.updateOne({ _id: id, $or: [{ result: null }, { "result.at": { $lte: at } }] }, { $set: { result: { state: decision.state, reason: decision.reason, runId, at, windowTo: run.window.to } } })
        }),
    )
}

/** Tarefas criadas por propostas que já chegaram à branch de destino. */
async function deliveredTasks(proposals: readonly IPrognosticProposal[]): Promise<Set<string>> {
    const ids = proposals.flatMap(({ status, createdTaskId }) => (status === "accepted" && createdTaskId ? [createdTaskId] : []))
    if (ids.length === 0) return new Set()
    const states = await loadNodeStates(ids.map(taskKey))
    return new Set(ids.filter((id) => states.get(taskKey(id))?.proof.delivered))
}

async function applyProposals(run: IPrognosticRun): Promise<void> {
    const runId = String(run._id)
    const at = run.finishedAt ?? new Date()
    if (run.proposals.length === 0) return
    const saved = await PrognosticProposal.find({ epicId: run.epicId }).sort({ createdAt: -1 }).lean<IPrognosticProposal[]>()
    const delivered = await deliveredTasks(saved)
    /** Uma proposta recebe no máximo uma sugestão desta análise. */
    const used = new Set<string>()
    for (const { fingerprint: written, ...draft } of run.proposals) {
        const match = matchProposal({ ...draft, fingerprint: written }, saved, { runId, delivered, used })
        const known = saved.some((proposal) => proposal.fingerprint === written)
        const fingerprint = match?.fingerprint ?? (known ? repeatedFingerprint(written, runId) : written)
        used.add(fingerprint)
        const target = { epicId: run.epicId, fingerprint }
        await PrognosticProposal.updateOne(target, { $setOnInsert: { ...draft, runId, status: "open", seenIn: [], latest: null, createdAt: at } }, { upsert: true }).catch((error: unknown) => {
            if (!isDuplicate(error)) throw error
        })
        await PrognosticProposal.updateOne({ ...target, runId: { $ne: runId } }, { $addToSet: { seenIn: runId } })
        if (draft.signalKey) await PrognosticProposal.updateOne({ ...target, signalKey: null }, { $set: { signalKey: draft.signalKey } })
        // Depois de aprovada, a proposta guarda o texto que virou tarefa.
        // A versão mais recente aponta para os achados da própria análise; uma aplicação atrasada não a substitui.
        await PrognosticProposal.updateOne({ ...target, status: { $in: ["open", "discarded"] }, $or: [{ latest: null }, { "latest.at": { $lte: at } }] }, { $set: { latest: { ...draft, runId, appVersion: run.appVersion, at } } })
    }
}

export async function applyOutcome(run: IPrognosticRun): Promise<void> {
    await refreshCost(run)
    await applyHealth(run)
    if (run.status === "completed") await applyProposals(run)
    await settleMonitor(run)
    await PrognosticRun.updateOne({ _id: run._id }, { $set: { applied: true } })
    await publishAppEvent(PROGNOSTIC_HEALTH_EVENT, { epicId: run.epicId })
}
