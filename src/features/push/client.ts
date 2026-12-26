import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { needsVisiblePush } from "./constants"
import { readPushIntent, revertPushChange, settlePushChange, startPushChange, withPushLock } from "./device-state"
import type { PushConfigDto, PushDeviceDto, PushViewingDto } from "./schemas"
import { pushSupport, readPushEnvironment, type PushDeviceState } from "./support"

/** Inscrição deste dispositivo no navegador e no servidor (OPE-286). */

const READY_TIMEOUT_MS = 10_000
/** Pedidos feitos com a trava ou em fila: uma rede parada não pode prender os próximos. */
const LOCKED_REQUEST = { timeout: 10_000 }
const DISABLED_MEANWHILE = "As notificações foram desativadas neste dispositivo em outra aba."

async function serviceWorker(): Promise<ServiceWorkerRegistration> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("O service worker do Opex não respondeu. Recarregue a página e tente de novo.")), READY_TIMEOUT_MS)
    })
    return Promise.race([navigator.serviceWorker.ready, timeout]).finally(() => clearTimeout(timer))
}

const currentSubscription = async () => (await serviceWorker()).pushManager.getSubscription()

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
    const binary = atob(base64Url.replace(/-/g, "+").replace(/_/g, "/"))
    return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

const sameKey = (current: ArrayBuffer | null, expected: Uint8Array) => {
    if (!current) return true
    const bytes = new Uint8Array(current)
    return bytes.length === expected.length && bytes.every((byte, index) => byte === expected[index])
}

/** O servidor identifica o dispositivo pelo SHA-256 do endereço de entrega. */
async function deviceIdOf(endpoint: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint))
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/**
 * Cria (ou reaproveita) a inscrição e a registra no servidor. `null` se o dono desativou enquanto isto esperava a rede,
 * nesta ou em outra aba: a desativação sempre prevalece.
 */
async function subscribeDevice(): Promise<PushDeviceDto | null> {
    const { publicKey } = unwrapApi((await api.get<ApiResponse<PushConfigDto>>("/push")).data)
    const key = keyBytes(publicKey)
    const { pushManager } = await serviceWorker()
    return withPushLock(async () => {
        if ((await readPushIntent()) === "off") return null
        let subscription = await pushManager.getSubscription()
        // Inscrição presa a outra chave do servidor: nada enviado por este Opex chegaria nela.
        if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
            await subscription.unsubscribe()
            subscription = null
        }
        subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
        const device = unwrapApi((await api.post<ApiResponse<PushDeviceDto>>("/push/subscriptions", { subscription: subscription.toJSON() }, LOCKED_REQUEST)).data)
        await settlePushChange("on")
        return device
    })
}

export async function readPushDevice(): Promise<PushDeviceState> {
    const support = pushSupport(readPushEnvironment())
    if (support !== "ready") return support
    return Notification.permission === "granted" && (await readPushIntent()) !== "off" && (await currentSubscription()) ? "active" : "inactive"
}

/** Só a partir de um clique: é aqui que o navegador pede a permissão. */
export async function enablePushDevice(): Promise<PushDeviceState> {
    const permission = await Notification.requestPermission()
    if (permission !== "granted") return permission === "denied" ? "blocked" : "inactive"
    const attempt = await startPushChange("on")
    let device: PushDeviceDto | null
    try {
        device = await subscribeDevice()
    } catch (error) {
        // Não ativou: a tela mostra desativada, e abrir o app não ativa sozinho depois. Se outra aba ativou ou assumiu a
        // escolha enquanto isto falhava, a inscrição é dela e fica.
        await withPushLock(async () => {
            if ((await revertPushChange(attempt, "off")) === "off") await (await currentSubscription())?.unsubscribe()
        }).catch(() => undefined)
        throw error
    }
    if (!device) throw new Error(DISABLED_MEANWHILE)
    return "active"
}

/** A escolha é gravada antes de tudo: uma sincronização que esteja no meio do caminho em outra aba desiste. */
export async function disablePushDevice(): Promise<PushDeviceState> {
    const attempt = await startPushChange("off")
    try {
        await withPushLock(async () => {
            const subscription = await currentSubscription()
            if (subscription) {
                await api.delete(`/push/subscriptions/${await deviceIdOf(subscription.endpoint)}`, LOCKED_REQUEST)
                await subscription.unsubscribe()
            }
            await settlePushChange("off")
        })
    } catch (error) {
        await revertPushChange(attempt, "on")
        throw error
    }
    return "inactive"
}

export async function testPushDevice(): Promise<void> {
    const device = await subscribeDevice()
    if (!device) throw new Error(DISABLED_MEANWHILE)
    await api.post("/push/test", { deviceId: device.id })
}

/** Ao abrir o app: confirma no servidor a inscrição ativa ou refaz a que o navegador perdeu. Nunca pede permissão. */
export async function syncPushDevice(): Promise<void> {
    if (pushSupport(readPushEnvironment()) !== "ready" || Notification.permission !== "granted") return
    const intent = await readPushIntent()
    if (intent !== "off" && (intent === "on" || (await currentSubscription()))) await subscribeDevice()
}

export interface PushViewingReport {
    /** Mesa em foco nesta janela; `null` ao sair. */
    workbenchId: string | null
    windowId: string
    /** Ordem do relato na janela. */
    seq: number
    /** `performance.now()` de quando o foco foi observado: o envio pode demorar. */
    observedAt: number
}

/** Hora do servidor recebida na última resposta e o `performance.now()` do recebimento. */
let serverClock: { now: number; receivedAt: number } | null = null

/**
 * Relata a mesa em foco, só no dispositivo que precisa mostrar todo push recebido. O instante observado vai na hora do
 * servidor, sem depender do relógio do aparelho: conta a partir da última resposta, que foi datada antes de chegar aqui.
 * Assim ele nunca fica à frente do real, e um foco antigo não passa por confirmação de um pedido novo.
 */
export async function reportPushViewing({ workbenchId, windowId, seq, observedAt }: PushViewingReport): Promise<void> {
    if (pushSupport(readPushEnvironment()) !== "ready") return
    const subscription = await currentSubscription()
    if (!subscription || !needsVisiblePush(subscription.endpoint)) return
    const deviceId = await deviceIdOf(subscription.endpoint)
    const seenAt = serverClock ? Math.floor(serverClock.now + observedAt - serverClock.receivedAt) : null
    const { now } = unwrapApi((await api.post<ApiResponse<PushViewingDto>>("/push/viewing", { deviceId, windowId, workbenchId, seq, seenAt }, LOCKED_REQUEST)).data)
    serverClock = { now, receivedAt: performance.now() }
}
