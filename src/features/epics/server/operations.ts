import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { runAfterResponse } from "@/lib/after-response"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { Epic, EpicOperation, type IEpicOperation, type IEpicOperationItem } from "@/lib/db/models/Epic"
import { Project } from "@/lib/db/models/Project"
import { logger } from "@/lib/logger"
import { createIssueLink, findIssueLink, findIssueLinkByTaskId } from "@/features/github/server/issue-links"
import { createTaskWithIssue, findReservedIssue } from "@/features/github/server/task-issue"
import { pushTaskToIssue } from "@/features/github/server/task-sync"
import type { CreateTaskInput } from "@/features/tasks/schemas"
import { deleteColumn } from "@/features/tasks/server/columns"
import { EPIC_AUDIT_ENTITY, EPIC_ERROR } from "../constants"
import { topologicalOrder } from "../dependency-graph"
import { taskKey } from "../keys"
import type { ConvertEpicInput, CreateEpicInput, EpicChildInput, SaveStructureInput } from "../schemas"
import type { EpicOperationDto } from "../types"
import { assertChildCapacity, linkChildren, loadActiveEpic, loadEpic, reorderChildren } from "./children"
import { assertConvertible, convertRoot } from "./convert"
import { listDependencies } from "./dependencies"
import { publishEpicUpdated } from "./events"
import { importIssue } from "./import"
import { childItem, ROOT_ITEM } from "./open-operations"
import { checkEpicPlan, childLabel } from "./plan"
import { pushTaskRelations } from "./relation-sync"
import { ensureEpicColumn } from "./service"
import { applyDependencyChanges, assertStructureRevision } from "./structure"
import { applyTaskLinks } from "./task-links"

/**
 * Criação, conversão e edição estrutural retomáveis. O pedido revisado fica gravado com uma chave de idempotência e cada item guarda o
 * próprio resultado: repetir o envio (ou "Tentar novamente") continua de onde parou, sem duplicar tarefa nem issue.
 */

const LEASE_MS = 3 * 60_000

/** Item da edição estrutural que grava as dependências das tarefas que já eram do épico. */
const LINKS_ITEM = "links"

type OperationInput = { kind: "create"; input: CreateEpicInput } | { kind: "convert"; input: ConvertEpicInput } | { kind: "structure"; epicId: string; input: SaveStructureInput }

const active = (doc: Pick<IEpicOperation, "status" | "leaseUntil">) => doc.status === "running" && Boolean(doc.leaseUntil) && new Date(doc.leaseUntil!).getTime() > Date.now()

async function toDto(doc: IEpicOperation): Promise<EpicOperationDto> {
    const root = doc.epicTaskId ? await DevTask.findById(doc.epicTaskId).select({ code: 1, kind: 1 }).lean() : null
    const running = active(doc)
    return {
        key: doc.key,
        kind: doc.kind,
        // Processo interrompido no meio: a operação pode ser retomada.
        status: doc.status === "running" && !running ? "failed" : doc.status,
        epicTaskId: root?.kind === "epic" ? doc.epicTaskId : null,
        epicCode: root?.kind === "epic" ? root.code : null,
        items: doc.items.map(({ key, label, status, taskId, error }) => ({ key, label, status, taskId: status === "done" ? taskId : null, error })),
        error: doc.status === "running" && !running ? "A operação foi interrompida. Tente novamente para continuar." : doc.error,
        running,
    }
}

const load = async (key: string) => (await EpicOperation.findOne({ key }).lean()) as IEpicOperation | null

export async function getOperation(key: string): Promise<EpicOperationDto> {
    await dbConnect()
    const doc = await load(key)
    if (!doc) throw new DomainError(404, "Operação não encontrada", "EPIC_OPERATION_NOT_FOUND")
    return toDto(doc)
}

/** Confere o pedido inteiro e monta os itens. */
async function plan({ kind, input }: OperationInput, rootId: string): Promise<IEpicOperationItem[]> {
    if (kind === "create" && !(await Project.exists({ _id: input.projectId }))) throw new DomainError(400, "Projeto inválido", "PROJECT_NOT_FOUND")
    if (kind !== "convert") {
        const projectIds = [...new Set(input.children.flatMap((child) => (child.kind === "new" && child.projectId ? [child.projectId] : [])))]
        if (projectIds.length && (await Project.countDocuments({ _id: { $in: projectIds } })) !== projectIds.length) throw new DomainError(400, "Projeto inválido", "PROJECT_NOT_FOUND")
    }
    const root = kind === "convert" ? await assertConvertible(input) : kind === "structure" ? (await loadActiveEpic(rootId)).root : null
    if (kind === "structure") {
        await assertStructureRevision(rootId, input.revision)
        await assertChildCapacity(rootId, input.children.length)
    }
    const title = kind === "structure" ? "Conferência da estrutura" : root ? `${root.code} · ${root.title}` : (input as CreateEpicInput).title
    const { codes } = await checkEpicPlan(taskKey(rootId), root?.code ?? "O épico", input)
    const item = (key: string, label: string, taskId: string | null): IEpicOperationItem => ({ key, label, status: "pending", taskId, startedAt: null, error: null })
    return [item(ROOT_ITEM, title, rootId), ...input.children.map((child) => item(childItem(child.key), childLabel(child, codes), child.kind === "new" ? new Types.ObjectId().toHexString() : child.kind === "task" ? child.taskId : null)), ...(kind === "structure" && input.changes.length ? [item(LINKS_ITEM, "Dependências alteradas", null)] : [])]
}

