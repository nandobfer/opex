import type { PrognosticResources } from "@/lib/db/models/Prognostic"
import type { Spent } from "../../logic/budget"
import type { FrozenConfigDto, UsageDto } from "../../types"
import type { ToolContext } from "../tools"

/** Encerramento pedido pelo Opex: a mensagem vai para a tela. */
export class StopError extends Error {
    constructor(
        readonly kind: "limit" | "engine" | "isolation" | "cancelled" | "lost",
        message: string,
    ) {
        super(message)
        this.name = "StopError"
    }
}

export interface UsageDelta extends Omit<UsageDto, "steps"> {
    /** Custo informado pelo OpenCode no host. */
    reportedUsd: number
}

export interface EngineInput {
    runId: string
    code: string
    config: FrozenConfigDto
    /** O nome das ferramentas muda conforme o motor. */
    instructions: (toolName: (tool: string) => string) => string
    context: ToolContext
    /** Consumo acumulado da análise, atualizado por `onUsage`. */
    spent: Readonly<Spent>
    onUsage: (delta: UsageDelta) => Promise<void>
    /** Registra a chamada ao modelo antes de enviá-la. Sem `endCall`, o custo da análise fica desconhecido. */
    beginCall: () => Promise<void>
    /** O consumo da chamada chegou inteiro. */
    endCall: () => Promise<void>
    saveResources: (patch: Partial<PrognosticResources>) => Promise<void>
    signal: AbortSignal
    /** Encerra a análise inteira com o motivo. */
    stop: (reason: StopError) => void
}

export interface EngineSession {
    /** Envia uma mensagem e devolve o texto final do agente. A conversa continua na chamada seguinte. */
    ask: (text: string) => Promise<string>
    close: () => Promise<void>
}
