import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { EpicOperation } from "@/lib/db/models/Epic"
import { PrognosticProposal, type IPrognosticProposal } from "@/lib/db/models/Prognostic"
import type { LocalUser } from "@/lib/local-user"
import { telemetry } from "@/lib/telemetry/server"
import { taskKey } from "@/features/epics/keys"
import { loadActiveEpic } from "@/features/epics/server/children"
import { centralsByProject } from "@/features/epics/server/execution/snapshot"
import { getOperation, resumeOperation, startOperation, type ProposalReservation } from "@/features/epics/server/operations"
import type { EpicOperationDto } from "@/features/epics/types"
import { PROGNOSTIC_PROPOSAL_AUDIT_ENTITY, PROPOSAL_STATUS_LABELS } from "../constants"
import { currentText, isIncomplete, refusal, versionOf } from "../logic/proposals"
import type { ApproveProposalsData } from "../schemas"
import { changedError, loadEpicTasks, planTask, publishProposals } from "./proposals"

/**
 * Aprovação: cada proposta vira uma única tarefa do épico. O pedido é uma operação retomável do épico, a proposta é reservada antes de
 * qualquer criação e a tarefa nasce retida: nada começa até o dono liberar.
 */

const quoted = (proposals: readonly IPrognosticProposal[]) => proposals.map((proposal) => `"${currentText(proposal).title}"`).join(", ")

async function operationOf(key: string, epicId: string): Promise<EpicOperationDto | null> {
    const known = await EpicOperation.findOne({ key }).select({ kind: 1, epicTaskId: 1 }).lean()
    if (!known) return null
    if (known.kind !== "proposals" || known.epicTaskId !== epicId) throw new DomainError(409, "Esta chave já foi usada em outra operação", "EPIC_OPERATION_KEY")
    return getOperation(key)
}

/** Na coluna da fila a tarefa nasceria como candidata a mesa. Conferida no pedido e de novo antes de cada criação: a fila pode mudar no meio. */
export async function assertNotQueueColumn(columnKey: string | null, projectIds: readonly string[]): Promise<void> {
    if (!columnKey) return
    const centrals = await centralsByProject(projectIds)
    if (projectIds.some((projectId) => centrals.get(projectId)?.queueColumn === columnKey)) throw new DomainError(409, "A coluna deste épico é a fila da central. Escolha outra coluna para o épico ou para a fila antes de criar a tarefa", "EPIC_COLUMN_IS_QUEUE")
}

