import { isValidObjectId } from "mongoose"
import { dbConnect } from "@/lib/db"
import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { WorkbenchAttention, type IAttentionDelivery, type IWorkbenchAttention } from "@/lib/db/models/Push"
import { TaskRefinement, type ITaskRefinement } from "@/lib/db/models/Refinement"
import { watchWrites } from "@/lib/db/write-watch"
import { logger } from "@/lib/logger"
import { PUSH_VIEWING_TTL_MS, type PushPayload } from "@/features/push/constants"
import { pushDeviceIds, pushViewing, sendToDevice, workbenchPushPayload } from "@/features/push/server/subscriptions"
import { workbenchAttention, type AttentionRequest } from "../attention"
import { ATTENTION_SETTLE_MS, attentionEnabled, isAttentionScheduled, scheduleAttention } from "./attention-schedule"
import { asRunState, asStage } from "./dto"
import { isWorkbenchActive } from "./hub"
import { runObserver, waitRestartSweep } from "./restart-state"

/**
 * Aviso ao dono quando uma mesa passa a esperar por ele (OPE-286). Observa o estado **salvo** (nunca muda a etapa, o turno nem as
 * pendências; só anota nele a entrega liberada), reserva
 * cada pedido uma única vez e entrega aos dispositivos. Quem dispara: `publishAgentic` (após uma pausa) e a rotina de 1 minuto,
 * que cobre reinício, gravações sem evento e entregas pendentes.
 */

const MAX_ATTEMPTS = 5
const KEEP_KEYS = 200

const WORKBENCH_FIELDS = { taskId: 1, taskCode: 1, taskTitle: 1, stage: 1, runState: 1, pendingPermissions: 1, pendingForms: 1, pendingTurn: 1, sentinel: 1, turnStartedAt: 1, heartbeatAt: 1, runOwner: 1, restart: 1, stopRequestedAt: 1, reconnect: 1, deletionRequestedAt: 1, pushReleases: 1, updatedAt: 1 } as const
const REFINEMENT_FIELDS = { runState: 1, pendingPermissions: 1, pendingForms: 1, turnStartedAt: 1, heartbeatAt: 1, runOwner: 1, restart: 1, stopRequestedAt: 1, reconnect: 1, resolved: 1, closedAt: 1, pushReleases: 1, updatedAt: 1 } as const

type Refinement = Pick<ITaskRefinement, "_id" | keyof typeof REFINEMENT_FIELDS>

/** O estado salvo num instante: o que a mesa pede e o documento de onde isso vem. */
interface Reading {
    doc: IAgenticWorkbench
    refinement: Refinement | null
    requests: AttentionRequest[] | null
}

async function readAttention(id: string): Promise<Reading | null> {
    const doc = (await AgenticWorkbench.findById(id).select(WORKBENCH_FIELDS).lean()) as IAgenticWorkbench | null
    if (!doc) return null
    const stage = asStage(doc.stage)
    const refinement: Refinement | null = stage === "refining" || stage === "spec_ready" ? await TaskRefinement.findOne({ taskId: doc.taskId }).select(REFINEMENT_FIELDS).lean() : null
    const requests = workbenchAttention(
        { ...doc, stage, runState: asRunState(doc.runState), live: isWorkbenchActive(id) },
        refinement ? { ...refinement, runState: asRunState(refinement.runState), live: isWorkbenchActive(String(refinement._id)) } : null,
        runObserver(),
    )
    return { doc, refinement, requests }
}

type ReleaseChange = { $set: Record<string, string> } | { $unset: Record<string, 1> }

/** Os documentos de onde a espera vem, por último aquele em que a resposta do dono é gravada. `updatedAt` não muda: a liberação o compara. */
function releaseSources({ doc, refinement }: Reading) {
    const workbench = { saved: doc, write: (filter: { updatedAt?: Date }, change: ReleaseChange) => AgenticWorkbench.updateOne({ _id: doc._id, ...filter }, change, { timestamps: false }) }
    if (!refinement) return [workbench]
    const refining = { saved: refinement, write: (filter: { updatedAt?: Date }, change: ReleaseChange) => TaskRefinement.updateOne({ _id: refinement._id, ...filter }, change, { timestamps: false }) }
    return asStage(doc.stage) === "refining" ? [workbench, refining] : [refining, workbench]
}

/**
 * Libera o envio e confere o pedido **na mesma gravação**: ela só acontece se o documento não mudou desde a leitura. Assim o banco
 * não é consultado entre a liberação e o envio. Com dois documentos, só vale com a marca nos dois.
 */
async function release(reading: Reading, deviceId: string, key: string): Promise<boolean> {
    for (const { saved, write } of releaseSources(reading)) {
        const { matchedCount } = await write({ updatedAt: saved.updatedAt }, { $set: { [`pushReleases.${deviceId}`]: key } })
        if (matchedCount !== 1) return false
    }
    return true
}

