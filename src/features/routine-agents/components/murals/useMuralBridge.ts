"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { usePathname } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { apiErrorMessage } from "@/lib/api"
import { routineKeys } from "../../hooks/keys"
import { fetchMuralData, postMuralError, postMuralOps } from "../../hooks/useRoutineMurals"
import { buildMuralDocument } from "../../murals/document"
import { isOpenableUrl, parseBridgeMessage, parseBridgePayload, shouldReportMuralError, type MuralConnectMessage, type MuralParentMessage } from "../../murals/bridge"
import { applyMuralPatch, type MuralJson, type MuralPatchOp } from "../../murals/patch"
import type { MuralBridgeMessage } from "../../murals/schemas"
import { readThemeVars, type MuralThemeVars } from "../../murals/theme-tokens"
import type { MuralDataDto, MuralDetailDto } from "../../murals/types"

/**
 * Ponte da página com o iframe de um mural (OPE-255). Monta o `srcdoc` (refeito só quando o layout ou o CSS mudam,
 * com um token novo por carregamento). O `ready` chega pela janela; a resposta é uma `MessagePort` (`connect`) e, dali
 * em diante, dados e respostas vão SÓ pela porta, que pertence ao documento original e é fechada na troca de layout e
 * na desmontagem: um documento que tome o lugar do mural não recebe nada.
 *
 * Estado: o cache guarda só os dados CONFIRMADOS pelo servidor; as interações do dono ficam numa fila e são gravadas
 * uma de cada vez, na ordem. O iframe vê `confirmados + pendentes` (resposta otimista) com a revisão confirmada; cada
 * resposta (sucesso, falha com releitura ou falha da releitura) reconcilia o iframe com esse estado. Erros do layout
 * são relatados só com a tela e a aba deste mural abertas (`shouldReportMuralError`).
 */

const newToken = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

type Source = "init" | "agent" | "owner" | "rollback"
type Reply = { ok: true; revision: number } | { ok: false; error: string }
interface PendingWrite {
    requestId: string
    ops: MuralPatchOp[]
}

export interface MuralBridgeInput {
    agentId: string
    detail: MuralDetailDto
    data: MuralDataDto | undefined
    /** Contêiner do iframe: de onde os tokens do tema são lidos. */
    containerRef: RefObject<HTMLElement | null>
}

/** Os dados que o iframe deve mostrar: os confirmados com as gravações pendentes por cima (as que não aplicam ficam de fora). */
export function muralView(confirmed: MuralDataDto, pending: readonly { ops: MuralPatchOp[] }[]): MuralDataDto {
    let data = confirmed.data as MuralJson
    for (const write of pending) {
        try {
            data = applyMuralPatch(data, write.ops)
        } catch {
            // O servidor recusará esta gravação; a vista segue sem ela.
        }
    }
    return { data, revision: confirmed.revision }
}

