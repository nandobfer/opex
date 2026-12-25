"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { PROGNOSTIC_MONITOR_EVENT } from "../monitor/constants"
import { noticePath } from "../monitor/paths"
import type { MonitorEvent } from "../monitor/types"
import { monitorKey, readMonitor } from "./useMonitor"

/** Avisos do acompanhamento em qualquer tela. Quem estava fora os encontra no épico. */
export function usePrognosticToasts(): void {
    const router = useRouter()
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const seen = new Set<string>()
        const handler = async (event: MonitorEvent) => {
            if (!event?.epicId || !event.notice || seen.has(event.notice)) return
            seen.add(event.notice)
            const monitor = await queryClient.fetchQuery({ queryKey: monitorKey(event.epicId), queryFn: () => readMonitor(event.epicId), staleTime: 0 }).catch(() => null)
            const notice = monitor?.notices.find(({ key }) => key === event.notice)
            if (!notice) return void seen.delete(event.notice)
            const show = notice.kind === "regression" || notice.kind === "failure" ? toast.error : toast.warning
            show(notice.title, { id: `prognostic-${notice.key}`, description: notice.message, action: { label: "Ver", onClick: () => router.push(noticePath(event.epicId, notice)) } })
        }
        channel.bind(PROGNOSTIC_MONITOR_EVENT, handler)
        return () => {
            channel.unbind(PROGNOSTIC_MONITOR_EVENT, handler)
            releaseChannel(name)
        }
    }, [queryClient, router])
}
