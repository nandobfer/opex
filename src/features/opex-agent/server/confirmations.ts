import { Types } from "mongoose"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { decryptSecret, encryptSecret, isEncryptedSecret, isSecretBoxConfigured } from "@/lib/crypto/secretBox"
import { loggerFor } from "@/lib/logger"
import { OPEX_AUDIT_ENTITY } from "../constants"
import { isMcpToolName } from "../mcp"
import { ALLOW_ONCE, DENY_ONCE, approvalDeniedFollowUp, isDenyChoice, isOfferedChoice, portalOptions, type McpApprovalDto } from "../mcp-approval"
import type { OpexConfirmationDto, OpexConfirmationStatus, OpexPart } from "../types"
import { OpexMessage, OpexPendingAction, type IOpexPendingAction } from "@/lib/db/models/Opex"
import { loadSession, opexDb, publishSessionUpdated } from "./sessions"
import { assertClientOpexEnabled, assertClientToolAllowed } from "./client-config"
import { findOpexClientServerTool } from "./client-tools/registry"
import { OWNER_SCOPE, type OpexServerScope } from "./scope"
import { chatToolOutput, stringifyForDisplay } from "./tool-runtime"
import type { AgentFileCardRef } from "@/features/agent-documents/chat-files"
import { OpexToolError, toolErrorMessage, type OpexTool, type OpexToolContext } from "./tools/define"
import { findOpexTool } from "./tools/registry"

/** Ação pendente expira depois disso (o card some como "Expirada"). */
export const OPEX_ACTION_TTL_MS = 24 * 60 * 60 * 1000

const log = loggerFor({ module: "opex-agent" })

type ActionDoc = IOpexPendingAction & { _id: Types.ObjectId }

/** A entrada pode carregar segredos (ex.: credencial de integração): fica cifrada no banco. */
function sealInput(input: unknown): unknown {
    const json = JSON.stringify(input ?? null)
    return isSecretBoxConfigured() ? { sealed: encryptSecret(json) } : { plain: json }
}

function openInput(stored: unknown): unknown {
    const value = stored as { sealed?: unknown; plain?: string } | null
    if (value && isEncryptedSecret(value.sealed)) return JSON.parse(decryptSecret(value.sealed))
    if (value && typeof value.plain === "string") return JSON.parse(value.plain)
    return null
}

export function toConfirmationDto(doc: Pick<ActionDoc, "_id" | "summary" | "status" | "error" | "expiresAt" | "approval">, now = Date.now()): OpexConfirmationDto {
    const status: OpexConfirmationStatus = doc.status === "pending" && doc.expiresAt.getTime() <= now ? "expired" : doc.status
    return { actionId: doc._id.toString(), summary: doc.summary, status, error: doc.error ?? null, ...(doc.approval ? { approval: doc.approval } : {}) }
}

/** Resumo do card de aprovação do servidor: produto (ou MCP) e a pergunta do servidor. */
function approvalSummary(approval: McpApprovalDto): string {
    return `${approval.product ?? `MCP ${approval.mcp}`} · ${approval.tool}: ${approval.question}`.slice(0, 500)
}

export async function requestConfirmation(
    sessionId: string,
    messageId: string,
    tool: OpexTool,
    input: unknown,
    toolCallId: string,
    previewPlugins: readonly string[] = [],
    approval?: McpApprovalDto,
): Promise<OpexConfirmationDto> {
    await opexDb()
    const parsed = tool.input.parse(input)
    const summary = approval ? approvalSummary(approval) : (tool.summarize?.(parsed) ?? tool.label)
    const doc = await OpexPendingAction.create({
        sessionId: new Types.ObjectId(sessionId),
        messageId: new Types.ObjectId(messageId),
        toolCallId,
        toolName: tool.name,
        input: sealInput(parsed),
        summary,
        // Ferramenta de plugin: a confirmação executa a MESMA versão (preview ou stable) proposta no turno.
        previewPlugins: [...previewPlugins],
        approval: approval ?? null,
        status: "pending",
        expiresAt: new Date(Date.now() + OPEX_ACTION_TTL_MS),
    })
    return toConfirmationDto(doc)
}

/** Estado atual das confirmações de uma lista de partes (gravação tardia ou decisão no meio do turno). */
export async function refreshConfirmations(parts: OpexPart[]): Promise<OpexPart[]> {
    const ids = parts.flatMap((part) => (part.type === "tool" && part.confirmation ? [part.confirmation.actionId] : []))
    if (!ids.length) return parts
    const docs = await OpexPendingAction.find({ _id: { $in: ids } }).lean<ActionDoc[]>()
    const byId = new Map(docs.map((doc) => [doc._id.toString(), toConfirmationDto(doc)]))
    return parts.map((part) => (part.type === "tool" && part.confirmation && byId.has(part.confirmation.actionId) ? { ...part, confirmation: byId.get(part.confirmation.actionId)! } : part))
}

