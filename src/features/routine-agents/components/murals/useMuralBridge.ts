"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { usePathname } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { apiErrorMessage } from "@/lib/api"
import { routineKeys } from "../../hooks/keys"
import { fetchMuralData, postMuralError, postMuralOps } from "../../hooks/useRoutineMurals"
import { buildMuralDocument } from "../../murals/document"
import { isOpenableUrl, parseBridgeMessage, parseBridgePayload, shouldReportMuralError, type MuralParentMessage } from "../../murals/bridge"
import { applyMuralPatch, type MuralJson, type MuralPatchOp } from "../../murals/patch"
import { MURAL_MAX_PENDING_UPDATES, MURAL_PENDING_UPDATES_ERROR } from "../../murals/limits"
import type { MuralBridgeMessage } from "../../murals/schemas"
import { readThemeVars, type MuralThemeVars } from "../../murals/theme-tokens"
import type { MuralDataDto, MuralDetailDto } from "../../murals/types"

/**
 * Ponte da página com o iframe de um mural (OPE-255). Monta o `srcdoc` (refeito só quando o layout ou o CSS mudam,
 * com um token novo por carregamento). O `ready` chega pela janela trazendo a ponta de uma `MessagePort` criada pelo
 * próprio documento do mural; dados e respostas vão SÓ por ela (fechada na troca de layout e na desmontagem): um
 * documento que tome o lugar do mural, antes ou depois do `ready`, não tem a outra ponta e não recebe nada.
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
    /** Token do documento que pediu: a resposta só vai a ele, se ainda for o atual. */
    token: string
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
    /** A conexão do carregamento atual: a porta recebida com o `ready` e o token daquele documento. */
    const conn = useRef<{ port: MessagePort; token: string } | null>(null)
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

    const closeConnection = useCallback(() => {
        conn.current?.port.close()
        conn.current = null
        lastSent.current = null
    }, [])

    // A conexão vale para um carregamento: na troca do documento (ou na desmontagem), a porta fecha.
    useEffect(() => {
        loads.current = 0
        return closeConnection
    }, [srcDoc, closeConnection])

    /** Envia pela conexão ATUAL. Com `forToken`, só se ela ainda for a do documento que fez o pedido. */
    const post = useCallback((message: Omit<MuralParentMessage, "token">, forToken?: string) => {
        const current = conn.current
        if (!current || (forToken !== undefined && current.token !== forToken)) return
        current.port.postMessage({ ...message, token: current.token } as MuralParentMessage)
    }, [])

    /**
     * Envia ao iframe atual a vista (confirmados + pendentes) com a revisão confirmada, se ela mudou desde o último
     * envio a ESTA conexão. Independe de qual carregamento iniciou a gravação: um layout trocado no meio de uma
     * gravação recebe o estado confirmado quando ela termina.
     */
    const syncView = useCallback(
        (source: Source, force = false) => {
            if (!conn.current || !confirmed.current) return
            const view = muralView(confirmed.current, queue.current)
            const json = JSON.stringify(view.data) ?? "null"
            if (!force && lastSent.current && lastSent.current.revision === view.revision && lastSent.current.json === json) return
            lastSent.current = { revision: view.revision, json }
            post({ type: "data", data: view.data, revision: view.revision, source } as Omit<MuralParentMessage, "token">)
        },
        [post],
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

    /**
     * Grava a fila na ordem, uma de cada vez (respostas nunca chegam fora de ordem). A fila e o estado confirmado não
     * dependem da conexão: a resposta vai só ao documento que pediu (se ainda for o atual) e a vista confirmada vai ao
     * documento atual, qualquer que seja.
     */
    const drain = useCallback(async () => {
        if (draining.current) return
        draining.current = true
        try {
            while (queue.current.length) {
                const write = queue.current[0]!
                const reply = (result: Reply) => post({ type: "result", requestId: write.requestId, result } as Omit<MuralParentMessage, "token">, write.token)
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
    }, [agentId, confirm, muralId, post, syncView])

    const enqueue = useCallback(
        (requestId: string, ops: MuralPatchOp[]) => {
            const requester = conn.current?.token
            if (!requester) return
            const reply = (result: Reply) => post({ type: "result", requestId, result } as Omit<MuralParentMessage, "token">, requester)
            if (!confirmed.current) return reply({ ok: false, error: "Os dados do mural ainda não carregaram." })
            // Teto da fila (o SDK já limita; aqui vale para qualquer documento): a conferência e a vista otimista
            // reaplicam os pendentes, então uma rajada sem teto travaria a aba.
            if (queue.current.length >= MURAL_MAX_PENDING_UPDATES) return reply({ ok: false, error: MURAL_PENDING_UPDATES_ERROR })
            try {
                // Confere contra a vista atual (com o orçamento de tamanho) antes de entrar na fila.
                applyMuralPatch(muralView(confirmed.current, queue.current).data as MuralJson, ops)
            } catch (error) {
                return reply({ ok: false, error: error instanceof Error ? error.message : String(error) })
            }
            queue.current.push({ requestId, ops, token: requester })
            setQueued(queue.current.length)
            syncView("owner")
            void drain()
        },
        [drain, post, syncView],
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
        (raw: unknown, connToken: string) => {
            // Só a conexão atual fala: uma porta antiga que ainda entregue mensagens é ignorada.
            if (conn.current?.token !== connToken) return
            const inbound = parseBridgePayload(raw, connToken)
            if (!inbound) return
            if ("invalidUpdate" in inbound) {
                post({ type: "result", requestId: inbound.invalidUpdate.requestId, result: { ok: false, error: inbound.invalidUpdate.error } } as Omit<MuralParentMessage, "token">, connToken)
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
        [enqueue, post, reportError],
    )
    const handlePortRef = useRef(handlePortMessage)
    useEffect(() => {
        handlePortRef.current = handlePortMessage
    }, [handlePortMessage])

    // Só o `ready` vem pela janela, com a ponta da porta que o próprio documento do mural criou: a página responde
    // apenas por ela (nunca pela janela), então um documento que tenha tomado o lugar do mural não recebe nada.
    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const frameWindow = iframeRef.current?.contentWindow ?? null
            const message = parseBridgeMessage(event, { frameWindow, token })
            const port = event.ports?.[0]
            if (!message || message.type !== "ready" || !token || !port || conn.current) return
            conn.current = { port, token }
            lastSent.current = null
            port.onmessage = (portEvent) => handlePortRef.current(portEvent.data, token)
            confirmed.current ??= queryClient.getQueryData<MuralDataDto>(dataKey) ?? null
            setReadyToken(token)
            syncView("init", true)
        }
        window.addEventListener("message", onMessage)
        return () => window.removeEventListener("message", onMessage)
    }, [dataKey, queryClient, syncView, token])

    // O documento é `srcdoc`: um segundo `load` sem troca do documento é o mural saindo da própria página. A porta
    // daquele carregamento é fechada e o documento é refeito com token novo.
    const onLoad = useCallback(() => {
        loads.current += 1
        if (loads.current > 1) {
            closeConnection()
            setReloads((count) => count + 1)
        }
    }, [closeConnection])

    return { iframeRef, srcDoc, ready, contentHeight, layoutError: layoutError && layoutError.token === token ? layoutError.message : null, onLoad }
}
