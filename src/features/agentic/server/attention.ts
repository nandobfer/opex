import { isValidObjectId, Types, type ClientSession } from "mongoose"
import { dbConnect } from "@/lib/db"
import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { WorkbenchAttention, type IAttentionDelivery, type IWorkbenchAttention } from "@/lib/db/models/Push"
import { TaskRefinement, type ITaskRefinement } from "@/lib/db/models/Refinement"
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
/** Tentativas de travar a mesa quando outra gravação está em curso. */
const LOCK_ROUNDS = 10
const LOCK_WAIT_MS = 50
/** Tempo máximo com a mesa travada. O normal são poucos milissegundos; passou disso, o aviso fica para a próxima tentativa. */
const LOCK_LIMIT_MS = 2_000

const WORKBENCH_FIELDS = { taskId: 1, taskCode: 1, taskTitle: 1, stage: 1, runState: 1, pendingPermissions: 1, pendingForms: 1, pendingTurn: 1, sentinel: 1, turnStartedAt: 1, heartbeatAt: 1, runOwner: 1, restart: 1, stopRequestedAt: 1, reconnect: 1, deletionRequestedAt: 1 } as const
const REFINEMENT_FIELDS = { runState: 1, pendingPermissions: 1, pendingForms: 1, turnStartedAt: 1, heartbeatAt: 1, runOwner: 1, restart: 1, stopRequestedAt: 1, reconnect: 1, resolved: 1, closedAt: 1 } as const

type Refinement = Pick<ITaskRefinement, "_id" | keyof typeof REFINEMENT_FIELDS>

/** O estado salvo num instante: a mesa e o que ela pede. */
interface Reading {
    doc: IAgenticWorkbench
    requests: AttentionRequest[] | null
}

/** Gravação que só serve para travar o documento: o valor precisa mudar, e o campo não existe no schema. */
const lockUpdate = () => ({ $set: { pushLock: new Types.ObjectId() } })
const lockOptions = (session: ClientSession) => ({ session, strict: false, timestamps: false }) as const

/** Com `session`, lê travando os documentos na transação dela (ver `holdAttention`). */
async function readAttention(id: string, session?: ClientSession): Promise<Reading | null> {
    const doc = (await (session ? AgenticWorkbench.findOneAndUpdate({ _id: id }, lockUpdate(), lockOptions(session)).select(WORKBENCH_FIELDS).lean() : AgenticWorkbench.findById(id).select(WORKBENCH_FIELDS).lean())) as IAgenticWorkbench | null
    if (!doc) return null
    const stage = asStage(doc.stage)
    const readRefinement = async (): Promise<Refinement | null> =>
        session ? TaskRefinement.findOneAndUpdate({ taskId: doc.taskId }, lockUpdate(), lockOptions(session)).select(REFINEMENT_FIELDS).lean() : TaskRefinement.findOne({ taskId: doc.taskId }).select(REFINEMENT_FIELDS).lean()
    const refinement = stage === "refining" || stage === "spec_ready" ? await readRefinement() : null
    const requests = workbenchAttention(
        { ...doc, stage, runState: asRunState(doc.runState), live: isWorkbenchActive(id) },
        refinement ? { ...refinement, runState: asRunState(refinement.runState), live: isWorkbenchActive(String(refinement._id)) } : null,
        runObserver(),
    )
    return { doc, requests }
}

interface Hold {
    reading: Reading | null
    /** Aguarda algo com a mesa travada. Falha assim que o prazo da trava acaba, para quem espera desistir e soltá-la. */
    within: <T>(work: Promise<T>) => Promise<T>
    free: () => void
}

/**
 * Trava a mesa (e o refinamento, quando a espera vem dele) e a lê já travada. A trava é uma transação que grava nos documentos e é
 * sempre desfeita: nada muda neles, e a gravação de **qualquer** processo do mesmo banco (a prévia inclusive) espera o `free`.
 * Ela dura no máximo `LOCK_LIMIT_MS`, responda o banco ou não: a resposta do dono não pode esperar o aviso.
 */
