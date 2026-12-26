import { BASE_PATH, withBasePath } from "@/lib/base-path"
import { PUSH_LOCK, PUSH_STATE_CACHE, PUSH_STATE_PATH } from "./constants"

/** Escolha do dono neste dispositivo (OPE-286), a mesma para todas as abas e para o service worker. */
export type PushIntent = "on" | "off"

const INTENT_URL = withBasePath(`${PUSH_STATE_PATH}intent`)

export async function readPushIntent(): Promise<PushIntent | null> {
    const saved = await (await caches.open(PUSH_STATE_CACHE)).match(INTENT_URL)
    return saved ? ((await saved.text()) as PushIntent) : null
}

export async function savePushIntent(intent: PushIntent): Promise<void> {
    await (await caches.open(PUSH_STATE_CACHE)).put(INTENT_URL, new Response(intent))
}

/** Um de cada vez, entre abas e service worker: quem mexe na inscrição confere a escolha do dono já com a trava. */
export async function withPushLock<T>(run: () => Promise<T>): Promise<T> {
    return await navigator.locks.request(PUSH_LOCK + BASE_PATH, run)
}
