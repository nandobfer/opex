"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import { normalizePath } from "@/features/auth/paths"
import { TELEMETRY_CATALOG, telemetryPageScope } from "@/features/telemetry/catalog"
import { api } from "@/lib/api"
import { isMutationName, mutationName } from "@/lib/telemetry/operations"

const hostname = "opex.nandoburgos.dev"
const origin = `https://${hostname}`
const website = "010e7d53-b0ec-4af7-b3f9-ade19b997385"
const pages = ["/dashboard", "/tarefas", "/tarefas/nova", "/tarefas/horas", "/tarefas/previa", "/desenvolvimento"]
const sections = ["/ambientes", "/configuracoes", "/engramind", "/financeiro", "/integracoes", "/plugins", "/agentes-rotineiros"]

/** Só devolve constantes. Nenhum segmento dinâmico, parâmetro ou fragmento é reaproveitado. */
function pageName(path: string) {
    if (/^\/tarefas\/previa\/[^/]+$/.test(path)) return "/tarefas/previa"
    if (/^\/desenvolvimento\/[^/]+$/.test(path)) return "/desenvolvimento/mesa"
    if (/^\/agente-[a-z-]+(?:\/|$)/.test(path)) return "/agentes"
    const page = pages.find((value) => value === path)
    if (page) return page
    if (/^\/tarefas\/[^/]+$/.test(path)) return "/tarefas/detalhe"
    return sections.find((section) => path === section || path.startsWith(`${section}/`))
}

interface EventPayload {
    website: string
    hostname: string
    url: string
    name?: string
}

declare global {
    interface Window {
        umami?: { track: (event: EventPayload) => Promise<void> }
        opexBeforeSend?: (type: string, payload: { name?: unknown }) => EventPayload | null
    }
}

const catalogEvents = new Set(TELEMETRY_CATALOG.operations.flatMap(({ event }) => event ?? []))
const isKnownEvent = (name: unknown): name is string => isMutationName(name) || catalogEvents.has(name as string)

function safeEvent(expiresAt: number, name?: unknown): EventPayload | null {
    if (window.location.origin !== origin || Date.now() >= expiresAt) return null
    if (name !== undefined && !isKnownEvent(name)) return null
    const page = pageName(normalizePath(window.location.pathname))
    return page ? { website, hostname, url: `${origin}${page}`, ...(name && { name }) } : null
}

async function track(expiresAt: number, name?: string) {
    const event = safeEvent(expiresAt, name)
    try {
        if (event) await window.umami?.track(event)
    } catch {
        // Bloqueio ou falha do coletor não altera o resultado da operação do dono.
    }
}

/**
 * Montado apenas com sessão do dono e a coleta ligada; segue a amostragem do SDK. O rastreamento automático incluiria
 * título e origem da visita.
 */
export function AdminAnalytics({ expiresAt }: { expiresAt: number }) {
    const pathname = usePathname()
    const telemetry = useTelemetry()
    const knownPage = Boolean(pageName(pathname))
    useEffect(() => {
        if (!knownPage || !safeEvent(expiresAt)) return
        window.opexBeforeSend = (type, payload) => type === "event" ? safeEvent(expiresAt, payload.name) : null
        const script = document.createElement("script")
        if (!window.umami) {
            script.src = "https://analytics.nandoburgos.dev/script.js"
            script.referrerPolicy = "no-referrer"
            script.dataset.websiteId = website
            script.dataset.domains = hostname
            script.dataset.autoTrack = "false"
            script.dataset.excludeSearch = "true"
            script.dataset.excludeHash = "true"
            script.dataset.beforeSend = "opexBeforeSend"
            script.onload = () => {
                if (telemetry.sampled(telemetryPageScope(window.location.pathname))) void track(expiresAt)
            }
            document.head.appendChild(script)
        }

        let active = true
        const interceptor = api.interceptors.response.use((response) => {
            if (active && response.data?.success === true) {
                const name = mutationName(response.config.method ?? "", response.config.url ?? "")
                if (name && telemetry.sampled()) void track(expiresAt, name)
            }
            return response
        })
        const stopEvents = telemetry.onEvent((name) => void track(expiresAt, name))
        return () => {
            active = false
            stopEvents()
            api.interceptors.response.eject(interceptor)
            script.onload = null
            script.remove()
            // O script pode continuar em memória depois de navegar para o portal ou sair.
            window.opexBeforeSend = () => null
        }
    }, [expiresAt, knownPage, telemetry])

    useEffect(() => {
        if (telemetry.sampled(telemetryPageScope(pathname))) void track(expiresAt)
    }, [pathname, expiresAt, telemetry])
    return null
}
