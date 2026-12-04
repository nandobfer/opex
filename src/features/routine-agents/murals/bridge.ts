import { routineAgentHref } from "../constants"
import { muralBridgeMessageSchema, type MuralBridgeMessage } from "./schemas"
import { muralTabValue } from "./tabs"

/**
 * Ponte entre o iframe do mural e a página (OPE-255, módulo PURO). A página só aceita mensagens do `contentWindow`
 * daquele iframe, com origin opaca (`"null"`) e o token do carregamento atual, validadas pelo Zod. Qualquer outra
 * coisa é descartada em silêncio.
 */

export interface BridgeEventLike {
    source: unknown
    origin: string
    data: unknown
}

export function parseBridgeMessage(event: BridgeEventLike, expected: { frameWindow: unknown; token: string | null }): MuralBridgeMessage | null {
    if (!expected.frameWindow || event.source !== expected.frameWindow || !expected.token) return null
    if (event.origin !== "null") return null
    const parsed = muralBridgeMessageSchema.safeParse(event.data)
    if (!parsed.success || parsed.data.token !== expected.token) return null
    return parsed.data
}

/** Mensagens da página para o iframe. */
export type MuralParentMessage =
    | { type: "data"; token: string; data: unknown; revision: number; source: "init" | "agent" | "owner" | "rollback" }
    | { type: "result"; token: string; requestId: string; result: { ok: true; revision: number } | { ok: false; error: string } }

/**
 * Regra #m_59851443: o erro do layout só é relatado com a tela atual sendo a página DESTE agente e a aba aberta sendo
 * a DESTE mural. Um mural que continua montado na troca de aba ou de rota (transição animada) não relata.
 */
export function shouldReportMuralError(input: { pathname: string | null; agentId: string; activeTab: string | null; muralId: string }): boolean {
    if (!input.pathname || input.pathname.replace(/\/+$/, "") !== routineAgentHref(input.agentId)) return false
    return input.activeTab === muralTabValue(input.muralId)
}

/** Link pedido pelo mural quando o próprio iframe não conseguiu abrir (só http/https). */
export const isOpenableUrl = (url: string) => /^https?:\/\//i.test(url)
