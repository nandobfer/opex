import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { PushConfigDto, PushDeviceDto } from "./schemas"
import { pushSupport, readPushEnvironment, type PushDeviceState } from "./support"

/** Inscrição deste dispositivo no navegador e no servidor (OPE-286). */

/** Lembra que o dono ativou aqui: se o navegador perder a inscrição, o app a refaz ao abrir. */
const ENABLED_KEY = "opex:push-enabled:v1"
const READY_TIMEOUT_MS = 10_000

function rememberEnabled(enabled: boolean): void {
    try {
        if (enabled) localStorage.setItem(ENABLED_KEY, "1")
        else localStorage.removeItem(ENABLED_KEY)
    } catch {
        // Armazenamento bloqueado: só perde a reativação automática.
    }
}

function wasEnabled(): boolean {
    try {
        return localStorage.getItem(ENABLED_KEY) === "1"
    } catch {
        return false
    }
}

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

/** Cria (ou reaproveita) a inscrição e a registra no servidor. */
async function subscribeDevice(): Promise<PushDeviceDto> {
    const { publicKey } = unwrapApi((await api.get<ApiResponse<PushConfigDto>>("/push")).data)
    const key = keyBytes(publicKey)
    const { pushManager } = await serviceWorker()
    let subscription = await pushManager.getSubscription()
    // Inscrição presa a outra chave do servidor: nada enviado por este Opex chegaria nela.
    if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
        await subscription.unsubscribe()
        subscription = null
    }
    subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
    return unwrapApi((await api.post<ApiResponse<PushDeviceDto>>("/push/subscriptions", { subscription: subscription.toJSON() })).data)
}

export async function readPushDevice(): Promise<PushDeviceState> {
    const support = pushSupport(readPushEnvironment())
    if (support !== "ready") return support
    return Notification.permission === "granted" && (await currentSubscription()) ? "active" : "inactive"
}

/** Só a partir de um clique: é aqui que o navegador pede a permissão. */
export async function enablePushDevice(): Promise<PushDeviceState> {
    const permission = await Notification.requestPermission()
    if (permission !== "granted") return permission === "denied" ? "blocked" : "inactive"
    await subscribeDevice()
    rememberEnabled(true)
    return "active"
}

export async function disablePushDevice(): Promise<PushDeviceState> {
    const subscription = await currentSubscription()
    if (subscription) {
        await api.delete(`/push/subscriptions/${await deviceIdOf(subscription.endpoint)}`)
        await subscription.unsubscribe()
    }
    rememberEnabled(false)
    return "inactive"
}

export async function testPushDevice(): Promise<void> {
    const { id } = await subscribeDevice()
    await api.post("/push/test", { deviceId: id })
}

/** Ao abrir o app: confirma no servidor a inscrição ativa ou refaz a que o navegador perdeu. Nunca pede permissão. */
export async function syncPushDevice(): Promise<void> {
    if (pushSupport(readPushEnvironment()) !== "ready" || Notification.permission !== "granted") return
    if ((await currentSubscription()) || wasEnabled()) await subscribeDevice()
}