async function syncMessagePart(action: ActionDoc, output: unknown, files: AgentFileCardRef[] = []): Promise<void> {
    if (!action.messageId) return
    const message = await OpexMessage.findById(action.messageId).select({ parts: 1 }).lean<{ parts: OpexPart[] }>()
    if (!message) return
    const confirmation = toConfirmationDto(action)
    const parts = message.parts.map((part) =>
        part.type === "tool" && part.confirmation?.actionId === confirmation.actionId
            ? { ...part, confirmation, state: confirmation.status === "failed" ? ("error" as const) : part.state, output: output === undefined ? part.output : stringifyForDisplay(output), ...(files.length ? { files } : {}) }
            : part,
    )
    await OpexMessage.updateOne({ _id: action.messageId }, { $set: { parts } })
}

/**
 * Confirma (executa a ferramenta de verdade) ou cancela a ação pendente. A decisão e o resultado
 * voltam ao agente como uma nova mensagem da sessão, e o turno seguinte começa sozinho.
 */
/**
 * Escolha do card de aprovação do servidor (OPE-259): sem escolha, Confirmar vale "Permitir uma vez" e Cancelar vale
 * "Não permitir". A escolha precisa estar entre as opções do card e, no portal, não pode ser persistente (D2).
 */
function approvalChoiceOf(approval: McpApprovalDto, decision: "confirm" | "cancel", choice: string | undefined, scope: OpexServerScope): string {
    if (decision === "cancel") return approval.options.find((option) => option.kind === "deny")?.value ?? DENY_ONCE
    const value = choice ?? ALLOW_ONCE
    const allowed = scope.kind === "client" ? portalOptions(approval.options) : approval.options
    if (!isOfferedChoice(allowed, value)) throw new DomainError(400, "Opção de aprovação inválida para esta ação", "OPEX_APPROVAL_CHOICE_INVALID")
    return value
}

