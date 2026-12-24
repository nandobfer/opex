import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { OperationLink, type IOperationLink } from "@/lib/db/models/Observability"
import { publishAppEvent } from "@/lib/pusher/channels"
import { OBSERVABILITY_UPDATED_EVENT, PANEL_FEATURE } from "../constants"
import type { operationLinkSchema } from "../schemas"
import type { z } from "zod"
import { requireObservedProject } from "./registry"
import { knownOperations } from "./selection"

const HISTORY_LIMIT = 50

/**
 * Confirma, recusa ou desfaz o vínculo de uma operação com uma entrega. É a única escrita das associações e só a tela do dono
 * chega aqui: nenhuma ferramenta de agente grava vínculo.
 */
export async function setOperationLink(input: z.output<typeof operationLinkSchema>, actorId: string, now = new Date()): Promise<{ state: IOperationLink["state"] }> {
    await dbConnect()
    const { project, operation, taskId, state, origin } = input
    const observed = await requireObservedProject(project)
    if (observed.archivedAt) throw new DomainError(409, "Projeto arquivado: restaure-o para alterar os vínculos", "PROJECT_ARCHIVED")
    const task = await DevTask.findById(taskId).select({ code: 1 }).lean()
    if (!task) throw new DomainError(404, "Tarefa não encontrada", "TASK_NOT_FOUND")
    const _id = `${project}|${operation}|${taskId}`
    const previous = await OperationLink.findById(_id).lean<IOperationLink>()
    if ((previous?.state ?? null) === state) return { state }
    // Uma operação que deixou de existir ainda pode ter o vínculo desfeito.
    if (!previous && (observed.describe(operation).feature === PANEL_FEATURE || !(await knownOperations(observed, "production")).includes(operation))) throw new DomainError(404, "Operação não encontrada neste projeto", "UNKNOWN_OPERATION")
    const confirmed = state === "confirmed"
    await OperationLink.updateOne(
        { _id },
        {
            $set: { project, operation, taskId, state, ...(state ? { origin } : {}), ...(confirmed ? { validFrom: now, validTo: null } : { validTo: now }), updatedAt: now },
            $setOnInsert: { ...(state ? {} : { origin }), ...(confirmed ? {} : { validFrom: null }) },
            $push: { history: { $each: [{ at: now, action: state ?? "removed", by: actorId }], $slice: -HISTORY_LIMIT } },
        },
        { upsert: true },
    )
    await recordAudit({
        userId: actorId,
        entidade: "OperationLink",
        entidadeId: _id,
        acao: previous ? AcaoAuditoria.ATUALIZAR : AcaoAuditoria.CRIAR,
        ...(previous ? { antes: { estado: previous.state } } : {}),
        depois: { projeto: project, operacao: operation, tarefa: task.code, estado: state },
    })
    await publishAppEvent(OBSERVABILITY_UPDATED_EVENT, { project, part: "links" })
    return { state }
}
