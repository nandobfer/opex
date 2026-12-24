import type { PipelineStage } from "mongoose"
import { ObservabilityOperation } from "@/lib/db/models/Observability"
import { READ_TIMEOUT_MS, type ObservabilityEnvironment } from "../constants"

/**
 * Hipóteses de vínculo entre operação e entrega: a operação foi medida pela primeira vez na versão que trouxe a entrega.
 * É só um indício, porque outra entrega da mesma versão pode ser a responsável. Nunca entra em total nem é gravada.
 */
export interface Hypothesis {
    operation: string
    taskId: string
    releaseId: string
    /** Entregas da mesma versão: quanto mais, mais fraca a hipótese. */
    candidates: number
}

export interface HypothesisSearch {
    project: string
    environment: ObservabilityEnvironment
    operations: readonly string[]
    /** Entregas e a versão que trouxe cada uma. */
    brought: readonly { taskId: string; releaseId: string }[]
    wantedTask: (taskId: string) => boolean
}

export interface Page {
    skip: number
    limit: number
}

/**
 * Os pares nascem, perdem os já decididos, são contados e cortados no banco: uma versão com muitas entregas e operações novas
 * gera milhares deles, e só a página pedida sai de lá.
 */
export async function readHypotheses({ project, environment, operations, brought, wantedTask }: HypothesisSearch, page?: Page): Promise<{ items: Hypothesis[]; total: number }> {
    const byRelease = new Map<string, Set<string>>()
    for (const { releaseId, taskId } of brought) byRelease.set(releaseId, (byRelease.get(releaseId) ?? new Set()).add(taskId))
    const wanted = [...byRelease].map(([releaseId, tasks]) => ({ releaseId, tasks: [...tasks].filter(wantedTask) })).filter(({ tasks }) => tasks.length > 0)
    if (operations.length === 0 || wanted.length === 0) return { items: [], total: 0 }
    const pipeline: PipelineStage[] = [
        { $match: { project, environment, operation: { $in: [...operations] }, firstReleaseId: { $in: wanted.map(({ releaseId }) => releaseId) } } },
        { $project: { _id: 0, operation: 1, releaseId: "$firstReleaseId", taskId: { $switch: { branches: wanted.map(({ releaseId, tasks }) => ({ case: { $eq: ["$firstReleaseId", releaseId] }, then: tasks })), default: [] } } } },
        { $unwind: "$taskId" },
        { $set: { link: { $concat: [project, "|", "$operation", "|", "$taskId"] } } },
        { $lookup: { from: "operation_links", localField: "link", foreignField: "_id", pipeline: [{ $match: { state: { $in: ["confirmed", "rejected"] } } }, { $project: { _id: 1 } }], as: "decided" } },
        { $match: { decided: [] } },
        { $facet: { total: [{ $count: "count" }], items: [{ $sort: { operation: 1, taskId: 1 } }, ...(page ? [{ $skip: page.skip }, { $limit: page.limit }] : []), { $project: { operation: 1, taskId: 1, releaseId: 1 } }] } },
    ]
    const [found] = await ObservabilityOperation.aggregate<{ total: { count: number }[]; items: Omit<Hypothesis, "candidates">[] }>(pipeline, { maxTimeMS: READ_TIMEOUT_MS })
    return { total: found?.total[0]?.count ?? 0, items: (found?.items ?? []).map((item) => ({ ...item, candidates: byRelease.get(item.releaseId)?.size ?? 0 })) }
}