/** O processo perdeu a vez (outro retomou a operação). */
class LeaseLostError extends Error {}

/** Gravação do andamento, só enquanto este processo tem a vez. */
function progressOf(doc: IEpicOperation) {
    let lease = new Date(doc.leaseUntil!)
    const items = doc.items.map((item) => ({ ...item }))
    const save = async (set: Partial<IEpicOperation> = {}) => {
        const next = "leaseUntil" in set ? (set.leaseUntil ?? null) : new Date(Math.max(Date.now() + LEASE_MS, lease.getTime() + 1))
        const saved = await EpicOperation.updateOne({ key: doc.key, leaseUntil: lease }, { $set: { items: items.map((item) => ({ ...item })), ...set, leaseUntil: next } })
        if (!saved.matchedCount) throw new LeaseLostError()
        if (next) lease = next
        await publishEpicUpdated(doc.epicTaskId!, "operation")
    }
    return { items, save, find: (key: string) => items.find((item) => item.key === key)! }
}

type Progress = ReturnType<typeof progressOf>

const messageOf = (error: unknown) => (error instanceof DomainError ? error.message : "Falha inesperada. Tente novamente.")

/** Executa um item uma única vez; devolve `false` quando ele falhou. */
async function runItem(progress: Progress, key: string, run: (item: IEpicOperationItem, previousStart: Date | null) => Promise<void>): Promise<boolean> {
    const item = progress.find(key)
    if (item.status === "done") return true
    const previousStart = item.startedAt ? new Date(item.startedAt) : null
    Object.assign(item, { status: "pending", error: null, startedAt: previousStart ?? new Date() })
    await progress.save()
    try {
        await run(item, previousStart)
        item.status = "done"
    } catch (error) {
        if (error instanceof LeaseLostError) throw error
        if (!(error instanceof DomainError)) logger.error({ err: error, item: key }, "[epics] Falha num item da operação")
        Object.assign(item, { status: "failed", error: messageOf(error) })
    }
    await progress.save()
    return item.status === "done"
}

/**
 * Cria a tarefa com a issue para o id reservado. Numa nova tentativa, procura antes a issue marcada com esse id, que a
 * anterior pode ter criado sem conseguir registrar; se ela já foi importada, a tarefa importada é a usada.
 */
async function createReserved(id: string, input: CreateTaskInput, previousStart: Date | null, actorId: string, epicRoot: boolean): Promise<{ taskId: string; adopted: boolean }> {
    const project = await Project.findById(input.projectId).lean()
    if (!project) throw new DomainError(400, "Projeto inválido", "PROJECT_NOT_FOUND")
    const existing = await DevTask.findById(id).select({ code: 1 }).lean()
    if (existing && (await findIssueLinkByTaskId(id))) return { taskId: id, adopted: false }
    const orphan = previousStart ? await findReservedIssue(project.repo, id, previousStart) : null
    const link = orphan ? await findIssueLink(project.repo, orphan.number) : null
    if (link) {
        const imported = existing || epicRoot || !link.taskId ? null : await DevTask.findById(link.taskId).select({ epicId: 1 }).lean()
        if (imported && (!imported.epicId || imported.epicId === input.epicId)) return { taskId: link.taskId, adopted: true }
        throw new DomainError(409, `A issue ${project.repo}#${orphan!.number}, criada por esta operação, já está vinculada a ${link.taskCode ?? "outra tarefa"}`, EPIC_ERROR.childInvalid)
    }
    if (!existing) {
        // Descrição editada na issue enquanto a operação estava parada: vale a da pessoa.
        const description = orphan?.editedDescription ?? input.description
        await createTaskWithIssue({ ...input, description }, actorId, { id, epicRoot, issue: orphan ?? undefined })
        // O pedido pode ter sido corrigido depois que a issue nasceu.
        if (orphan) await pushTaskToIssue(id)
        return { taskId: id, adopted: false }
    }
    if (orphan) {
        await createIssueLink({ repo: project.repo, number: orphan.number, url: orphan.html_url, taskId: id, taskCode: existing.code, state: orphan.state, stateReason: orphan.state_reason ?? null, issueUpdatedAt: new Date(orphan.updated_at), origin: "opex" })
        await pushTaskRelations(id)
    }
    return { taskId: id, adopted: false }
}

