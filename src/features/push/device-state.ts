import { BASE_PATH, withBasePath } from "@/lib/base-path"
import { PUSH_CHOICE_LOCK, PUSH_LOCK, PUSH_STATE_CACHE, PUSH_STATE_PATH } from "./constants"

/** Escolha do dono neste dispositivo (OPE-286), a mesma para todas as abas e para o service worker. */
export type PushIntent = "on" | "off"

interface PushChoice {
    /** O que vale agora, já durante a tentativa. */
    intent: PushIntent
    /** Última tentativa de ligar ou desligar: só ela pode desfazer a própria mudança. */
    attempt: string
    /** Última mudança que terminou bem, em qualquer aba: é para ela que uma falha volta. */
    settled: PushIntent | null
}

const CHOICE_URL = withBasePath(`${PUSH_STATE_PATH}choice`)

async function readChoice(): Promise<PushChoice | null> {
    const saved = await (await caches.open(PUSH_STATE_CACHE)).match(CHOICE_URL)
    return saved ? ((await saved.json()) as PushChoice) : null
}

/** Lê e grava com uma trava curta: duas abas não sobrescrevem a mudança uma da outra. */
async function updateChoice(change: (current: PushChoice | null) => PushChoice | null): Promise<PushChoice | null> {
    return await navigator.locks.request(PUSH_CHOICE_LOCK + BASE_PATH, async () => {
        const next = change(await readChoice())
        if (next) await (await caches.open(PUSH_STATE_CACHE)).put(CHOICE_URL, new Response(JSON.stringify(next)))
        return next
    })
}

export async function readPushIntent(): Promise<PushIntent | null> {
    return (await readChoice())?.intent ?? null
}

/** Grava a escolha antes de cumpri-la e devolve a identidade da tentativa. */
export async function startPushChange(intent: PushIntent): Promise<string> {
    const attempt = crypto.randomUUID()
    await updateChoice((current) => ({ intent, attempt, settled: current?.settled ?? null }))
    return attempt
}

/** O dispositivo ficou mesmo ligado ou desligado. */
export async function settlePushChange(settled: PushIntent): Promise<void> {
    await updateChoice((current) => ({ intent: current?.intent ?? settled, attempt: current?.attempt ?? "", settled }))
}

/** Desfaz a tentativa que falhou e devolve a escolha que voltou a valer; `null` se outra tentativa já assumiu. */
export async function revertPushChange(attempt: string, fallback: PushIntent): Promise<PushIntent | null> {
    const reverted = await updateChoice((current) => (current?.attempt === attempt ? { ...current, intent: current.settled ?? fallback } : null))
    return reverted?.intent ?? null
}

/** Um de cada vez, entre abas e service worker: quem mexe na inscrição confere a escolha do dono já com a trava. */
export async function withPushLock<T>(run: () => Promise<T>): Promise<T> {
    return await navigator.locks.request(PUSH_LOCK + BASE_PATH, run)
}
