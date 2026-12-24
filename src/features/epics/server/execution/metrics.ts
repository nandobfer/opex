import { AgentRun } from "@/lib/db/models/AgentMetrics"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { TaskDelivery } from "@/lib/db/models/Epic"
import { TimeLog } from "@/lib/db/models/TimeLog"
import { COUNTED_RUN } from "@/features/agent-metrics/server/exclusions"
import { epicMetrics, type EpicMetrics } from "../../execution/metrics"
import { wavesOf } from "../../graph/waves"
import { parseBlockerKey } from "../../keys"
import { loadExecutionSnapshot } from "./snapshot"

export interface EpicMetricsDto extends EpicMetrics {
    epicId: string
    fetchedAt: string
}

interface RunGroup {
    _id: { taskId: string; kind: string }
    count: number
    input: number
    output: number
    cost: number
    withTokens: number
    withCost: number
}

const present = (field: string) => ({ $sum: { $cond: [{ $eq: [{ $ifNull: [field, null] }, null] }, 0, 1] } })

/**
 * Indicadores do épico, só do banco local. Tokens, custos e revisões vêm apenas de `agent_runs`, que já recebe os períodos
 * das mesas: somar também os apontamentos contaria duas vezes.
 */
export async function getEpicMetrics(epicId: string, now = new Date()): Promise<EpicMetricsDto> {
    const snapshot = await loadExecutionSnapshot(epicId)
    const ids = snapshot.items.map((item) => item.id)
    const [workbenches, deliveries, logs, runs] = ids.length
        ? await Promise.all([
              AgenticWorkbench.find({ taskId: { $in: ids } }).select({ taskId: 1, startedAt: 1 }).lean(),
              TaskDelivery.find({ key: { $in: snapshot.items.map((item) => item.node.key) } }).select({ key: 1, prs: 1 }).lean(),
              TimeLog.find({ taskId: { $in: ids } }).select({ taskId: 1, workbenchId: 1, startTime: 1, duration: 1 }).lean(),
              AgentRun.aggregate<RunGroup>([
                  { $match: { ...COUNTED_RUN, taskId: { $in: ids } } },
                  { $group: { _id: { taskId: "$taskId", kind: "$kind" }, count: { $sum: 1 }, input: { $sum: "$inputTokens" }, output: { $sum: "$outputTokens" }, cost: { $sum: "$costUsd" }, withTokens: present("$inputTokens"), withCost: present("$costUsd") } },
              ]),
          ])
        : [[], [], [], []]
    const startedAt = new Map(workbenches.map((workbench) => [workbench.taskId, workbench.startedAt]))
    const { waves } = wavesOf(snapshot.items.map((item) => item.node), snapshot.edges)

    const metrics = epicMetrics(
        {
            deliveries: snapshot.items.map((item) => {
                const started = startedAt.get(item.id)
                return { key: item.node.key, taskId: item.id, counted: item.node.counted, concluded: item.node.concluded, delivered: item.node.delivered, estimateHours: item.node.estimateHours, mergedAt: item.mergedAt, startedAt: started ? new Date(started).toISOString() : null }
            }),
            waves,
            mergedPrs: deliveries.flatMap((delivery) => {
                const ref = parseBlockerKey(delivery.key)
                return ref?.kind === "task" ? delivery.prs.filter((pr) => pr.state === "merged").map((pr) => ({ taskId: ref.id, repo: pr.repo, number: pr.number })) : []
            }),
            // O período em aberto conta até agora.
            periods: logs.map((log) => ({ taskId: log.taskId, minutes: log.duration ?? Math.max(0, (now.getTime() - new Date(log.startTime).getTime()) / 60_000), agentic: log.workbenchId !== null })),
            runs: runs.map((run) => ({ taskId: run._id.taskId, kind: run._id.kind, count: run.count, tokens: run.withTokens ? run.input + run.output : null, costUsd: run.withCost ? run.cost : null })),
        },
        now,
    )
    return { epicId, ...metrics, fetchedAt: now.toISOString() }
}