/** Nada saiu para o dispositivo: a entrega pode ser tentada de novo. */
const undoRelease = (reading: Reading, deviceId: string) => releaseSources(reading).at(-1)!.write({}, { $unset: { [`pushReleases.${deviceId}`]: 1 } })

/** Documentos em que uma gravação pode encerrar a espera. */
const sourceIds = ({ doc, refinement }: Reading): string[] => [String(doc._id), doc.taskId, ...(refinement ? [String(refinement._id)] : [])]

/** Esta entrega já foi liberada para o dispositivo por um processo que não gravou o resultado: pode já ter sido mostrada. */
const wasReleased = (reading: Reading, deviceId: string, key: string): boolean => releaseSources(reading).every(({ saved }) => saved.pushReleases?.[deviceId] === key)

/** Uma observação por mesa de cada vez: a do evento e a da rotina não enviam o mesmo aviso em paralelo. */
const STORE_KEY = Symbol.for("opex.workbench-attention-running")
const holder = globalThis as unknown as Record<symbol, Map<string, Promise<void>> | undefined>

async function serialized(id: string, run: () => Promise<void>): Promise<void> {
    const store = (holder[STORE_KEY] ??= new Map())
    const current = (store.get(id) ?? Promise.resolve()).catch(() => undefined).then(run)
    const tail = current.catch(() => undefined)
    store.set(id, tail)
    try {
        await current
    } finally {
        if (store.get(id) === tail) store.delete(id)
    }
}

/** Registra os pedidos ainda não vistos; `null` se todos já tinham sido avisados. */
async function reserve(id: string, reading: Reading, attention: AttentionRequest[], known: IWorkbenchAttention | null): Promise<IAttentionDelivery | null> {
    const fresh = attention.map((request) => request.key).filter((key) => !known?.keys.includes(key))
    if (fresh.length === 0) return null
    if (!known) {
        await WorkbenchAttention.updateOne({ _id: id }, { $setOnInsert: { keys: [], delivery: null } }, { upsert: true }).catch((error: unknown) => {
            if ((error as { code?: number }).code !== 11000) throw error
        })
    }
    const ids = await pushDeviceIds()
    // O dispositivo que ainda não recebeu o aviso anterior continua devendo aqueles pedidos, menos os que talvez já mostrou.
    const previous = known?.delivery
    const owed = (deviceId: string) => (previous && !wasReleased(reading, deviceId, previous.key) ? (previous.devices[deviceId]?.keys ?? []) : [])
    const devices = Object.fromEntries(ids.map((deviceId) => [deviceId, { attempts: 0, keys: [...fresh, ...owed(deviceId)] }]))
    const delivery: IAttentionDelivery = { key: fresh.at(-1)!, at: new Date(), devices }
    // O aviso por entregar entra na mesma gravação da reserva: se o processo cair aqui, a rotina ainda o entrega.
    const written = await WorkbenchAttention.updateOne({ _id: id, $and: fresh.map((key) => ({ keys: { $ne: key } })) }, { $push: { keys: { $each: fresh, $slice: -KEEP_KEYS } }, $set: { delivery: ids.length ? delivery : null } })
    return written.modifiedCount === 1 ? delivery : null
}

/** Aviso com o que ainda está em aberto entre estes pedidos; `null` se nenhum está. */
function composePayload({ doc, requests }: Reading, keys: string[]): PushPayload | null {
    const open = (requests ?? []).filter((request) => keys.includes(request.key))
    return open.length ? workbenchPushPayload({ id: String(doc._id), taskId: doc.taskId, taskCode: doc.taskCode, taskTitle: doc.taskTitle }, open) : null
}

/**
 * Dispositivo que precisa mostrar todo push recebido (Safari) e está com a mesa em foco: não há como suprimir depois do envio.
 * `seen`: a janela viu a mesa em foco depois do pedido, pelo instante observado (o relato pode ter atrasado na rede); `hold`:
 * aguarda essa confirmação, a saída ou o vencimento da marca para decidir.
 */
async function viewingState(deviceId: string, workbenchId: string, since: Date): Promise<"seen" | "hold" | null> {
    const viewing = await pushViewing(deviceId)
    if (viewing?.workbenchId !== workbenchId) return null
    if (viewing.seenAt && new Date(viewing.seenAt).getTime() > new Date(since).getTime()) return "seen"
    return Date.now() - new Date(viewing.at).getTime() < PUSH_VIEWING_TTL_MS ? "hold" : null
}

/**
 * Entrega aos dispositivos que faltam. O resultado de cada um é gravado assim que sai, sem esperar os outros: um reinício no
 * meio só repete quem ainda não terminou, e o service worker reconhece a chave repetida. O Safari não aceita um push sem
 * aviso na tela, então lá não se repete: o que foi liberado e ficou sem resultado é encerrado.
 */