export async function approveProposals(epicId: string, { key, items }: ApproveProposalsData, user: LocalUser): Promise<EpicOperationDto> {
    await dbConnect()
    if (await operationOf(key, epicId)) return resumeOperation(key)

    const { epic } = await loadActiveEpic(epicId)
    if (!epic.columnKey) throw new DomainError(409, "O épico está sem coluna no quadro. Retome o desenvolvimento antes de aprovar", "EPIC_NOT_ACTIVE")
    const found = new Map((await PrognosticProposal.find({ _id: { $in: items.map(({ id }) => id) }, epicId }).lean<IPrognosticProposal[]>()).map((proposal) => [String(proposal._id), proposal]))
    const chosen = items.map((item) => {
        const proposal = found.get(item.id)
        if (!proposal) throw new DomainError(404, "Uma das propostas não existe mais neste épico", "PROPOSAL_NOT_FOUND")
        return { ...item, proposal }
    })
    const proposals = chosen.map(({ proposal }) => proposal)

    // Outro clique já está criando exatamente estas: acompanha a mesma operação.
    const running = proposals[0]!.operationKey
    if (running && proposals.every(({ status, operationKey }) => (status === "converting" || status === "accepted") && operationKey === running)) {
        const operation = await operationOf(running, epicId)
        if (operation) return operation
    }
    const busy = proposals.filter(({ status }) => refusal("approve", status))
    if (busy.length) throw new DomainError(409, busy.map((proposal) => `"${currentText(proposal).title}": ${refusal("approve", proposal.status)!.toLowerCase()}`).join("; "), "PROPOSAL_STATUS")
    const changed = chosen.filter(({ proposal, version }) => versionOf(proposal) !== version)
    if (changed.length) throw changedError(changed.map(({ proposal }) => currentText(proposal).title))
    const incomplete = proposals.filter((proposal) => isIncomplete(currentText(proposal)))
    if (incomplete.length) throw new DomainError(409, `Complete a experiência, os critérios de aceite e os testes antes de aprovar: ${quoted(incomplete)}`, "PROPOSAL_INCOMPLETE")

    const tasks = await loadEpicTasks(epicId)
    const known = new Set(tasks.children.map(({ id }) => id))
    if (chosen.some(({ dependencies }) => dependencies.some((id) => !known.has(id)))) throw new DomainError(400, "Uma das dependências não é mais deste épico", "DEPENDENCY_INVALID")

    const plans = await Promise.all(chosen.map(async ({ id, proposal, dependencies }) => ({ id, proposal, dependencies, plan: await planTask(proposal, tasks, dependencies) })))
    await assertNotQueueColumn(epic.columnKey, plans.map(({ plan }) => plan.projectId))

    return startOperation(
        {
            kind: "proposals",
            epicId,
            input: {
                key,
                children: plans.map(({ id, plan }) => ({ kind: "new", key: id, title: plan.title, description: plan.description, projectId: plan.projectId, taskType: plan.taskType, priority: plan.priority })),
                dependencies: plans.flatMap(({ id, dependencies }) => dependencies.map((taskId) => ({ blocked: id, blocker: taskKey(taskId) }))),
                reservations: plans.map(({ id, proposal, plan }) => ({ id, editedAt: proposal.edit?.at ?? null, latestAt: proposal.latest?.at ?? null, origin: plan.origin })),
                by: { id: user.id, name: user.name },
            },
        },
        user.id,
    )
}

/** Reserva todas ou nenhuma. A retenção nasce aqui, antes da tarefa: `createdTaskId` já existe e `releasedAt` está vazio. */
export async function reserveProposals(key: string, epicId: string, reservations: readonly ProposalReservation[], taskIdOf: (id: string) => string, by: { id: string; name: string }): Promise<void> {
    for (const { id, editedAt, latestAt, origin } of reservations) {
        const { matchedCount } = await PrognosticProposal.updateOne(
            { _id: id, epicId, $or: [{ status: "open", "edit.at": editedAt, "latest.at": latestAt }, { status: "converting", operationKey: key }] },
            { $set: { status: "converting", operationKey: key, createdTaskId: taskIdOf(id), origin, releasedAt: null, decision: { by, at: new Date(), reason: null } } },
        )
        if (matchedCount) continue
        await PrognosticProposal.updateMany({ operationKey: key, status: "converting" }, { $set: { status: "open", operationKey: null, createdTaskId: null, origin: null, decision: null } })
        await publishProposals(epicId)
        throw new DomainError(409, "Uma das propostas mudou ou já foi decidida em outro pedido. Nada foi criado: feche e confira de novo", "PROPOSAL_CHANGED")
    }
    await publishProposals(epicId)
}

/** A issue já tinha sido importada: a retenção passa para a tarefa importada antes de ela entrar no épico. */
export const bindProposalTask = (key: string, id: string, taskId: string) => PrognosticProposal.updateOne({ _id: id, operationKey: key }, { $set: { createdTaskId: taskId } })

/** Cada tentativa de criar a tarefa de uma proposta, com o resultado e o tempo. */
export const measureConversion = (run: () => Promise<void>) => telemetry.measure("prognostic.proposal.convert", run)

export async function settleProposal(key: string, epicId: string, id: string, taskId: string, actorId: string): Promise<void> {
    const { matchedCount } = await PrognosticProposal.updateOne({ _id: id, operationKey: key, status: "converting" }, { $set: { status: "accepted", createdTaskId: taskId } })
    if (!matchedCount) return
    const task = await DevTask.findById(taskId).select({ code: 1 }).lean()
    await recordAudit({ userId: actorId, entidade: PROGNOSTIC_PROPOSAL_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.ATUALIZAR, depois: { situacao: PROPOSAL_STATUS_LABELS.accepted, tarefa: task?.code ?? taskId } })
    await publishProposals(epicId)
}
