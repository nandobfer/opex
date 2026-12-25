import type { AiFeatureAvailability } from "@/features/ai/types"
import type { OpexAgentSettings, OpexFilesSettings } from "./schemas"
import type { OpexToolGroup } from "./constants"
import type { OpexClientToolGroup } from "./client-tools"
import type { OPEX_MCP_TOOL_GROUP } from "./mcp"
import type { McpApprovalDto } from "./mcp-approval"
import type { OPEX_SKILL_TOOL_GROUP } from "./skills"
import type { ChatFileDto, ChatFileReservationDto } from "@/lib/chat-files/kind"
import type { OpexToolMetaDto } from "./tool-tree"
import type { OpencodeFormDto } from "@/lib/ai/opencode-events"
import type { MADDOX_NATIVE_TOOL_GROUP } from "@/features/maddox-agent/constants"
import type { AgentFileCardRef } from "@/features/agent-documents/chat-files"

/** Grupo do card de uma ferramenta (do dono, do portal, de MCP do Opex ou nativa do OpenCode no Maddox). */
export type OpexToolPartGroup = OpexToolGroup | OpexClientToolGroup | typeof OPEX_MCP_TOOL_GROUP | typeof OPEX_SKILL_TOOL_GROUP | typeof MADDOX_NATIVE_TOOL_GROUP

/** Arquivo enviado no chat (o binário fica no Storage S3; `url` = rota do conteúdo, sem `basePath`). */
export type OpexFileDto = ChatFileDto

/** Reserva do envio direto ao Storage S3: o navegador faz o PUT e depois confirma. */
export type OpexFileReservationDto = ChatFileReservationDto

export interface OpexAgentSettingsDto {
    settings: OpexAgentSettings
    isDefault: boolean
    availability: AiFeatureAvailability
    updatedAt: string | null
    /** Ferramentas do dono (metadados para a árvore de seleção e confirmação). */
    tools: OpexToolMetaDto[]
}

/** Configuração do Agente Opex de um cliente do portal (tela do dono). */
export interface OpexClientAgentConfigDto {
    enabled: boolean
    /** Ferramentas ligadas (o contexto entra sempre). */
    enabledTools: string[]
    /** MCPs liberados para o cliente (ids). */
    enabledMcpServers: string[]
}

/** Situação do Agente Opex no portal do cliente. */
export interface OpexClientStatusDto {
    enabled: boolean
    available: boolean
    reason: string | null
    /** Provedor · modelo configurado pelo dono (sem segredos). */
    modelLabel: string | null
    files: OpexFilesSettings
}

export type OpexSessionStatus = "idle" | "running" | "awaiting_confirmation" | "error"

export interface OpexSessionDto {
    id: string
    title: string
    summary: string
    titleSource: "auto" | "manual"
    status: OpexSessionStatus
    lastError: string | null
    archived: boolean
    messageCount: number
    lastMessageAt: string
    createdAt: string
    /** Agente Maddox: modelo trocado só nesta sessão (`null` = padrão da configuração). */
    modelOverride?: { model: string; variant: string | null } | null
}

export type OpexConfirmationStatus = "pending" | "confirmed" | "cancelled" | "failed" | "expired"

export interface OpexConfirmationDto {
    actionId: string
    summary: string
    status: OpexConfirmationStatus
    /** Mensagem de erro quando a execução confirmada falhou. */
    error: string | null
    /**
     * Aprovação pedida pelo servidor MCP (form elicitation, OPE-259): o card mostra as opções do servidor no lugar de
     * Confirmar/Cancelar. Ausente nas confirmações do Opex.
     */
    approval?: McpApprovalDto | null
}

export type OpexToolState = "running" | "done" | "error"

export interface OpexToolPart {
    type: "tool"
    id: string
    name: string
    group: OpexToolPartGroup | null
    label: string
    state: OpexToolState
    /** Entrada e saída resumidas (JSON) para exibição. */
    input: string | null
    output: string | null
    error: string | null
    confirmation: OpexConfirmationDto | null
    durationMs: number | null
    /** Arquivos entregues pela ferramenta (OPE-222): cartões com Baixar, sem URL nem chave do storage. */
    files?: AgentFileCardRef[]
}

export type OpexFormStatus = "pending" | "answered" | "cancelled"

/** Pergunta (formulário) do OpenCode no meio do turno do Agente Maddox. */
export interface OpexFormPart {
    type: "form"
    id: string
    form: OpencodeFormDto
    status: OpexFormStatus
}

/**
 * Situação de uma mensagem enviada durante a execução (steer, OPE-280): `pending` = aceita e ainda não entregue ao
 * modelo; `delivered` = entrou no turno em andamento; `turn` = abriu (ou entrou no começo de) um turno seguinte;
 * `failed` = o turno seguinte não pôde começar (o motivo fica em `error`).
 */
