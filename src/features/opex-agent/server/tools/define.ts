import type { FlexibleSchema } from "ai"
import type { ZodType } from "zod"
import { DomainError } from "@/lib/api/route"
import type { OpexToolGroup } from "../../constants"
import type { OpexClientToolGroup } from "../../client-tools"
import type { OPEX_MCP_TOOL_GROUP } from "../../mcp"
import type { OPEX_SKILL_TOOL_GROUP } from "../../skills"
import type { OpexServerScope } from "../scope"
import type { HttpSecretVault } from "@/features/http-request/schemas"
import type { McpApprovalCallMode } from "../../mcp-approval"

/**
 * Ferramenta do Agente Opex: descreve para o modelo o que faz, valida a entrada com Zod e chama a
 * função de serviço real do app (nunca HTTP) — herdando validação, auditoria e tempo real.
 */

/** `read` nunca pede confirmação; `write` pede na política "Toda alteração"; `destructive`, sempre. */
export type OpexToolRisk = "read" | "write" | "destructive"

export interface OpexToolContext {
    /** Sessão do agente; vazia (`""`) na chamada por token de sistema (sem conversa): use `contextSessionId`. */
    sessionId: string
    actorId: string
    signal?: AbortSignal
    /** Escopo do turno (dono ou portal do cliente); ausente = dono (compatibilidade das ferramentas). */
    scope?: OpexServerScope
    /** Quem chamou fora de uma conversa: token de sistema no MCP do dono (`mcp:owner`). */
    origin?: { kind: "api-token"; tokenId: string; nome: string; prefixo: string; /** Escopos do token (o que ele pode conceder adiante). */ scopes?: readonly string[] }
    /** Segredos do agente rotineiro da execução (Chamada HTTP, OPE-130); ausente fora dos rotineiros. */
    secrets?: HttpSecretVault
    /** Agente rotineiro que chamou (OPE-210): execução (`runId`) ou conversa com o rotineiro (`runId: null`). */
    routine?: { agentId: string; runId: string | null }
    /**
     * Ferramenta de MCP (OPE-259): quem responde à aprovação pedida pelo servidor (form elicitation). Ausente =
     * `auto` (só "Permitir uma vez"; uma opção diferente vira card).
     */
    mcpApproval?: McpApprovalCallMode
}

/** Sessão do agente da chamada, ou `null` sem conversa (token de sistema). */
export function contextSessionId(context: Pick<OpexToolContext, "sessionId">): string | null {
    return context.sessionId ? context.sessionId : null
}

export interface OpexToolDef<I = unknown> {
    name: string
    group: OpexToolGroup | OpexClientToolGroup | typeof OPEX_MCP_TOOL_GROUP | typeof OPEX_SKILL_TOOL_GROUP
    /** Rótulo curto em pt-BR exibido no card da ferramenta. */
    label: string
    description: string
    risk: OpexToolRisk
    /** Pede confirmação por padrão mesmo sem ser destrutiva (ajustável na configuração). */
    confirmByDefault?: boolean
    /** Só o **admin** do cliente recebe a ferramenta (catálogo do portal). */
    adminOnly?: boolean
    input: ZodType<I>
    /** Esquema mostrado ao modelo quando difere de `input` (ex.: o JSON Schema de uma ferramenta de MCP). */
    modelInputSchema?: FlexibleSchema<unknown>
    /**
     * JSON Schema puro da entrada quando ela não vem do Zod (ferramentas de MCP): o que a busca das ferramentas sob
     * demanda devolve ao modelo (OPE-267). Ausente nas do app (o esquema sai de `input` por `z.toJSONSchema`).
     */
    inputJsonSchema?: Record<string, unknown>
    /** Ferramenta vinda de um MCP cadastrado (revalidada antes de executar no portal). */
    mcpServerId?: string
    /**
     * MCP que pede a aprovação ele mesmo (Google Workspace, OPE-259 D1): sem o card prévio do Opex; quando a
     * ferramenta pede confirmação, a chamada vai em modo `ask` e o desafio do servidor vira o card.
     */
    serverApproval?: boolean
    /**
     * Ferramenta de MCP montada pelo retrato (ferramentas sob demanda, OPE-267): devolve a definição VIGENTE no servidor
     * (risco e anotações atuais), lida antes de decidir confirmação e aprovação; `null` quando ela saiu do catálogo.
     */
    resolveCurrent?: () => Promise<OpexTool | null>
    /**
     * Resultado com o envelope `arquivo` (OPE-222): no chat, vira cartão de arquivo e o modelo recebe a saída sem as
     * URLs assinadas (`chatFileResult`). Fora do chat (execuções dos rotineiros, MCP do dono) nada muda.
     */
    chatFiles?: boolean
    /** Frase do card de confirmação ("Excluir o apontamento de 2 h da GO-DEV-12"). */
    // Sintaxe de método: permite guardar ferramentas de entradas diferentes numa lista `OpexTool`.
    summarize?(input: I): string
    /** Entrada sem segredos para exibir e guardar no histórico (padrão: a própria entrada). */
    redact?(input: I): unknown
    execute(input: I, context: OpexToolContext): Promise<unknown>
}

export type OpexTool = OpexToolDef<unknown>

export function defineTool<I>(def: OpexToolDef<I>): OpexToolDef<I> {
    return def
}

/** Erro devolvido ao modelo (mensagem acionável, sem stack). */
export class OpexToolError extends Error {
    /**
     * Código estável para log (OPE-259): quando existe, os logs registram só ele, nunca a mensagem (que pode trazer texto
     * do servidor externo, ex.: assunto ou destinatário de um e-mail).
     */
    readonly logCode?: string

    constructor(message: string, logCode?: string) {
        super(message)
        this.name = "OpexToolError"
        if (logCode) this.logCode = logCode
    }
}

export function toolErrorMessage(error: unknown): string {
    if (error instanceof DomainError) {
        const details = error.details !== undefined ? ` (${JSON.stringify(error.details).slice(0, 500)})` : ""
        return `${error.message}${error.code ? ` [${error.code}]` : ""}${details}`
    }
    if (error && typeof error === "object" && "issues" in error && Array.isArray((error as { issues: unknown }).issues)) {
        const issues = (error as { issues: { path?: unknown[]; message?: string }[] }).issues
        return `Entrada inválida: ${issues.map((issue) => `${(issue.path ?? []).join(".") || "(raiz)"}: ${issue.message}`).join("; ")}`
    }
    if (error instanceof Error) return error.message || "Falha desconhecida"
    return String(error)
}
