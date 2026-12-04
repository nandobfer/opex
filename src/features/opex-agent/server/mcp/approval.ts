import { AsyncLocalStorage } from "node:async_hooks"
import { createHash } from "node:crypto"
import { MCP_APPROVAL_MAX_ROUNDS, MCP_APPROVAL_MESSAGES, canonicalApprovalRequest, decideElicitation, parseApprovalRequest, type McpApprovalCallMode, type McpApprovalChallenge, type McpApprovalDto } from "../../mcp-approval"
import { OpexToolError } from "../tools/define"

/**
 * Handler de form elicitation das conexões MCP (OPE-259, SOMENTE servidor). O handler é registrado uma vez por
 * cliente, mas o turno pode fazer chamadas em paralelo: cada `tools/call` roda dentro de `withMcpApproval`, que guarda
 * no `AsyncLocalStorage` o modo da chamada (`auto`, `ask` ou `answer`) e o que aconteceu (para o log). Nada do
 * desafio, do `requestState` nem dos argumentos vai para o log.
 */

export interface McpApprovalCallState extends McpApprovalCallMode {
    mcp: string
    rounds: number
    /** O que o Opex respondeu (enum) ou `asked` / `unsupported`; só a decisão vai para o log. */
    outcome: string | null
}

/** Desafio que virou card: a chamada NÃO foi executada pelo servidor. */
export class McpApprovalRequiredError extends Error {
    constructor(readonly challenge: McpApprovalChallenge) {
        super("Aprovação do usuário necessária")
        this.name = "McpApprovalRequiredError"
    }
}

/**
 * Saída da ferramenta de MCP quando o desafio vira card: o turno (chat) grava a pendente e a execução do rotineiro vai
 * para Aguardando confirmação, ambos com o card pronto.
 */
export class McpApprovalPendingError extends Error {
    constructor(readonly approval: McpApprovalDto) {
        super("Aprovação do usuário necessária")
        this.name = "McpApprovalPendingError"
    }
}

const storage = new AsyncLocalStorage<McpApprovalCallState>()

export function withMcpApproval<T>(state: McpApprovalCallState, fn: () => Promise<T>): Promise<T> {
    return storage.run(state, fn)
}

/** Erro do Opex dentro da cadeia de causas (a SDK embrulha o que o handler lança). */
export function approvalErrorIn(error: unknown): McpApprovalRequiredError | OpexToolError | null {
    for (let current: unknown = error, depth = 0; current && depth < 6; current = (current as { cause?: unknown }).cause, depth++) {
        if (current instanceof McpApprovalRequiredError || current instanceof OpexToolError) return current
    }
    return null
}

/** Hash do pedido integral (mensagem e formulário completos, chaves ordenadas). */
export function approvalFingerprint(params: unknown): string {
    return createHash("sha256").update(canonicalApprovalRequest(params)).digest("hex").slice(0, 32)
}

type ElicitAnswer = { action: "accept"; content: Record<string, string> } | { action: "decline" }

/** Responde a um pedido `elicitation/create` conforme o modo da chamada em curso. */
export async function elicitationHandler(request: { params?: unknown }): Promise<ElicitAnswer> {
    const state = storage.getStore()
    // Pedido fora de `tools/call` (fora do escopo): recusa.
    if (!state) return { action: "decline" }
    state.rounds++
    if (state.rounds > MCP_APPROVAL_MAX_ROUNDS) throw new OpexToolError(MCP_APPROVAL_MESSAGES.tooManyRounds(state.mcp))
    const parsed = parseApprovalRequest(request.params)
    // Impressão do pedido integral (antes do corte de exibição), que vincula a resposta do card a este pedido.
    const challenge = parsed ? { ...parsed, fingerprint: approvalFingerprint(request.params) } : null
    const decision = decideElicitation(challenge, state)
    switch (decision.type) {
        case "accept":
            state.outcome = decision.value
            return { action: "accept", content: { [challenge!.field]: decision.value } }
        case "ask":
            state.outcome = "asked"
            throw new McpApprovalRequiredError(challenge!)
        case "decline":
            state.outcome = "unsupported"
            return { action: "decline" }
        case "error":
            state.outcome = decision.reason
            throw new OpexToolError(decision.reason === "challenge_changed" ? MCP_APPROVAL_MESSAGES.challengeChanged(state.mcp) : MCP_APPROVAL_MESSAGES.optionUnavailable(state.mcp))
    }
}
