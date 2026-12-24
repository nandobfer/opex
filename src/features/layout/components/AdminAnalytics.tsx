"use client"

import { useCallback, useEffect, useRef } from "react"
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

/** Endereços que `pageName` devolve: só eles podem vir de um evento guardado. */
const pageUrls = new Set([...pages, ...sections, "/tarefas/detalhe", "/desenvolvimento/mesa", "/agentes"].map((page) => `${origin}${page}`))
/** Eventos guardados até o script carregar. Bloqueado, ele nunca carrega: o excedente é descartado. */
const MAX_WAITING = 50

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
    /** Build da aba: permite contar os eventos por versão. */
    tag?: string
}

declare global {
    interface Window {
        umami?: { track: (event: EventPayload) => Promise<void> }
        opexBeforeSend?: (type: string, payload: { name?: unknown; url?: unknown }) => EventPayload | null
    }
}

const catalogEvents = new Set(TELEMETRY_CATALOG.operations.flatMap(({ event }) => event ?? []))
const isKnownEvent = (name: unknown): name is string => isMutationName(name) || catalogEvents.has(name as string)

interface AdminAnalyticsProps {
    /** Fim da sessão do dono, em ms. */
    expiresAt: number
    /** Build que a aba carregou. */
    buildId: string | null
}

function safeEvent({ expiresAt, buildId }: AdminAnalyticsProps, name?: unknown): EventPayload | null {
    if (window.location.origin !== origin || Date.now() >= expiresAt) return null
    if (name !== undefined && !isKnownEvent(name)) return null
    const page = pageName(normalizePath(window.location.pathname))
    return page ? { website, hostname, url: `${origin}${page}`, ...(name && { name }), ...(buildId && { tag: buildId }) } : null
}

/** Refaz o payload no envio. O evento guardado mantém a página em que aconteceu, não a atual. */
function beforeSend(page: AdminAnalyticsProps, { name, url }: { name?: unknown; url?: unknown }): EventPayload | null {
    const event = safeEvent(page, name)
    return event && typeof url === "string" && pageUrls.has(url) ? { ...event, url } : event
}

async function send(event: EventPayload) {
    try {
        await window.umami?.track(event)
    } catch {
        // Bloqueio ou falha do coletor não altera o resultado da operação do dono.
    }
}

/**
 * Montado apenas com sessão do dono e a coleta ligada; segue a amostragem do SDK. O rastreamento automático incluiria
 * título e origem da visita.
 */
export function AdminAnalytics({ expiresAt, buildId }: AdminAnalyticsProps) {
    const pathname = usePathname()
    const telemetry = useTelemetry()
    const knownPage = Boolean(pageName(pathname))
    const waiting = useRef<EventPayload[]>([])
    const flush = useCallback(() => {
        if (!window.umami) return
        const events = waiting.current.splice(0)
        if (Date.now() < expiresAt) for (const event of events) void send(event)
    }, [expiresAt])
    const track = useCallback((name?: string) => {
        const event = safeEvent({ expiresAt, buildId }, name)
        if (event && waiting.current.length < MAX_WAITING) waiting.current.push(event)
        flush()
    }, [expiresAt, buildId, flush])
    useEffect(() => {
        if (!knownPage || !safeEvent({ expiresAt, buildId })) return
        window.opexBeforeSend = (type, payload) => type === "event" ? beforeSend({ expiresAt, buildId }, payload) : null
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
            script.onload = flush
            document.head.appendChild(script)
        }

        let active = true
        const interceptor = api.interceptors.response.use((response) => {
            if (active && response.data?.success === true) {
                const name = mutationName(response.config.method ?? "", response.config.url ?? "")
                if (name && telemetry.sampled()) track(name)
            }
            return response
        })
        const stopEvents = telemetry.onEvent((name) => track(name))
        return () => {
            active = false
            stopEvents()
            api.interceptors.response.eject(interceptor)
            script.onload = null
            script.remove()
            // O script pode continuar em memória depois de navegar para o portal ou sair.
            window.opexBeforeSend = () => null
        }
    }, [expiresAt, buildId, knownPage, telemetry, track, flush])

    useEffect(() => {
        if (telemetry.sampled(telemetryPageScope(pathname))) track()
    }, [pathname, telemetry, track])
    return null
}