async function holdAttention(id: string): Promise<Hold> {
    const session = await AgenticWorkbench.startSession()
    const limit = performance.now() + LOCK_LIMIT_MS
    const overdue = () => new Error("Prazo da trava da mesa esgotado")
    let expire = () => {}
    const expired = new Promise<never>((_, reject) => (expire = () => reject(overdue())))
    expired.catch(() => undefined)
    // Encerrar a sessão desfaz a transação aberta.
    const free = () => {
        clearTimeout(timer)
        void session.endSession().catch(() => undefined)
    }
    const timer = setTimeout(() => expire(), LOCK_LIMIT_MS)
    const within = async <T>(work: Promise<T>): Promise<T> => {
        const result = await Promise.race([work, expired])
        // O processo pode ter ficado parado: a confirmação chega antes de o temporizador rodar.
        if (performance.now() >= limit) throw overdue()
        return result
    }
    const read = async (): Promise<Reading | null> => {
        for (let round = 1; ; round++) {
            session.startTransaction()
            try {
                return await readAttention(id, session)
            } catch (error) {
                // Outra gravação chegou antes (ou outro dispositivo está com a trava): começa de novo, a partir do que ela deixou.
                const conflict = (error as { hasErrorLabel?: (label: string) => boolean }).hasErrorLabel?.("TransientTransactionError")
                if (!conflict || round === LOCK_ROUNDS || performance.now() >= limit) throw error
                await session.abortTransaction().catch(() => undefined)
                await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_MS))
            }
        }
    }
    try {
        return { reading: await within(read()), within, free }
    } catch (error) {
        free()
        throw error
    }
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
    const owed = (deviceId: string) => {
        const previous = known?.delivery?.devices[deviceId]
        return previous && !previous.sending ? previous.keys : []
    }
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
 * aviso na tela, então lá não se repete: o que ficou marcado como em envio e sem resultado é encerrado.
 */
async function deliver(id: string, delivery: IAttentionDelivery): Promise<void> {
    const mine = { _id: id, "delivery.key": delivery.key }
    const failed = (deviceId: string, step: string, error: unknown) => logger.warn({ reason: error instanceof Error ? error.name : "desconhecido", deviceId, workbenchId: id }, `[agentic-attention] Falha ao ${step} o aviso`)
    const finished = await Promise.all(
        Object.entries(delivery.devices).map(async ([deviceId, device]) => {
            const path = `delivery.devices.${deviceId}`
            /** Só enquanto esta tentativa é a atual: a gravação que o banco atrasa não alcança a tentativa seguinte. */
            const current = { ...mine, [`${path}.attempts`]: device.attempts }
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
                let hold: Hold | null = null
                const compose = async (exclusive: boolean) => {
                    if (!exclusive) {
                        const reading = await readAttention(id)
                        return reading && composePayload(reading, device.keys)
                    }
                    hold = await holdAttention(id)
                    return hold.reading && composePayload(hold.reading, device.keys)
                }
                const mark = async () => {
                    const write = async () => await WorkbenchAttention.updateOne(current, { $set: { [`${path}.sending`]: true } })
                    const { matchedCount } = await hold!.within(write())
                    if (matchedCount !== 1) throw new Error("A entrega mudou antes do envio")
                }
                const outcome = await sendToDevice(deviceId, compose, { before: mark, after: () => hold?.free() })
                    .catch((error: unknown) => {
                        failed(deviceId, "preparar", error)
                        return "retry" as const
                    })
                    .finally(() => hold?.free())
                const attempts = device.attempts + 1
                if (outcome !== "retry" || attempts >= MAX_ATTEMPTS) return await finish()
                // Nada foi entregue: a marca sai, mesmo que a gravação dela tenha falhado sem resposta. Se ainda chegar, `current` a barra.
                await WorkbenchAttention.updateOne(current, { $set: { [`${path}.attempts`]: attempts }, $unset: { [`${path}.sending`]: "" } })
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