async function createRoot(input: CreateEpicInput, rootId: string, previousStart: Date | null, actorId: string): Promise<void> {
    const known = await Epic.findOne({ taskId: rootId }).lean()
    const identity = { color: input.color, icon: input.icon, columnName: input.columnName }
    const columnKey = await ensureEpicColumn({ ...identity, columnKey: known?.columnKey ?? null }, actorId)
    await Epic.updateOne({ taskId: rootId }, { $set: { ...identity, columnKey, status: "active" } }, { upsert: true })
    try {
        await createReserved(rootId, { title: input.title, description: input.description, projectId: input.projectId, priority: input.priority, columnId: columnKey }, previousStart, actorId, true)
    } catch (error) {
        // Sem a tarefa principal não há épico: a coluna recém-criada não pode ficar presa a ele.
        if (!(await DevTask.exists({ _id: rootId }))) {
            await Epic.deleteOne({ taskId: rootId })
            await deleteColumn(columnKey, actorId).catch((cause: unknown) => logger.warn({ err: cause, columnKey }, "[epics] A coluna do épico não criado continuou no quadro"))
        }
        throw error
    }
}

/** Bloqueadora já como tarefa/issue real. */
function realBlocker(blocker: string, progress: Progress): string {
    if (!blocker.startsWith("item:")) return blocker
    const item = progress.find(childItem(blocker.slice(5)))
    if (item.status !== "done" || !item.taskId) throw new DomainError(409, `Depende de "${item.label}", que ainda não foi concluída nesta operação`, EPIC_ERROR.dependencyInvalid)
    return taskKey(item.taskId)
}

const blockersOf = (child: EpicChildInput, { input }: OperationInput, progress: Progress): string[] => input.dependencies.filter((item) => item.blocked === child.key).map((item) => realBlocker(item.blocker, progress))

async function runChild(child: EpicChildInput, operation: OperationInput, epicId: string, progress: Progress, item: IEpicOperationItem, previousStart: Date | null, actorId: string): Promise<void> {
    const { epic, root } = await loadEpic(epicId)
    const blockers = blockersOf(child, operation, progress)
    if (child.kind === "new") {
        const input: CreateTaskInput = { title: child.title, description: child.description, projectId: child.projectId ?? root.projectId, columnId: child.columnId ?? epic.columnKey!, taskType: child.taskType, priority: child.priority, epicId, blockers }
        const created = await createReserved(item.taskId!, input, previousStart, actorId, false)
        item.taskId = created.taskId
        if (!created.adopted) return
    } else if (child.kind === "issue") item.taskId = (await importIssue(child, { openColumnId: epic.columnKey }, actorId)).taskId
    const id = item.taskId!
    // Bloqueios antes da filiação: a filha nunca aparece liberada no meio do caminho.
    if (blockers.length) await applyTaskLinks(id, { blockers: [...new Set([...(await listDependencies(id)).map((dependency) => dependency.blockerKey), ...blockers])] }, actorId)
    await linkChildren(epicId, [id], actorId, { transfer: operation.input.transfer, allowInactive: operation.kind === "convert" })
}

