"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { usePathname } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { apiErrorMessage } from "@/lib/api"
import { routineKeys } from "../../hooks/keys"
import { fetchMuralData, postMuralError, postMuralOps } from "../../hooks/useRoutineMurals"
import { buildMuralDocument } from "../../murals/document"
import { isOpenableUrl, parseBridgeMessage, shouldReportMuralError, type MuralParentMessage } from "../../murals/bridge"
import { applyMuralPatch, jsonEqual, type MuralJson, type MuralPatchOp } from "../../murals/patch"
import { readThemeVars, type MuralThemeVars } from "../../murals/theme-tokens"
import type { MuralDataDto, MuralDetailDto } from "../../murals/types"

/**
 * Ponte da página com o iframe de um mural (OPE-255). Monta o `srcdoc` (refeito só quando o layout ou o CSS mudam,
 * com um token novo por carregamento), entrega os dados ao SDK (`init` no `ready` e, depois, cada revisão nova sem
 * recarregar), grava as interações do dono com resposta otimista (reverte com `rollback` + toast na falha) e relata os
 * erros do layout só com a tela e a aba deste mural abertas (`shouldReportMuralError`).
 */

const newToken = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

export interface MuralBridgeInput {
    agentId: string
    detail: MuralDetailDto
    data: MuralDataDto | undefined
    /** Contêiner do iframe: de onde os tokens do tema são lidos. */
    containerRef: RefObject<HTMLElement | null>
}

export function useMuralBridge({ agentId, detail, data, containerRef }: MuralBridgeInput) {
    const queryClient = useQueryClient()
    const pathname = usePathname()
    const muralId = detail.id
    const dataKey = useMemo(() => routineKeys.muralData(agentId, muralId), [agentId, muralId])
    const iframeRef = useRef<HTMLIFrameElement>(null)
    const [themeVars, setThemeVars] = useState<MuralThemeVars | null>(null)
    const [reloads, setReloads] = useState(0)
    // Pronto e erro valem para o carregamento (token) em que aconteceram: um documento novo começa limpo.
    const [readyToken, setReadyToken] = useState<string | null>(null)
    const [contentHeight, setContentHeight] = useState<number | null>(null)
    const [layoutError, setLayoutError] = useState<{ token: string; message: string } | null>(null)
    const [pending, setPending] = useState(0)
    const sentRevision = useRef(-1)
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

    useEffect(() => {
        sentRevision.current = -1
        loads.current = 0
    }, [srcDoc])

    const post = useCallback((message: MuralParentMessage) => iframeRef.current?.contentWindow?.postMessage(message, "*"), [])

    const sendData = useCallback(
        (value: MuralDataDto, source: "init" | "agent" | "owner" | "rollback") => {
            if (!token) return
            sentRevision.current = Math.max(sentRevision.current, value.revision)
            post({ type: "data", token, data: value.data, revision: value.revision, source })
        },
        [post, token],
    )

    // Revisão nova vinda do servidor (agente ou outra aba): entregue sem recarregar, depois das gravações pendentes.
    useEffect(() => {
        if (!ready || !data || pending > 0 || data.revision <= sentRevision.current) return
        sendData(data, "agent")
    }, [data, pending, ready, sendData])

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

    const handleUpdate = useCallback(
        async (requestId: string, ops: MuralPatchOp[]) => {
            if (!token) return
            const reply = (result: { ok: true; revision: number } | { ok: false; error: string }) => post({ type: "result", token, requestId, result })
            const current = queryClient.getQueryData<MuralDataDto>(dataKey)
            if (!current) return reply({ ok: false, error: "Os dados do mural ainda não carregaram." })
            let optimistic: MuralJson
            try {
                optimistic = applyMuralPatch(current.data as MuralJson, ops)
            } catch (error) {
                return reply({ ok: false, error: error instanceof Error ? error.message : String(error) })
            }
            setPending((count) => count + 1)
            queryClient.setQueryData<MuralDataDto>(dataKey, { data: optimistic, revision: current.revision })
            post({ type: "data", token, data: optimistic, revision: current.revision, source: "owner" })
            try {
                const saved = await postMuralOps(agentId, muralId, ops)
                queryClient.setQueryData<MuralDataDto>(dataKey, (previous) => (previous && previous.revision > saved.revision ? previous : saved))
                if (!jsonEqual(saved.data, optimistic)) sendData(saved, "agent")
                else sentRevision.current = Math.max(sentRevision.current, saved.revision)
                reply({ ok: true, revision: saved.revision })
            } catch (error) {
                const message = apiErrorMessage(error, "Não foi possível salvar a alteração no mural.")
                toast.error(`Não foi possível salvar a alteração no mural: ${message}`)
                reply({ ok: false, error: message })
                try {
                    const fresh = await fetchMuralData(agentId, muralId)
                    queryClient.setQueryData<MuralDataDto>(dataKey, fresh)
                    post({ type: "data", token, data: fresh.data, revision: fresh.revision, source: "rollback" })
                    sentRevision.current = Math.max(sentRevision.current, fresh.revision)
                } catch {
                    post({ type: "data", token, data: current.data, revision: current.revision, source: "rollback" })
                }
            } finally {
                setPending((count) => Math.max(0, count - 1))
            }
        },
        [agentId, dataKey, muralId, post, queryClient, sendData, token],
    )

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const message = parseBridgeMessage(event, { frameWindow: iframeRef.current?.contentWindow ?? null, token })
            if (!message) return
            switch (message.type) {
                case "ready": {
                    setReadyToken(token)
                    const value = queryClient.getQueryData<MuralDataDto>(dataKey)
                    if (value) sendData(value, "init")
                    break
                }
                case "resize":
                    setContentHeight(Math.ceil(message.height))
                    break
                case "update":
                    void handleUpdate(message.requestId, message.ops as MuralPatchOp[])
                    break
                case "error":
                    reportError(message)
                    break
                case "open":
                    if (isOpenableUrl(message.url)) window.open(message.url, "_blank", "noopener,noreferrer")
                    break
            }
        }
        window.addEventListener("message", onMessage)
        return () => window.removeEventListener("message", onMessage)
    }, [dataKey, handleUpdate, queryClient, reportError, sendData, token])

    // O documento é `srcdoc`: um segundo `load` sem troca do documento é o mural saindo da própria página. A ponte
    // daquele carregamento é cortada (token novo) e o documento é refeito.
    const onLoad = useCallback(() => {
        loads.current += 1
        if (loads.current > 1) setReloads((count) => count + 1)
    }, [])

    return { iframeRef, srcDoc, ready, contentHeight, layoutError: layoutError && layoutError.token === token ? layoutError.message : null, onLoad }
}
