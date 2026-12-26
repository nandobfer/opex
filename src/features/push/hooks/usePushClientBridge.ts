"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { syncPushDevice } from "../client"
import { PUSH_MESSAGE_NAVIGATE, PUSH_MESSAGE_VIEWING } from "../constants"
import { viewedWorkbench } from "../viewed-workbench"
import { usePushViewingReport } from "./usePushViewingReport"

/**
 * Lado da janela nas notificações (OPE-286): diz ao service worker qual mesa está na tela e navega por dentro do app quando
 * uma notificação é clicada (sem recarregar). Ao montar, confere a inscrição do dispositivo.
 */
export function usePushClientBridge(): void {
    const router = useRouter()
    usePushViewingReport()

    useEffect(() => {
        if (!("serviceWorker" in navigator) || !navigator.serviceWorker) return
        const container = navigator.serviceWorker
        const onMessage = (event: MessageEvent) => {
            const message = event.data as { type?: string; workbenchId?: string; url?: string } | null
            const reply = event.ports?.[0]
            if (message?.type === PUSH_MESSAGE_VIEWING) reply?.postMessage(viewedWorkbench() === message.workbenchId)
            if (message?.type === PUSH_MESSAGE_NAVIGATE && message.url?.startsWith("/")) {
                reply?.postMessage(true)
                router.push(message.url)
            }
        }
        container.addEventListener("message", onMessage)
        return () => container.removeEventListener("message", onMessage)
    }, [router])

    useEffect(() => {
        // Melhor esforço: a tela de Notificações mostra o erro quando o dono age.
        void Promise.resolve().then(syncPushDevice).catch(() => undefined)
    }, [])
}
