import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { PrognosticProposal, PrognosticRun, type IPrognosticProposal, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { Project } from "@/lib/db/models/Project"
import type { LocalUser } from "@/lib/local-user"
import { publishAppEvent } from "@/lib/pusher/channels"
import { PROGNOSTIC_PROPOSAL_AUDIT_ENTITY, PROGNOSTIC_PROPOSALS_EVENT, PROPOSAL_STATUS_LABELS, PROPOSAL_TYPE_LABELS } from "../constants"
import { currentText, editOutdated, isIncomplete, refusal, sourceOf, versionOf, type ProposalAction } from "../logic/proposals"
import { buildTaskDescription, priorityOf, taskTypeOf } from "../logic/task-draft"
import type { ProposalContent } from "../schemas"
import type { FactDto, FindingDto, ProposalDetailDto, ProposalDto, ProposalOrigin } from "../types"
import { listFacts } from "./fact-store"

/** Propostas de evolução (OPE-278): leitura e decisões do dono. A criação da tarefa fica em `conversion.ts`. */

const iso = (date: Date) => new Date(date).toISOString()
const notFound = () => new DomainError(404, "Proposta não encontrada", "PROPOSAL_NOT_FOUND")

export const publishProposals = (epicId: string) => publishAppEvent(PROGNOSTIC_PROPOSALS_EVENT, { epicId })

interface TaskRef {
    id: string
    code: string
    title: string
}

/** Tarefas que já nasceram das propostas; a reservada que ainda não existe fica de fora. */
export async function createdTasks(proposals: readonly Pick<IPrognosticProposal, "createdTaskId">[]): Promise<Map<string, TaskRef>> {
    const ids = proposals.flatMap(({ createdTaskId }) => createdTaskId ?? [])
    const tasks = ids.length ? await DevTask.find({ _id: { $in: ids } }).select({ code: 1, title: 1 }).lean() : []
    return new Map(tasks.map((task) => [String(task._id), { id: String(task._id), code: task.code, title: task.title }]))
}

/** Situação, versão e decisão, que valem para a proposta em qualquer análise que a mostre. */
export function proposalState(proposal: IPrognosticProposal, tasks: ReadonlyMap<string, TaskRef>): Pick<ProposalDto, "id" | "status" | "seenIn" | "createdAt" | "version" | "edited" | "decision" | "operationKey" | "task"> {
    const { edit, decision } = proposal
    return {
        id: String(proposal._id),
        status: proposal.status,
        seenIn: proposal.seenIn,
        createdAt: iso(proposal.createdAt),
        version: versionOf(proposal),
        edited: edit ? { at: iso(edit.at), outdated: editOutdated(proposal) } : null,
        decision: decision ? { by: decision.by.name, at: iso(decision.at), reason: decision.reason } : null,
        operationKey: proposal.operationKey ?? null,
        task: (proposal.createdTaskId && tasks.get(proposal.createdTaskId)) || null,
    }
}

/** Proposta com o texto vigente. */
export const toProposal = (proposal: IPrognosticProposal, tasks: ReadonlyMap<string, TaskRef>): ProposalDto => ({
    ...proposalState(proposal, tasks),
    ...currentText(proposal),
    epicId: proposal.epicId,
    runId: proposal.runId,
    fingerprint: proposal.fingerprint,
    taskId: proposal.taskId,
    code: proposal.code,
    findings: sourceOf(proposal).findings,
})

/** Os fatos citados, na ordem da citação. */
export const factsOf = (ids: readonly string[], byId: ReadonlyMap<string, FactDto>): FactDto[] => ids.flatMap((id) => {
    const fact = byId.get(id)
    return fact ? [fact] : []
})

/** Tudo o que o achado cita, inclusive a evidência contrária: sem isso ela apareceria sem o link da medição. */
export const evidenceOf = (finding: FindingDto, byId: ReadonlyMap<string, FactDto>): FactDto[] => factsOf([...new Set([...finding.facts, ...finding.counterEvidence.flatMap(({ facts }) => facts)])], byId)

type SourceRun = Pick<IPrognosticRun, "report" | "scope" | "window" | "appVersion">

interface EpicTasks {
    root: { id: string; code: string; title: string; projectId: string }
    children: { id: string; code: string; title: string; projectId: string; archived: boolean }[]
}

export async function loadEpicTasks(epicId: string): Promise<EpicTasks> {
    const fields = { code: 1, title: 1, projectId: 1, archived: 1 }
    const [root, children] = await Promise.all([DevTask.findById(epicId).select(fields).lean(), DevTask.find({ epicId }).select(fields).sort({ epicOrder: 1, _id: 1 }).lean()])
    if (!root) throw new DomainError(404, "Épico não encontrado", "EPIC_NOT_FOUND")
    return {
        root: { id: epicId, code: root.code, title: root.title, projectId: root.projectId },
        children: children.map((task) => ({ id: String(task._id), code: task.code, title: task.title, projectId: task.projectId, archived: task.archived === true })),
    }
}

export interface TaskPlan {
    title: string
    description: string
    projectId: string
    taskType: ReturnType<typeof taskTypeOf>
    priority: ReturnType<typeof priorityOf>
    origin: ProposalOrigin
    evidence: ProposalDetailDto["evidence"]
}

/** A tarefa que a aprovação criaria, com a evidência guardada na análise de origem. */
export async function planTask(proposal: IPrognosticProposal, { root, children }: EpicTasks, dependencyIds: readonly string[]): Promise<TaskPlan> {
    const text = currentText(proposal)
    const source = sourceOf(proposal)
    const [run, facts] = await Promise.all([PrognosticRun.findById(source.runId).select({ report: 1, scope: 1, window: 1, appVersion: 1 }).lean<SourceRun | null>(), listFacts(source.runId)])
    if (!run) throw new DomainError(409, "A análise que originou esta proposta não existe mais", "PROPOSAL_SOURCE_MISSING")
    const byId = new Map(facts.map((fact) => [fact.id, fact]))
    const findings = (run.report?.findings ?? []).filter(({ id }) => source.findings.includes(id))
    const examined = run.scope.deliveries.find(({ taskId }) => taskId === proposal.taskId)
    const releases = examined?.releases.map(({ label }) => label) ?? []
    const delivery = proposal.taskId ? { code: proposal.code ?? examined?.code ?? "", title: examined?.title ?? "", releases } : null
    return {
        title: text.title,
        description: buildTaskDescription({
            epic: root,
            delivery,
            text,
            window: { from: iso(run.window.from), to: iso(run.window.to) },
            evidence: findings.map((finding) => ({ finding, facts: factsOf(finding.facts, byId) })),
            dependencies: children.filter(({ id }) => dependencyIds.includes(id)),
        }),
        // A correção vai para o projeto da entrega investigada, mesmo que ele não seja o da tarefa principal.
        projectId: children.find(({ id }) => id === proposal.taskId)?.projectId ?? root.projectId,
        taskType: taskTypeOf(text.type),
        priority: priorityOf(findings),
        origin: { runId: source.runId, appVersion: run.appVersion, taskId: proposal.taskId, findings: source.findings, releases },
        evidence: findings.map((finding) => ({ finding, facts: evidenceOf(finding, byId) })),
    }
}

async function load(id: string): Promise<IPrognosticProposal> {
    await dbConnect()
    const proposal = await PrognosticProposal.findById(id).lean<IPrognosticProposal | null>()
    if (!proposal) throw notFound()
    return proposal
}

/** `dependencyIds` = as que o dono marcou: a descrição mostrada é exatamente a que será gravada. */
export async function getProposal(id: string, dependencyIds: readonly string[] = []): Promise<ProposalDetailDto> {
    const proposal = await load(id)
    const tasks = await loadEpicTasks(proposal.epicId)
    const [plan, created] = await Promise.all([planTask(proposal, tasks, dependencyIds), createdTasks([proposal])])
    const project = await Project.findById(plan.projectId).select({ name: 1, repo: 1 }).lean()
    const text = currentText(proposal)
    const options = tasks.children.filter((task) => !task.archived && task.id !== proposal.createdTaskId).map(({ id: taskId, code, title }) => ({ id: taskId, code, title }))
    const suggested = new Set((text.brief?.dependencies ?? []).map((code) => code.toUpperCase()))
    return {
        ...toProposal(proposal, created),
        sourceRunId: plan.origin.runId,
        evidence: plan.evidence,
        description: plan.description,
        incomplete: isIncomplete(text),
        target: { projectId: project ? plan.projectId : null, projectName: project?.name ?? null, repo: project?.repo ?? null },
        suggestedDependencies: options.filter(({ code }) => suggested.has(code.toUpperCase())),
        dependencyOptions: options,
    }
}

export const changedError = (titles: readonly string[] = []) => new DomainError(409, `${titles.length ? `${titles.map((title) => `"${title}"`).join(", ")}: ` : ""}a proposta mudou depois que você a abriu. Confira o texto atual e decida de novo`, "PROPOSAL_CHANGED")

/** Filtro que só casa com a proposta exatamente como foi lida. */
export const asRead = ({ _id, status, edit, latest }: Pick<IPrognosticProposal, "_id" | "status" | "edit" | "latest">) => ({ _id, status, "edit.at": edit?.at ?? null, "latest.at": latest?.at ?? null })

async function decide(id: string, version: string, action: ProposalAction, change: Partial<IPrognosticProposal>, user: LocalUser, audited: Record<string, unknown>): Promise<ProposalDetailDto> {
    const proposal = await load(id)
    const refused = refusal(action, proposal.status)
    if (refused) throw new DomainError(409, refused, "PROPOSAL_STATUS")
    if (versionOf(proposal) !== version) throw changedError()
    const saved = await PrognosticProposal.updateOne(asRead(proposal), { $set: change })
    if (!saved.matchedCount) throw changedError()
    const before = currentText(proposal)
    await recordAudit({
        userId: user.id,
        entidade: PROGNOSTIC_PROPOSAL_AUDIT_ENTITY,
        entidadeId: id,
        acao: AcaoAuditoria.ATUALIZAR,
        antes: { titulo: before.title, tipo: PROPOSAL_TYPE_LABELS[before.type], situacao: PROPOSAL_STATUS_LABELS[proposal.status] },
        depois: audited,
    })
    await publishProposals(proposal.epicId)
    return getProposal(id)
}

export const editProposal = (id: string, { version, content }: { version: string; content: ProposalContent }, user: LocalUser) =>
    decide(id, version, "edit", { edit: { content, at: new Date(), by: { id: user.id, name: user.name } } }, user, { titulo: content.title, tipo: PROPOSAL_TYPE_LABELS[content.type], editada: true })

export const discardProposal = (id: string, { version, reason }: { version: string; reason: string }, user: LocalUser) =>
    decide(id, version, "discard", { status: "discarded", decision: { by: { id: user.id, name: user.name }, at: new Date(), reason } }, user, { situacao: PROPOSAL_STATUS_LABELS.discarded, motivo: reason })

export const reopenProposal = (id: string, { version }: { version: string }, user: LocalUser) => decide(id, version, "reopen", { status: "open", decision: null }, user, { situacao: PROPOSAL_STATUS_LABELS.open })
