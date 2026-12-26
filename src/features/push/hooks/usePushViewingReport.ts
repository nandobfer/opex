"use client"

import { useEffect } from "react"
import { reportPushViewing } from "../client"
import { PUSH_VIEWING_BEAT_MS } from "../constants"
import { onViewedWorkbenchChange, viewedWorkbench } from "../viewed-workbench"

/**
 * Informa ao servidor a mesa em foco nesta janela (OPE-286): no Safari, um push recebido precisa ser mostrado, então quem
 * decide suprimir é o servidor, antes do envio. Nos outros navegadores `reportPushViewing` não faz nada.
 */
export function usePushViewingReport(): void {
    useEffect(() => {
        // Endereço sem HTTPS: não há Web Push nem `randomUUID`.
        if (typeof crypto.randomUUID !== "function") return
        const windowId = crypto.randomUUID()
        let sent: string | null = null
        let seq = 0
        let queue: Promise<unknown> = Promise.resolve()
        const report = (viewing: string | null) => {
            if (!viewing && !sent) return
            sent = viewing
            // Datado e numerado agora, não no envio: o servidor ignora o que chega fora de ordem. Se um relato se perder, a
            // marca vence sozinha.
            const observed = { workbenchId: viewing, windowId, seq: ++seq, observedAt: performance.now() }
            queue = queue.then(() => reportPushViewing(observed)).catch(() => undefined)
        }
        const refresh = () => report(document.visibilityState === "visible" && document.hasFocus() ? viewedWorkbench() : null)
        const leave = () => report(null)

        const stopWatching = onViewedWorkbenchChange(refresh)
        const timer = setInterval(refresh, PUSH_VIEWING_BEAT_MS)
        window.addEventListener("focus", refresh)
        window.addEventListener("blur", leave)
        window.addEventListener("pagehide", leave)
        document.addEventListener("visibilitychange", refresh)
        refresh()
        return () => {
            stopWatching()
            clearInterval(timer)
            window.removeEventListener("focus", refresh)
            window.removeEventListener("blur", leave)
            window.removeEventListener("pagehide", leave)
            document.removeEventListener("visibilitychange", refresh)
            leave()
        }
    }, [])
}