async function execute(doc: IEpicOperation): Promise<void> {
    const rootId = doc.epicTaskId!
    const operation = { kind: doc.kind, input: doc.payload, epicId: rootId } as OperationInput
    const { actorId } = doc
    const progress = progressOf(doc)
    try {
        const rootReady = await runItem(progress, ROOT_ITEM, async (_, previousStart) => {
            if (operation.kind === "structure") return assertStructureRevision(rootId, operation.input.revision)
            if (operation.kind === "create") await createRoot(operation.input, rootId, previousStart, actorId)
            else await convertRoot(operation.input, actorId)
            const root = await DevTask.findById(rootId).select({ code: 1, title: 1 }).lean()
            await recordAudit({ userId: actorId, entidade: EPIC_AUDIT_ENTITY, entidadeId: rootId, acao: operation.kind === "create" ? AcaoAuditoria.CRIAR : AcaoAuditoria.ATUALIZAR, depois: { codigo: root?.code, titulo: root?.title, ...(operation.kind === "convert" ? { convertidaEmEpico: true } : {}) } })
            await publishEpicUpdated(rootId, "created")
        })
        if (rootReady) {
            const children = new Map(operation.input.children.map((child) => [child.key, child]))
            const edges = operation.input.dependencies.flatMap((item) => (item.blocker.startsWith("item:") ? [{ blocked: item.blocked, blocker: item.blocker.slice(5) }] : []))
            // Pré-requisitos primeiro: cada tarefa já nasce com os bloqueios dela.
            for (const key of topologicalOrder([...children.keys()], edges)) {
                await runItem(progress, childItem(key), (item, previousStart) => runChild(children.get(key)!, operation, rootId, progress, item, previousStart, actorId))
            }
            if (operation.kind === "structure" && operation.input.changes.length) {
                const { children: added, changes, revision } = operation.input
                await runItem(progress, LINKS_ITEM, (_, previousStart) =>
                    applyDependencyChanges(
                        rootId,
                        changes.map((change) => ({ ...change, added: change.added.map((blocker) => realBlocker(blocker, progress)) })),
                        actorId,
                        // Os itens anteriores (ou uma tentativa interrompida) já mudaram a estrutura: aí vale só a diferença pedida.
                        added.length || previousStart ? null : revision,
                    ),
                )
            }
            // Na edição estrutural as novas já entram no fim da ordem atual.
            const order = operation.kind === "structure" ? [] : operation.input.children.flatMap((child) => {
                const item = progress.find(childItem(child.key))
                return item.status === "done" && item.taskId ? [item.taskId] : []
            })
            if (order.length > 1) await reorderChildren(rootId, order, actorId, { allowInactive: true })
        }
        const failed = progress.items.filter((item) => item.status !== "done").length
        await progress.save({ status: failed ? "failed" : "done", error: failed ? (rootReady ? `${failed} ${failed === 1 ? "item não foi concluído" : "itens não foram concluídos"}` : progress.find(ROOT_ITEM).error) : null, leaseUntil: null })
    } catch (error) {
        if (error instanceof LeaseLostError) return
        logger.error({ err: error, operation: doc.key }, "[epics] Falha na operação do épico")
        await progress.save({ status: "failed", error: messageOf(error), leaseUntil: null }).catch(() => undefined)
    }
}

export interface RunOptions {
    /** Espera terminar (ferramentas dos agentes); a tela acompanha pelo andamento. */
    wait?: boolean
}

async function run(key: string, options: RunOptions): Promise<EpicOperationDto> {
    const doc = (await load(key))!
    if (options.wait) await execute(doc)
    else runAfterResponse("epics-operation", () => execute(doc))
    return getOperation(key)
}

/** Assume uma operação parada. `false`: outro processo está com ela. */
async function claim(key: string, set: Partial<IEpicOperation> = {}): Promise<boolean> {
    const now = new Date()
    const claimed = await EpicOperation.updateOne({ key, status: { $ne: "done" }, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] }, { $set: { ...set, status: "running", error: null, leaseUntil: new Date(now.getTime() + LEASE_MS) } })
    return claimed.matchedCount > 0
}

/** Começa a operação ou, com a mesma chave, devolve/retoma a que já existe. */
export async function startOperation(operation: OperationInput, actorId: string, options: RunOptions = {}): Promise<EpicOperationDto> {
    await dbConnect()
    const { key } = operation.input
    const existing = await load(key)
    if (existing) {
        if (existing.kind !== operation.kind || (operation.kind === "structure" && existing.epicTaskId !== operation.epicId)) throw new DomainError(409, "Esta chave já foi usada em outra operação", "EPIC_OPERATION_KEY")
        if (existing.status === "done" || active(existing)) return toDto(existing)
        const rootReady = existing.items.find((item) => item.key === ROOT_ITEM)?.status === "done"
        // Nada foi criado ainda: vale o pedido corrigido. Depois disso, retoma exatamente o que foi revisado.
        const items = rootReady ? null : await plan(operation, existing.epicTaskId!)
        const start = existing.items.find((item) => item.key === ROOT_ITEM)?.startedAt ?? null
        const claimed = await claim(key, items ? { payload: operation.input, items: items.map((item) => (item.key === ROOT_ITEM ? { ...item, startedAt: start } : item)) } : {})
        return claimed ? run(key, options) : getOperation(key)
    }
    const epicTaskId = operation.kind === "create" ? new Types.ObjectId().toHexString() : operation.kind === "structure" ? operation.epicId : operation.input.taskId
    const items = await plan(operation, epicTaskId)
    try {
        await EpicOperation.create({ key, kind: operation.kind, status: "running", payload: operation.input, epicTaskId, items, error: null, actorId, leaseUntil: new Date(Date.now() + LEASE_MS) })
    } catch (error) {
        // Envio duplicado ao mesmo tempo: o outro já começou.
        if ((error as { code?: number }).code === 11000) return getOperation(key)
        throw error
    }
    return run(key, options)
}

/** "Tentar novamente": continua dos itens que faltam. */
export async function resumeOperation(key: string, options: RunOptions = {}): Promise<EpicOperationDto> {
    const current = await getOperation(key)
    if (current.status === "done" || current.running) return current
    return (await claim(key)) ? run(key, options) : getOperation(key)
}
