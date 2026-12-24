import type { OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { DEFAULT_PROVIDER_LIMIT_POLICY, type OpencodeFormDto, type OpencodePermissionDto, type OpencodeTokenUsage } from "@/lib/ai/opencode-events"
import { runAgentTurn as runTurn, type TurnResult } from "@/lib/ai/opencode-run"
import { AGENTIC_CONSUMPTION_ORIGIN, type WorkbenchStage } from "../constants"
import type { AgentConfig } from "../schemas"
import type { WorkbenchEventPayload } from "../types"
import { publishWorkbenchEvent } from "./hub"

/**
 * Turno do agente na mesa de trabalho: adapta o runner genérico (`lib/ai/opencode-run.ts`) ao
 * barramento da mesa (`publishWorkbenchEvent`). A lógica do turno (SSE, heartbeat, interrupt) mora
 * no runner genérico e é compartilhada com o refinamento de tarefas.
 */

export interface TurnRequest {
    workbenchId: string
    sessionId: string
    stage: WorkbenchStage
    title: string
    agent: AgentConfig
    text: string
    timeoutMs: number
    /** Abortado = interromper (botão Parar, exclusão da mesa, desligamento). */
    signal: AbortSignal
    /** Reconexão: acompanha a sessão sem enviar prompt nem trocar agente/modelo. */
    attach?: boolean
    /** Instante (epoch ms) do início do turno; delimita a execução acompanhada na reconexão. */
    startedAt?: number
    /** Anexos da mensagem do usuário (`data:` URI), enviados junto do texto. */
    files?: readonly { uri: string; name: string }[]
}

export interface TurnHooks {
    onPermission?: (permission: OpencodePermissionDto) => void | Promise<void>
    onPermissionClosed?: (id: string) => void | Promise<void>
    onForm?: (form: OpencodeFormDto) => void | Promise<void>
    onFormClosed?: (id: string) => void | Promise<void>
    onStep?: (usage: { costUsd: number; tokens: OpencodeTokenUsage }) => void | Promise<void>
    onMoved?: (directory: string) => void | Promise<void>
    heartbeat?: () => void | Promise<void>
    /** Reconexão: a sessão respondeu e o acompanhamento começou. */
    onAttached?: () => void
}

export type { TurnResult }

export function runAgentTurn(client: OpencodeClient, request: TurnRequest, hooks: TurnHooks = {}): Promise<TurnResult> {
    const publish = (event: WorkbenchEventPayload) => publishWorkbenchEvent(request.workbenchId, event)
    return runTurn(
        client,
        {
            id: request.workbenchId,
            sessionId: request.sessionId,
            stage: request.stage,
            title: request.title,
            agent: request.agent,
            text: request.text,
            timeoutMs: request.timeoutMs,
            signal: request.signal,
            attach: request.attach,
            startedAt: request.startedAt,
            ...(request.files?.length ? { files: request.files } : {}),
            consumption: { origin: AGENTIC_CONSUMPTION_ORIGIN, subject: request.workbenchId },
            // Cota/limite do provedor: desiste das novas tentativas para o turno seguir com o fallback do papel.
            providerLimit: DEFAULT_PROVIDER_LIMIT_POLICY,
        },
        { ...hooks, publish },
    )
}
