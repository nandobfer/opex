"use client"

import { useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { apiErrorMessage } from "@/lib/api"
import { disablePushDevice, enablePushDevice, readPushDevice, testPushDevice } from "../client"

const DEVICE_KEY = ["push-device"] as const

const messageOf = (error: unknown, fallback: string) => apiErrorMessage(error, error instanceof Error && !("isAxiosError" in error) && error.name === "Error" ? error.message : fallback)

/** Notificações neste dispositivo: estado lido do navegador, ligar/desligar e enviar o teste. */
export function usePushDevice() {
    const client = useQueryClient()
    const device = useQuery({ queryKey: DEVICE_KEY, queryFn: readPushDevice, retry: false, networkMode: "always" })

    // A permissão muda fora do app (configurações do navegador): relê ao voltar para a tela.
    useEffect(() => {
        const refresh = () => {
            if (document.visibilityState === "visible") void client.invalidateQueries({ queryKey: DEVICE_KEY })
        }
        document.addEventListener("visibilitychange", refresh)
        return () => document.removeEventListener("visibilitychange", refresh)
    }, [client])

    const toggle = useMutation({
        mutationFn: (enabled: boolean) => (enabled ? enablePushDevice() : disablePushDevice()),
        onSuccess: (state, enabled) => {
            client.setQueryData(DEVICE_KEY, state)
            if (state === "active") toast.success("Notificações ativadas neste dispositivo.")
            else if (!enabled) toast.success("Notificações desativadas neste dispositivo.")
            else toast.error("O navegador não liberou as notificações.")
        },
        onError: (error, enabled) => {
            toast.error(messageOf(error, enabled ? "Não foi possível ativar as notificações neste dispositivo." : "Não foi possível desativar as notificações neste dispositivo."))
            void client.invalidateQueries({ queryKey: DEVICE_KEY })
        },
    })

    const test = useMutation({
        mutationFn: testPushDevice,
        onSuccess: () => toast.success("Notificação de teste enviada."),
        onError: (error) => {
            toast.error(messageOf(error, "Não foi possível enviar a notificação de teste."))
            void client.invalidateQueries({ queryKey: DEVICE_KEY })
        },
    })

    return { device, toggle, test }
}
