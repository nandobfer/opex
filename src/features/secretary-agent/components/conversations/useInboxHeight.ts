"use client"

import type { CSSProperties } from "react"
import { FILL_SETTLE_MS, useFillViewportHeight } from "@/hooks/useFillViewportHeight"
import { INBOX_HEIGHT, INBOX_MEASURED_HEIGHT, INBOX_MIN_HEIGHT_PX } from "./chat-layout"

/** Tempo para a entrada animada da aba terminar antes da medida final (o do hook compartilhado). */
export const INBOX_SETTLE_MS = FILL_SETTLE_MS

/**
 * Altura do card da aba Conversas (OPE-207): o restante da área visível do `<main>` rolável a partir do topo do card
 * (`useFillViewportHeight`, compartilhado com os murais desde a OPE-255), mínimo de 480 px. Usada pelo inbox, pelo
 * skeleton e pelo erro: os três com a mesma altura.
 */
export function useInboxHeight<T extends HTMLElement = HTMLDivElement>() {
    const { ref, height } = useFillViewportHeight<T>(INBOX_MIN_HEIGHT_PX)
    const style: CSSProperties | undefined = height === undefined ? undefined : { height }
    return { ref, style, className: height === undefined ? INBOX_HEIGHT : INBOX_MEASURED_HEIGHT }
}