export function useMuralBridge({ agentId, detail, data, containerRef }: MuralBridgeInput) {
    const queryClient = useQueryClient()
    const pathname = usePathname()
    const muralId = detail.id
    const dataKey = useMemo(() => routineKeys.muralData(agentId, muralId), [agentId, muralId])
    const iframeRef = useRef<HTMLIFrameElement>(null)
    const portRef = useRef<MessagePort | null>(null)
    const [themeVars, setThemeVars] = useState<MuralThemeVars | null>(null)
    const [reloads, setReloads] = useState(0)
    // Pronto e erro valem para o carregamento (token) em que aconteceram: um documento novo começa limpo.
    const [readyToken, setReadyToken] = useState<string | null>(null)
    const [contentHeight, setContentHeight] = useState<number | null>(null)
    const [layoutError, setLayoutError] = useState<{ token: string; message: string } | null>(null)
    const [queued, setQueued] = useState(0)
    const confirmed = useRef<MuralDataDto | null>(null)
    const queue = useRef<PendingWrite[]>([])
    const draining = useRef(false)
    const lastSent = useRef<{ revision: number; json: string } | null>(null)
    const loads = useRef(0)

    useLayoutEffect(() => {
        // Leitura do DOM (tokens calculados no contêiner) antes do primeiro documento.
        if (containerRef.current) setThemeVars(readThemeVars(containerRef.current))
    }, [containerRef])

    // Documento e token: novos só quando o layout (revisão), o CSS ou uma recarga forçada mudam.
    const layoutKey = `${detail.layoutRevision}:${detail.css?.length ?? 0}:${reloads}`
    const { srcDoc, token } = useMemo(() => {
        if (!themeVars) return { srcDoc: null, token: null }
        const token = newToken()
        const parentOrigin = typeof window === "undefined" ? "*" : window.location.origin
        return { srcDoc: buildMuralDocument({ layout: detail.layout, css: detail.css, themeVars, token, parentOrigin }), token }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- o documento muda só pela chave do layout
    }, [layoutKey, themeVars])

    const ready = token !== null && readyToken === token

    // A porta e o que foi enviado valem para um carregamento: na troca do documento (ou na desmontagem), a porta fecha.
    useEffect(() => {
        loads.current = 0
        lastSent.current = null
        return () => {
            portRef.current?.close()
            portRef.current = null
        }
    }, [srcDoc])

    const post = useCallback((message: MuralParentMessage) => portRef.current?.postMessage(message), [])

    /** Envia ao iframe a vista atual (confirmados + pendentes) se ela mudou (dados ou revisão) desde o último envio. */
    const syncView = useCallback(
        (source: Source, force = false) => {
            if (!token || !portRef.current || !confirmed.current) return
            const view = muralView(confirmed.current, queue.current)
            const json = JSON.stringify(view.data) ?? "null"
            if (!force && lastSent.current && lastSent.current.revision === view.revision && lastSent.current.json === json) return
            lastSent.current = { revision: view.revision, json }
            post({ type: "data", token, data: view.data, revision: view.revision, source })
        },
        [post, token],
    )

    const confirm = useCallback(
        (value: MuralDataDto) => {
            if (!confirmed.current || value.revision >= confirmed.current.revision) confirmed.current = value
            queryClient.setQueryData<MuralDataDto>(dataKey, confirmed.current)
        },
        [dataKey, queryClient],
    )

    // Revisão nova do servidor (agente, outra aba): adotada sem recarregar, quando não há gravação do dono na fila.
    useEffect(() => {
        if (!data || queued > 0) return
        if (!confirmed.current || data.revision > confirmed.current.revision) {
            confirmed.current = data
            syncView("agent")
        }
    }, [data, queued, syncView])

    /** Grava a fila na ordem, uma de cada vez (respostas nunca chegam fora de ordem). */
    const drain = useCallback(async () => {
        if (draining.current || !token) return
        draining.current = true
        try {
            while (queue.current.length) {
                const write = queue.current[0]!
                const reply = (result: Reply) => post({ type: "result", token, requestId: write.requestId, result })
                try {
                    const saved = await postMuralOps(agentId, muralId, write.ops)
                    queue.current.shift()
                    confirm(saved)
                    reply({ ok: true, revision: saved.revision })
                    syncView("agent")
                } catch (error) {
                    queue.current.shift()
                    const message = apiErrorMessage(error, "Não foi possível salvar a alteração no mural.")
                    toast.error(`Não foi possível salvar a alteração no mural: ${message}`)
                    reply({ ok: false, error: message })
                    try {
                        confirm(await fetchMuralData(agentId, muralId))
                    } catch {
                        // Sem releitura: volta ao último estado confirmado.
                    }
                    syncView("rollback", true)
                }
            }
        } finally {
            draining.current = false
            setQueued(queue.current.length)
        }
    }, [agentId, confirm, muralId, post, syncView, token])

    const enqueue = useCallback(
        (requestId: string, ops: MuralPatchOp[]) => {
            if (!token) return
            const reply = (result: Reply) => post({ type: "result", token, requestId, result })
            if (!confirmed.current) return reply({ ok: false, error: "Os dados do mural ainda não carregaram." })
            try {
                // Confere contra a vista atual (com o orçamento de tamanho) antes de entrar na fila.
                applyMuralPatch(muralView(confirmed.current, queue.current).data as MuralJson, ops)
            } catch (error) {
                return reply({ ok: false, error: error instanceof Error ? error.message : String(error) })
            }
            queue.current.push({ requestId, ops })
            setQueued(queue.current.length)
            syncView("owner")
            void drain()
        },
        [drain, post, syncView, token],
    )

    const reportError = useCallback(
        (report: { kind: "error" | "unhandledrejection"; message: string; source?: string | null; line?: number | null; column?: number | null; stack?: string | null }) => {
            if (token) setLayoutError({ token, message: report.message })
            // Rota e aba lidas na hora do relato (não das props): um mural que ainda está montado na saída animada da
            // aba, ou depois de trocar de rota, não relata.
            const location = typeof window === "undefined" ? null : window.location
            const activeTab = location ? new URLSearchParams(location.search).get("aba") : null
            if (!shouldReportMuralError({ pathname: location?.pathname ?? pathname, agentId, activeTab, muralId })) return
            void postMuralError(agentId, muralId, {
                kind: report.kind,
                message: report.message.slice(0, 1_000),
                source: report.source?.slice(0, 300) ?? null,
                line: report.line != null && report.line >= 0 ? Math.floor(report.line) : null,
                column: report.column != null && report.column >= 0 ? Math.floor(report.column) : null,
                stack: report.stack?.slice(0, 2_000) ?? null,
                layoutRevision: detail.layoutRevision,
            }).catch(() => undefined)
        },
        [agentId, detail.layoutRevision, muralId, pathname, token],
    )

    const handlePortMessage = useCallback(
        (raw: unknown) => {
            const inbound = parseBridgePayload(raw, token)
            if (!inbound) return
            if ("invalidUpdate" in inbound) {
                if (token) post({ type: "result", token, requestId: inbound.invalidUpdate.requestId, result: { ok: false, error: inbound.invalidUpdate.error } })
                return
            }
            const message: MuralBridgeMessage = inbound.message
            switch (message.type) {
                case "resize":
                    setContentHeight(Math.ceil(message.height))
                    break
                case "update":
                    enqueue(message.requestId, message.ops as MuralPatchOp[])
                    break
                case "error":
                    reportError(message)
                    break
                case "open":
                    if (isOpenableUrl(message.url)) window.open(message.url, "_blank", "noopener,noreferrer")
                    break
            }
        },
        [enqueue, post, reportError, token],
    )
    const handlePortRef = useRef(handlePortMessage)
    useEffect(() => {
        handlePortRef.current = handlePortMessage
    }, [handlePortMessage])

    // Só o `ready` vem pela janela: a resposta é a porta (transferida ao documento que avisou) e os dados iniciais.
    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const frameWindow = iframeRef.current?.contentWindow ?? null
            const message = parseBridgeMessage(event, { frameWindow, token })
            if (!message || message.type !== "ready" || !token || !frameWindow || portRef.current) return
            const channel = new MessageChannel()
            portRef.current = channel.port1
            channel.port1.onmessage = (portEvent) => handlePortRef.current(portEvent.data)
            const connect: MuralConnectMessage = { type: "connect", token }
            frameWindow.postMessage(connect, "*", [channel.port2])
            confirmed.current ??= queryClient.getQueryData<MuralDataDto>(dataKey) ?? null
            setReadyToken(token)
            syncView("init", true)
        }
        window.addEventListener("message", onMessage)
        return () => window.removeEventListener("message", onMessage)
    }, [dataKey, queryClient, syncView, token])

    // O documento é `srcdoc`: um segundo `load` sem troca do documento é o mural saindo da própria página. A porta
    // daquele carregamento é fechada (o novo documento não recebe nada) e o documento é refeito com token novo.
    const onLoad = useCallback(() => {
        loads.current += 1
        if (loads.current > 1) {
            portRef.current?.close()
            portRef.current = null
            setReloads((count) => count + 1)
        }
    }, [])

    return { iframeRef, srcDoc, ready, contentHeight, layoutError: layoutError && layoutError.token === token ? layoutError.message : null, onLoad }
}
