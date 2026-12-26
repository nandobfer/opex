import { isValidObjectId } from "mongoose"
import { dbConnect } from "@/lib/db"
import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { WorkbenchAttention, type IAttentionDelivery, type IAttentionDevice, type IWorkbenchAttention } from "@/lib/db/models/Push"
import { TaskRefinement } from "@/lib/db/models/Refinement"
import { logger } from "@/lib/logger"
import { PUSH_VIEWING_TTL_MS, type PushPayload } from "@/features/push/constants"
import { pushDeviceIds, pushViewing, sendToDevice, workbenchPushPayload } from "@/features/push/server/subscriptions"
import { workbenchAttention, type AttentionRequest } from "../attention"
import { ATTENTION_SETTLE_MS, attentionEnabled, isAttentionScheduled, scheduleAttention } from "./attention-schedule"
import { asRunState, asStage } from "./dto"
import { isWorkbenchActive } from "./hub"
import { runObserver, waitRestartSweep } from "./restart-state"

/**
 * Aviso ao dono quando uma mesa passa a esperar por ele (OPE-286). Observa o estado **salvo** (nunca altera a mesa), reserva
 * cada pedido uma única vez e entrega aos dispositivos. Quem dispara: `publishAgentic` (após uma pausa) e a rotina de 1 minuto,
 * que cobre reinício, gravações sem evento e entregas pendentes.
 */

const MAX_ATTEMPTS = 5
const KEEP_KEYS = 200

const WORKBENCH_FIELDS = { taskId: 1, taskCode: 1, taskTitle: 1, stage: 1, runState: 1, pendingPermissions: 1, pendingForms: 1, pendingTurn: 1, sentinel: 1, turnStartedAt: 1, heartbeatAt: 1, runOwner: 1, restart: 1, stopRequestedAt: 1, reconnect: 1, deletionRequestedAt: 1, updatedAt: 1 } as const
const REFINEMENT_FIELDS = { runState: 1, pendingPermissions: 1, pendingForms: 1, turnStartedAt: 1, heartbeatAt: 1, runOwner: 1, restart: 1, stopRequestedAt: 1, reconnect: 1, resolved: 1, closedAt: 1 } as const

async function attentionOf(doc: IAgenticWorkbench): Promise<AttentionRequest[] | null> {
    const stage = asStage(doc.stage)
    const refinement = stage === "refining" || stage === "spec_ready" ? await TaskRefinement.findOne({ taskId: doc.taskId }).select(REFINEMENT_FIELDS).lean() : null
    return workbenchAttention(
        { ...doc, stage, runState: asRunState(doc.runState), live: isWorkbenchActive(String(doc._id)) },
        refinement ? { ...refinement, runState: asRunState(refinement.runState), live: isWorkbenchActive(String(refinement._id)) } : null,
        runObserver(),
    )
}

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
async function reserve(id: string, attention: AttentionRequest[], known: IWorkbenchAttention | null): Promise<IAttentionDelivery | null> {
    const fresh = attention.map((request) => request.key).filter((key) => !known?.keys.includes(key))
    if (fresh.length === 0) return null
    if (!known) {
        await WorkbenchAttention.updateOne({ _id: id }, { $setOnInsert: { keys: [], delivery: null } }, { upsert: true }).catch((error: unknown) => {
            if ((error as { code?: number }).code !== 11000) throw error
        })
    }
    const ids = await pushDeviceIds()
    // O dispositivo que ainda não recebeu o aviso anterior continua devendo aqueles pedidos, menos os que talvez já mostrou.
    const owed = (device: IAttentionDevice | undefined) => (device && !device.sending ? device.keys : [])
    const devices = Object.fromEntries(ids.map((deviceId) => [deviceId, { attempts: 0, keys: [...fresh, ...owed(known?.delivery?.devices[deviceId])] }]))
    const delivery: IAttentionDelivery = { key: fresh.at(-1)!, at: new Date(), devices }
    // O aviso por entregar entra na mesma gravação da reserva: se o processo cair aqui, a rotina ainda o entrega.
    const written = await WorkbenchAttention.updateOne({ _id: id, $and: fresh.map((key) => ({ keys: { $ne: key } })) }, { $push: { keys: { $each: fresh, $slice: -KEEP_KEYS } }, $set: { delivery: ids.length ? delivery : null } })
    return written.modifiedCount === 1 ? delivery : null
}

const loadWorkbench = async (id: string) => (await AgenticWorkbench.findById(id).select(WORKBENCH_FIELDS).lean()) as IAgenticWorkbench | null

/** Aviso com o que ainda está em aberto entre estes pedidos, pelo estado salvo agora; `null` se nenhum está. */
async function composePayload(id: string, keys: string[]): Promise<PushPayload | null> {
    const doc = await loadWorkbench(id)
    const open = ((doc && (await attentionOf(doc))) ?? []).filter((request) => keys.includes(request.key))
    return doc && open.length ? workbenchPushPayload({ id, taskId: doc.taskId, taskCode: doc.taskCode, taskTitle: doc.taskTitle }, open) : null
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
 * aviso na tela, então lá não se repete: a marca `sending`, gravada imediatamente antes da requisição, encerra o que ficou sem resultado.
 */
async function deliver(id: string, delivery: IAttentionDelivery): Promise<void> {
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
                if (device.sending) return await finish()
                const viewing = await viewingState(deviceId, id, delivery.at)
                if (viewing === "hold") {
                    scheduleAttention(id)
                    return false
                }
                if (viewing === "seen") return await finish()
                const markSending = () => WorkbenchAttention.updateOne(mine, { $set: { [`${path}.sending`]: true } })
                const outcome = await sendToDevice(deviceId, () => composePayload(id, device.keys), markSending).catch((error: unknown) => {
                    failed(deviceId, "preparar", error)
                    return "retry" as const
                })
                const attempts = device.attempts + 1
                if (outcome !== "retry" || attempts >= MAX_ATTEMPTS) return await finish()
                await WorkbenchAttention.updateOne(mine, { $set: { [`${path}.attempts`]: attempts }, $unset: { [`${path}.sending`]: "" } })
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
    const doc = await loadWorkbench(id)
    if (!doc) return forgetWorkbenchAttention([id])
    const attention = await attentionOf(doc)
    const known = await WorkbenchAttention.findById(id).lean()
    const pending = known?.delivery ?? null
    if (!attention) {
        if (pending) await WorkbenchAttention.updateOne({ _id: id }, { $set: { delivery: null } })
        return
    }
    const reserved = await reserve(id, attention, known)
    // Mesa excluída enquanto a reserva era gravada: o registro não pode sobrar.
    if (reserved && !(await AgenticWorkbench.exists({ _id: id }))) return forgetWorkbenchAttention([id])
    if (reserved) return deliver(id, reserved)
    if (!pending) return
    // Entrega que ficou para depois: cada dispositivo só recebe se a mesa ainda esperar o que ele não viu.
    await deliver(id, pending)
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
