import { z } from "zod"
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

/** Mensagem válida, ou um `update` autenticado com operações fora do contrato (respondido com erro pelo `requestId`). */
export type BridgeInbound = { message: MuralBridgeMessage } | { invalidUpdate: { requestId: string; error: string } }

const updateEnvelopeSchema = z.object({ type: z.literal("update"), token: z.string(), requestId: z.string().max(60) })

/** Valida o conteúdo de uma mensagem (janela ou porta) contra o token do carregamento. */
export function parseBridgePayload(data: unknown, token: string | null): BridgeInbound | null {
    if (!token) return null
    const parsed = muralBridgeMessageSchema.safeParse(data)
    if (parsed.success) return parsed.data.token === token ? { message: parsed.data } : null
    const envelope = updateEnvelopeSchema.safeParse(data)
    if (!envelope.success || envelope.data.token !== token) return null
    const issue = parsed.error.issues[0]
    return { invalidUpdate: { requestId: envelope.data.requestId, error: `Operações inválidas${issue ? ` (${issue.path.join(".") || "ops"}: ${issue.message})` : ""}.` } }
}

/** Mensagem vinda pela janela (só o `ready` usa esse caminho): exige o `contentWindow` do iframe, origin opaca e o token. */
export function parseBridgeMessage(event: BridgeEventLike, expected: { frameWindow: unknown; token: string | null }): MuralBridgeMessage | null {
    if (!expected.frameWindow || event.source !== expected.frameWindow || !expected.token) return null
    if (event.origin !== "null") return null
    const inbound = parseBridgePayload(event.data, expected.token)
    return inbound && "message" in inbound ? inbound.message : null
}

/**
 * Mensagens da página para o iframe. Depois do `ready`, a página entrega uma `MessagePort` (`connect`, pela janela) e
 * TUDO o mais (dados e respostas) vai só pela porta: ela pertence ao documento original, então um documento que tome o
 * lugar do mural (navegação do iframe) não recebe nada.
 */
export type MuralConnectMessage = { type: "connect"; token: string }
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