async function deliver(id: string, reading: Reading, delivery: IAttentionDelivery): Promise<void> {
    const mine = { _id: id, "delivery.key": delivery.key }
    const failed = (deviceId: string, step: string, error: unknown) => logger.warn({ reason: error instanceof Error ? error.name : "desconhecido", deviceId, workbenchId: id }, `[agentic-attention] Falha ao ${step} o aviso`)
    const finished = await Promise.all(
        Object.entries(delivery.devices).map(async ([deviceId, device]) => {
            const path = `delivery.devices.${deviceId}`
            const finish = async () => {
                await WorkbenchAttention.updateOne(mine, { $unset: { [path]: "" } })
                return true
            }
            try {
                if (wasReleased(reading, deviceId, delivery.key)) return await finish()
                const viewing = await viewingState(deviceId, id, delivery.at)
                if (viewing === "hold") {
                    scheduleAttention(id)
                    return false
                }
                if (viewing === "seen") return await finish()
                const attempt: { reading: Reading | null; released: boolean } = { reading: null, released: false }
                const writes = watchWrites()
                const compose = async () => {
                    writes.restart()
                    attempt.reading = await readAttention(id)
                    return attempt.reading && composePayload(attempt.reading, device.keys)
                }
                const releaseRead = async () => {
                    const read = attempt.reading!
                    // Antes da gravação: se ela falhar sem resposta, a marca pode ter ficado.
                    attempt.released = true
                    if (!(await release(read, deviceId, delivery.key))) return false
                    if (!writes.touched(sourceIds(read))) return true
                    // Outra gravação chegou ao banco (ou está a caminho) enquanto a resposta desta voltava: lê de novo.
                    await undoRelease(read, deviceId)
                    return false
                }
                const outcome = await sendToDevice(deviceId, compose, releaseRead)
                    .catch((error: unknown) => {
                        failed(deviceId, "preparar", error)
                        return "retry" as const
                    })
                    .finally(writes.close)
                const attempts = device.attempts + 1
                if (outcome !== "retry" || attempts >= MAX_ATTEMPTS) return await finish()
                if (attempt.reading && attempt.released) await undoRelease(attempt.reading, deviceId)
                await WorkbenchAttention.updateOne(mine, { $set: { [`${path}.attempts`]: attempts } })
                return false
            } catch (error) {
                failed(deviceId, "registrar", error)
                return false
            }
        }),
    )
    if (finished.every(Boolean)) await WorkbenchAttention.updateOne(mine, { $set: { delivery: null } })
}

async function observe(id: string): Promise<void> {
    if (!isValidObjectId(id)) return
    await dbConnect()
    // Logo depois de um reinício, a varredura da retomada decide antes se a execução perdida volta sozinha.
    await waitRestartSweep()
    const reading = await readAttention(id)
    if (!reading) return forgetWorkbenchAttention([id])
    const attention = reading.requests
    const known = await WorkbenchAttention.findById(id).lean()
    const pending = known?.delivery ?? null
    if (!attention) {
        if (pending) await WorkbenchAttention.updateOne({ _id: id }, { $set: { delivery: null } })
        return
    }
    const reserved = await reserve(id, reading, attention, known)
    // Mesa excluída enquanto a reserva era gravada: o registro não pode sobrar.
    if (reserved && !(await AgenticWorkbench.exists({ _id: id }))) return forgetWorkbenchAttention([id])
    if (reserved) return deliver(id, reading, reserved)
    if (!pending) return
    // Entrega que ficou para depois: cada dispositivo só recebe se a mesa ainda esperar o que ele não viu.
    await deliver(id, reading, pending)
}

export const observeWorkbench = (id: string): Promise<void> => serialized(id, () => observe(id))

/** Rotina de 1 minuto: confere as mesas não concluídas e refaz as entregas pendentes. */
export async function observeAllWorkbenches(): Promise<void> {
    if (!attentionEnabled()) return
    await dbConnect()
    const [docs, pending] = await Promise.all([
        AgenticWorkbench.find({ stage: { $ne: "done" } }).select({ _id: 1, updatedAt: 1 }).lean(),
        WorkbenchAttention.find({ delivery: { $ne: null } }).select({ _id: 1 }).lean(),
    ])
    const recent = new Set(docs.filter((doc) => Date.now() - new Date(doc.updatedAt).getTime() < ATTENTION_SETTLE_MS).map((doc) => String(doc._id)))
    for (const id of new Set([...docs, ...pending].map((doc) => String(doc._id)))) {
        if (isAttentionScheduled(id)) continue
        // Mudou agora: espera assentar, como no evento.
        if (recent.has(id)) scheduleAttention(id)
        else await observeWorkbench(id).catch((error: unknown) => logger.warn({ err: error, workbenchId: id }, "[agentic-attention] Falha ao observar a mesa"))
    }
}

/** Mesas excluídas: apaga os pedidos registrados (chamar depois de apagar a mesa). */
export async function forgetWorkbenchAttention(ids: string[]): Promise<void> {
    if (ids.length) await WorkbenchAttention.deleteMany({ _id: { $in: ids } })
}
