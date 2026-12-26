import { isValidObjectId } from "mongoose"
import { dbConnect } from "@/lib/db"
import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { WorkbenchAttention, type IAttentionDelivery } from "@/lib/db/models/Push"
import { TaskRefinement } from "@/lib/db/models/Refinement"
import { logger } from "@/lib/logger"
import { pushDeviceIds, sendToDevice, workbenchPushPayload } from "@/features/push/server/subscriptions"
import { workbenchAttention, type WorkbenchAttention as Attention } from "../attention"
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

async function attentionOf(doc: IAgenticWorkbench): Promise<Attention | null> {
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
async function reserve(id: string, attention: Attention): Promise<IAttentionDelivery | null> {
    const known = await WorkbenchAttention.findById(id).lean()
    if (attention.keys.every((key) => known?.keys.includes(key))) return null
    if (!known) {
        await WorkbenchAttention.updateOne({ _id: id }, { $setOnInsert: { keys: [], delivery: null } }, { upsert: true }).catch((error: unknown) => {
            if ((error as { code?: number }).code !== 11000) throw error
        })
    }
    const devices = (await pushDeviceIds()).map((deviceId) => ({ id: deviceId, attempts: 0 }))
    let reserved: IAttentionDelivery | null = null
    for (const key of attention.keys) {
        const delivery: IAttentionDelivery = { key, reason: attention.reason, devices }
        // O aviso por entregar entra na mesma gravação da reserva: se o processo cair aqui, a rotina ainda o entrega.
        const written = await WorkbenchAttention.updateOne({ _id: id, keys: { $ne: key } }, { $push: { keys: { $each: [key], $slice: -KEEP_KEYS } }, $set: { delivery: devices.length ? delivery : null } })
        if (written.modifiedCount === 1) reserved = delivery
    }
    return reserved
}

async function deliver(doc: IAgenticWorkbench, delivery: IAttentionDelivery): Promise<void> {
    const id = String(doc._id)
    const payload = workbenchPushPayload({ id, taskId: doc.taskId, taskCode: doc.taskCode, taskTitle: doc.taskTitle }, delivery)
    const left = await Promise.all(
        delivery.devices.map(async (device) => {
            const outcome = await sendToDevice(device.id, payload).catch((error: unknown) => {
                logger.warn({ reason: error instanceof Error ? error.name : "desconhecido", deviceId: device.id, workbenchId: id }, "[agentic-attention] Falha ao preparar o aviso")
                return "retry" as const
            })
            const attempts = device.attempts + 1
            return outcome === "retry" && attempts < MAX_ATTEMPTS ? [{ id: device.id, attempts }] : []
        }),
    )
    const devices = left.flat()
    await WorkbenchAttention.updateOne({ _id: id, "delivery.key": delivery.key }, { $set: { delivery: devices.length ? { ...delivery, devices } : null } })
}

async function observe(id: string): Promise<void> {
    if (!isValidObjectId(id)) return
    await dbConnect()
    // Logo depois de um reinício, a varredura da retomada decide antes se a execução perdida volta sozinha.
    await waitRestartSweep()
    const doc = (await AgenticWorkbench.findById(id).select(WORKBENCH_FIELDS).lean()) as IAgenticWorkbench | null
    if (!doc) return forgetWorkbenchAttention([id])
    const attention = await attentionOf(doc)
    const pending = (await WorkbenchAttention.findById(id).lean())?.delivery ?? null
    if (!attention) {
        if (pending) await WorkbenchAttention.updateOne({ _id: id }, { $set: { delivery: null } })
        return
    }
    const reserved = await reserve(id, attention)
    // Mesa excluída enquanto a reserva era gravada: o registro não pode sobrar.
    if (reserved && !(await AgenticWorkbench.exists({ _id: id }))) return forgetWorkbenchAttention([id])
    if (reserved) return deliver(doc, reserved)
    if (!pending) return
    // Entrega que falhou antes: só vale enquanto a mesa espera o mesmo pedido.
    if (attention.keys.includes(pending.key)) await deliver(doc, pending)
    else await WorkbenchAttention.updateOne({ _id: id }, { $set: { delivery: null } })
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