export async function decideAction(actionId: string, decision: "confirm" | "cancel", actorId: string, scope: OpexServerScope = OWNER_SCOPE, choice?: string): Promise<OpexConfirmationDto> {
    if (!Types.ObjectId.isValid(actionId)) throw new DomainError(404, "Ação não encontrada", "OPEX_ACTION_NOT_FOUND")
    await opexDb()
    const current = await OpexPendingAction.findById(actionId).lean<ActionDoc>()
    if (!current) throw new DomainError(404, "Ação não encontrada", "OPEX_ACTION_NOT_FOUND")
    // A ação só existe para quem enxerga a sessão dona (404 nos demais escopos).
    await loadSession(current.sessionId.toString(), scope)
    const dto = toConfirmationDto(current)
    if (dto.status === "expired") throw new DomainError(409, "A confirmação expirou: peça ao agente para repetir a ação", "OPEX_ACTION_EXPIRED")
    // Aprovação do servidor: a escolha "Não permitir" equivale a Cancelar (o servidor não é chamado).
    const approvalChoice = current.approval ? approvalChoiceOf(current.approval, decision, choice, scope) : null
    if (approvalChoice && isDenyChoice(approvalChoice)) decision = "cancel"
    // Trava: só uma decisão vence.
    const claimed = await OpexPendingAction.findOneAndUpdate(
        { _id: current._id, status: "pending" },
        { $set: { status: decision === "confirm" ? "confirmed" : "cancelled", decidedAt: new Date(), ...(approvalChoice ? { "approval.choice": approvalChoice } : {}) } },
        { new: true },
    ).lean<ActionDoc>()
    if (!claimed) throw new DomainError(409, "Esta ação já foi decidida", "OPEX_ACTION_DECIDED")

    const sessionId = claimed.sessionId.toString()
    const previewPlugins = claimed.previewPlugins ?? []
    const tool = scope.kind === "owner" ? findOpexTool(claimed.toolName, new Set(previewPlugins)) : findOpexClientServerTool(claimed.toolName)
    let followUp: string
    let output: unknown
    let files: AgentFileCardRef[] = []
    let final: ActionDoc = claimed
    if (decision === "cancel") {
        followUp = claimed.approval ? `${approvalDeniedFollowUp(claimed.summary)} (actionId ${actionId})` : `O usuário CANCELOU a ação "${claimed.summary}" (actionId ${actionId}). Ela não foi executada.`
    } else if (!tool && !isMcpToolName(claimed.toolName)) {
        final = (await OpexPendingAction.findByIdAndUpdate(claimed._id, { $set: { status: "failed", error: "Ferramenta não existe mais" } }, { new: true }).lean<ActionDoc>())!
        followUp = `O usuário confirmou a ação "${claimed.summary}", mas a ferramenta ${claimed.toolName} não existe mais.`
    } else {
        let mcp: { tool: OpexTool; close: () => Promise<void> } | null = null
        try {
            // Ferramenta de MCP: reconecta só ao MCP dela (habilitado e, no portal, liberado ao cliente).
            if (!tool) {
                const { resolveMcpTool } = await import("./mcp/tools")
                mcp = await resolveMcpTool(claimed.toolName, scope)
                if (!mcp) throw new OpexToolError("O MCP desta ferramenta foi desabilitado, excluído, retirado do cliente ou não oferece mais a ferramenta.")
            }
            const target = tool ?? mcp!.tool
            // Revalida o cliente, o vínculo e a ferramenta na hora de executar (a configuração pode ter
            // mudado depois do card) e devolve o ator atualizado para o contexto.
            let executionScope = scope
            let secrets: OpexToolContext["secrets"]
            if (scope.kind === "client") {
                await assertClientOpexEnabled(scope.actor)
                const actor = await assertClientToolAllowed(claimed.toolName, scope.actor, target.mcpServerId)
                executionScope = { kind: "client", actor }
            } else if (scope.agent === "routine" && scope.routineAgentId) {
                // Conversa com um agente rotineiro (OPE-160): a ferramenta precisa continuar liberada para o
                // agente (falha fechada) e recebe os segredos dele (Chamada HTTP).
                const { assertRoutineChatToolAllowed, routineChatSecrets } = await import("@/features/routine-agents/server/chat/turn")
                await assertRoutineChatToolAllowed(scope.routineAgentId, claimed.toolName, target.mcpServerId)
                secrets = await routineChatSecrets(scope)
            }
            // Arquivo entregue (OPE-222): cartão na parte e resultado sem as URLs assinadas para o modelo e o banco.
            // MCP: a escolha do card responde ao desafio novo da mesma chamada (`answer`); a ação já confirmada no card
            // do Opex responde sozinha "Permitir uma vez" (`auto`).
            // A escolha só vale para o mesmo pedido, da mesma conexão (`expected`): mudou → nada é aprovado.
            const mcpApproval = approvalChoice && claimed.approval ? { mcpApproval: { mode: "answer" as const, choice: approvalChoice, expected: claimed.approval } } : {}
            ;({ output, files } = chatToolOutput(target, await target.execute(target.input.parse(openInput(claimed.input)), { sessionId, actorId, scope: executionScope, ...(secrets ? { secrets } : {}), ...mcpApproval })))
            final = (await OpexPendingAction.findByIdAndUpdate(claimed._id, { $set: { result: JSON.stringify(output ?? null), input: null } }, { new: true }).lean<ActionDoc>())!
            followUp = `O usuário CONFIRMOU a ação "${claimed.summary}" (actionId ${actionId}) e ela foi executada. Resultado: ${files.length && typeof output === "string" ? output : JSON.stringify(output)}`
        } catch (error) {
            const message = toolErrorMessage(error)
            final = (await OpexPendingAction.findByIdAndUpdate(claimed._id, { $set: { status: "failed", error: message, input: null } }, { new: true }).lean<ActionDoc>())!
            followUp = `O usuário confirmou a ação "${claimed.summary}" (actionId ${actionId}), mas ela falhou: ${message}`
            // Aprovação do servidor: o texto do erro pode trazer detalhes do pedido; o log leva só a falha.
            // Ferramenta de MCP: só o código do erro (OPE-259).
            const logCode = error instanceof OpexToolError ? error.logCode : undefined
            log.info({ actionId, tool: claimed.toolName, ...(claimed.approval || isMcpToolName(claimed.toolName) ? { errKind: logCode ?? "mcp_error" } : { err: message }) }, "[opex] ação confirmada falhou")
        } finally {
            await mcp?.close()
        }
    }
    if (decision === "cancel") await OpexPendingAction.updateOne({ _id: claimed._id }, { $set: { input: null } })

    await syncMessagePart(final, output, files)
    await recordAudit({
        userId: actorId,
        entidade: OPEX_AUDIT_ENTITY,
        entidadeId: sessionId,
        acao: decision === "confirm" ? AcaoAuditoria.EXECUTAR : AcaoAuditoria.ABORTAR,
        // Aprovação do servidor: só MCP, ferramenta e decisão (o resumo traz a pergunta do servidor e o erro, o texto dele).
        depois: claimed.approval
            ? { acao: `${claimed.approval.mcp} · ${claimed.approval.tool}`, ferramenta: claimed.toolName, situacao: final.status, ...(approvalChoice ? { aprovacao: approvalChoice } : {}) }
            : { acao: claimed.summary, ferramenta: claimed.toolName, situacao: final.status, erro: final.error ?? undefined },
    })
    const { queueFollowUp } = await import("./runner")
    const display = claimed.approval
        ? decision === "cancel"
            ? `Não permitido: ${claimed.summary}`
            : `${final.status === "failed" ? "Permitido (falhou)" : "Permitido"}: ${claimed.summary}`
        : decision === "cancel"
          ? `Cancelado: ${claimed.summary}`
          : final.status === "failed"
            ? `Confirmado (falhou): ${claimed.summary}`
            : `Confirmado: ${claimed.summary}`
    await queueFollowUp(sessionId, { kind: "confirmation", text: followUp, display, ...(previewPlugins.length ? { previewPlugins } : {}) })
    await publishSessionUpdated(sessionId)
    return toConfirmationDto(final)
}