export type OpexSteerState = "pending" | "delivered" | "turn" | "failed"

/** Mensagem do usuário enviada durante a execução, no ponto da resposta em que foi enviada (OPE-280). */
export interface OpexSteerPart {
    type: "steer"
    /** Id da mensagem gravada. */
    id: string
    /** Chave de envio do navegador: casa a parte com a mensagem otimista. */
    clientId?: string | null
    text: string
    files: OpexFileDto[]
    state: "pending" | "delivered"
}

/** Parte exibida de uma resposta do agente. */
export type OpexPart = { type: "text"; text: string } | { type: "reasoning"; text: string } | OpexToolPart | OpexFormPart | OpexSteerPart

export interface OpexUsageDto {
    inputTokens: number | null
    outputTokens: number | null
    totalTokens: number | null
}

export type OpexMessageStatus = "complete" | "interrupted" | "error"

export const OPEX_MESSAGE_KINDS = ["message", "confirmation", "job", "notice", "event"] as const
export type OpexMessageKind = (typeof OPEX_MESSAGE_KINDS)[number]

/** Observações que uma mensagem `event` entregou ao agente. */
export interface OpexMessageWatchRef {
    ids: string[]
    label: string
}

export interface OpexMessageDto {
    id: string
    role: "user" | "assistant"
    /**
     * `confirmation`: decisão do usuário sobre uma ação pendente (exibida como nota); `job`: prompt de um job agendado;
     * `notice`: aviso automático; `event`: notificação do sistema que acordou o agente (observação, OPE-194).
     */
    kind: OpexMessageKind
    /** Job que disparou a mensagem (`kind: "job"`). */
    job: { id: string; title: string } | null
    /** Observações que acordaram o agente (`kind: "event"`). */
    watch: OpexMessageWatchRef | null
    text: string
    /** Arquivos enviados com a mensagem do usuário. */
    files: OpexFileDto[]
    parts: OpexPart[]
    status: OpexMessageStatus
    error: string | null
    usage: OpexUsageDto | null
    durationMs: number | null
    model: string | null
    /** Mensagem enviada durante a execução (OPE-280); ausente nas demais. */
    steer?: { turnId: string; state: OpexSteerState; error: string | null } | null
    /** Chave de envio do navegador (evita duplicar quando a resposta do envio se perde). */
    clientId?: string | null
    createdAt: string
}

export interface OpexSessionDetailDto {
    session: OpexSessionDto
    messages: OpexMessageDto[]
}

/** Resposta em andamento (mantida em memória no servidor e reconstruída no cliente). */
export interface OpexLiveMessage {
    id: string
    parts: OpexPart[]
    startedAt: string
    /** Raciocinando agora (sem texto novo desde o último pedaço de raciocínio). */
    thinking: boolean
    /** Agente Maddox (OPE-216): subagentes/comandos em segundo plano que o turno aguarda. */
    background?: { subagents: number; shells: number; other: number } | null
    /** Mensagens que esperavam e abriram este turno (OPE-280): ficam acima da resposta. */
    absorbed?: string[]
}

/** Linha do stream NDJSON `GET /api/opex/sessions/[id]/stream`. */
export type OpexStreamLine =
    | { type: "snapshot"; status: OpexSessionStatus; live: OpexLiveMessage | null }
    | { type: "turn-start"; messageId: string; startedAt: string; absorbed?: string[] }
    /** Mensagem enviada durante a execução (OPE-280) e a entrega dela ao modelo. */
    | { type: "steer"; id: string; clientId?: string | null; text: string; files: OpexFileDto[] }
    | { type: "steer-state"; id: string; state: "delivered" }
    | { type: "text-delta"; text: string }
    | { type: "reasoning-delta"; text: string }
    | { type: "tool-start"; id: string; name: string; group: OpexToolPartGroup | null; label: string }
    | { type: "tool-input"; id: string; input: string | null }
    | { type: "tool-end"; id: string; state: "done" | "error"; output: string | null; error: string | null; confirmation: OpexConfirmationDto | null; durationMs: number | null; files?: AgentFileCardRef[] | null }
    /** Confirmação que chega no meio do turno (Agente Maddox: permissão do OpenCode) ou muda de situação. */
    | { type: "tool-confirmation"; id: string; confirmation: OpexConfirmationDto }
    /** Pergunta do OpenCode (Agente Maddox) e a mudança de situação dela. */
    | { type: "form"; form: OpencodeFormDto }
    | { type: "form-status"; id: string; status: OpexFormStatus }
    /** Agente Maddox (OPE-216): trabalho em segundo plano que o turno aguarda; tudo zerado = a espera acabou. */
    | { type: "background"; subagents: number; shells: number; other: number }
    | { type: "turn-end"; messageId: string; status: OpexMessageStatus; error: string | null }
    | { type: "ping" }
