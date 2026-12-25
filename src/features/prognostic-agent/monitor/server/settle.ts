import type { IPrognosticRun } from "@/lib/db/models/Prognostic"
import { PrognosticMonitor, type IPrognosticMonitor } from "@/lib/db/models/PrognosticMonitor"
import { listFacts } from "../../server/fact-store"
import { FREQUENCY_MS, RETRY_LATER_MS } from "../constants"
import { noticesOf } from "../logic/notices"
import { consideredUntil, retryKey } from "../logic/schedule"
import { addNotices, publishMonitor } from "./events"

/** Fim de uma análise de um épico acompanhado: avisos e próxima avaliação. Pode ser repetido sem duplicar nada. */

type Outcome = Pick<IPrognosticRun, "_id" | "key" | "epicId" | "status" | "message" | "window" | "report" | "comparisons" | "checks">

/** O que muda na agenda quando a análise pedida pela rotina termina. */
export function afterRun({ config, attempt }: Pick<IPrognosticMonitor, "config" | "attempt">, run: Pick<Outcome, "_id" | "status" | "message" | "window" | "checks">, now: Date): Partial<IPrognosticMonitor> {
    const later = (ms: number) => new Date(now.getTime() + ms)
    if (run.status === "no_evidence") {
        const nextAt = later(RETRY_LATER_MS)
        return { attempt: null, checks: run.checks, checkedAt: now, wait: { reason: "evidence", message: "Nenhuma entrega teve base suficiente na coleta.", nextAt }, nextAt }
    }
    const broken = run.status === "failed" || run.status === "interrupted"
    // Uma única nova tentativa, com os dados, a cobrança e o orçamento conferidos de novo pela rotina.
    if (broken && attempt && !attempt.retryOf) return { attempt: { ...attempt, key: retryKey(attempt.key), at: now, retryOf: String(run._id) }, wait: null, nextAt: now }
    const nextAt = later(FREQUENCY_MS(config.frequencyDays))
    return {
        attempt: null,
        publication: null,
        // Zerado: a próxima passada já procura as publicações que ficaram para o ciclo seguinte.
        publicationsReadAt: null,
        consideredUntil: new Date(consideredUntil(new Date(run.window.to).getTime(), config.observation, config.minIntervalHours)),
        ...(run.status === "completed" ? { checks: run.checks, checkedAt: now } : {}),
        wait: broken ? { reason: "failure", message: run.message ?? "A análise falhou duas vezes.", nextAt } : null,
        nextAt,
    }
}

export const failureNotice = (epicId: string, run: Pick<Outcome, "_id" | "key">, message: string) => ({ key: `${epicId}|failure|${run.key}`, kind: "failure" as const, title: "A reavaliação automática falhou", message, severity: null, runId: String(run._id), findingId: null })

export async function settleMonitor(run: Outcome, now = new Date()): Promise<void> {
    const monitor = await PrognosticMonitor.findById(run.epicId).lean<IPrognosticMonitor | null>()
    if (!monitor || monitor.state === "disabled") return
    const runId = String(run._id)
    if (run.status === "completed" && run.report) {
        const facts = new Map((await listFacts(runId)).map((fact) => [fact.id, fact]))
        await addNotices(run.epicId, noticesOf({ epicId: run.epicId, runId, findings: run.report.findings, comparisons: run.comparisons ?? [], facts, minimum: monitor.config.noticeSeverity }), now)
    }
    if (monitor.attempt?.key === run.key) {
        const next = afterRun(monitor, run, now)
        const saved = await PrognosticMonitor.updateOne({ _id: run.epicId, "attempt.key": run.key }, { $set: { ...next, updatedAt: now } })
        if (saved.modifiedCount > 0 && next.wait?.reason === "failure") {
            await addNotices(run.epicId, [failureNotice(run.epicId, run, next.wait.message)], now)
        }
    }
    await publishMonitor(run.epicId)
}
