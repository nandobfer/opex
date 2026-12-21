import { dynamicTool, type ToolSet } from "ai"
import { loggerFor } from "@/lib/logger"
import type { OpexConfirmationDto } from "../types"
import { OpexToolError, toolErrorMessage, type OpexTool, type OpexToolContext } from "./tools/define"
import { needsConfirmation } from "./tools/registry"
import { compactToolOutput, MAX_TOOL_OUTPUT_CHARS } from "./tool-display"
import { chatFileResult, type AgentFileCardRef } from "@/features/agent-documents/chat-files"
import type { McpApprovalDto } from "../mcp-approval"
import { McpApprovalPendingError } from "./mcp/approval"
import { OPEX_TOOL_EXECUTE, isOpexMetaTool } from "../dynamic-tools"
import { TOOL_UNAVAILABLE_TEXT, type OpexDynamicTurn } from "./dynamic-tools"

export { MAX_TOOL_DISPLAY_CHARS, MAX_TOOL_OUTPUT_CHARS, compactToolOutput, redactToolInput, stringifyForDisplay } from "./tool-display"

const log = loggerFor({ module: "opex-agent" })

export interface ToolRuntimeHooks {
    /**
     * Grava a ação pendente e devolve o card de confirmação. `approval`: aprovação pedida pelo servidor MCP (form
     * elicitation, OPE-259), mostrada com as opções do servidor.
     */
    requestConfirmation: (tool: OpexTool, input: unknown, toolCallId: string, approval?: McpApprovalDto) => Promise<OpexConfirmationDto>
    /**
     * Revalida o acesso à ferramenta **imediatamente antes** de executar ou pedir confirmação:
     * no portal, relê a configuração do cliente e o papel do usuário (desligar no meio do turno vale
     * na hora). Ausente = confia no catálogo montado no início do turno (dono).
     */
    authorize?: (tool: OpexTool) => Promise<void>
    /**
     * Decide se a ferramenta pede confirmação (padrão: `needsConfirmation` com os ajustes). A conversa com
     * um agente rotineiro (OPE-160) usa o switch "confirmar ações irreversíveis" do agente e nunca confirma
     * as ferramentas internas (memória, skills).
     */
    shouldConfirm?: (tool: OpexTool) => boolean
}

export interface ToolRuntime {
    tools: ToolSet
    /** Confirmações pedidas neste turno, por chamada. */
    confirmations: Map<string, OpexConfirmationDto>
    durations: Map<string, number>
    /** Arquivos entregues por chamada (OPE-222): viram cartões na parte da ferramenta. */
    files: Map<string, AgentFileCardRef[]>
    /**
     * Chamadas que chegaram ao `execute` (o envelope passou na validação da SDK): o erro delas é da execução e fica;
     * o de uma chamada da proxy fora daqui é do envelope (OPE-267).
     */
    executed: Set<string>
}

/**
 * Saída de uma ferramenta no chat: com o envelope `arquivo` (ferramenta `chatFiles`), devolve os cartões e o texto
 * para o modelo sem as URLs assinadas (o mesmo texto vai para o card, o NDJSON e o histórico); senão, a saída
 * compactada de sempre. Compartilhado pelo turno e pela ação confirmada.
 */
export function chatToolOutput(tool: Pick<OpexTool, "chatFiles">, output: unknown): { output: unknown; files: AgentFileCardRef[] } {
    // O texto com arquivo já vem cortado no teto (JSON primeiro, instrução depois): não passa pelo `compactToolOutput`,
    // que trocaria o texto inteiro por um objeto cortado e descartaria a instrução do fim.
    const chat = tool.chatFiles ? chatFileResult(output, MAX_TOOL_OUTPUT_CHARS) : null
    return chat ? { output: chat.modelOutput, files: chat.cards } : { output: compactToolOutput(output), files: [] }
}

const CONFIRMATION_INSTRUCTION = "A ação NÃO foi executada: aguarda o usuário clicar em Confirmar ou Cancelar no chat. Diga em uma frase o que será feito e encerre a resposta."
const APPROVAL_INSTRUCTION = "A ação NÃO foi executada: o servidor pediu a aprovação do usuário, que escolhe no card do chat. Diga em uma frase o que será feito e encerre a resposta."

/**
 * Converte as ferramentas do registro em ferramentas da AI SDK (execução no servidor do app).
 * `confirmationOverrides`: ajuste por ferramenta (dono); vazio = só as destrutivas pedem confirmação.
 *
 * MCP (OPE-259): a ferramenta que pede confirmação chama o servidor em modo `ask` (a aprovação pedida pelo servidor
 * vira card); a que não pede, em `auto` (o Opex responde "Permitir uma vez"). Nos MCPs que pedem a aprovação eles
 * mesmos (Google Workspace, `serverApproval`), não há card prévio do Opex (D1).
 */
export function buildToolRuntime(
    list: readonly OpexTool[],
    context: OpexToolContext,
    confirmationOverrides: Readonly<Record<string, boolean>>,
    hooks: ToolRuntimeHooks,
    dynamic?: OpexDynamicTurn | null,
): ToolRuntime {
    const confirmations = new Map<string, OpexConfirmationDto>()
    const durations = new Map<string, number>()
    const files = new Map<string, AgentFileCardRef[]>()
    const executed = new Set<string>()
    const tools: ToolSet = {}

    /**
     * Execução única de uma ferramenta (OPE-267, D6): a chamada nativa e a proxy passam por aqui, com a ferramenta e a
     * entrada REAIS — `authorize` do portal, confirmação, aprovação dos MCPs, arquivos do chat, duração e log. As
     * meta-ferramentas são infraestrutura: nunca passam pelo `authorize` nem pedem confirmação, mesmo com ajuste gravado.
     */
    const runOpexTool = async (found: OpexTool, input: unknown, toolCallId: string, abortSignal: AbortSignal | undefined, proxied = false): Promise<unknown> => {
        const startedAt = Date.now()
        const meta = isOpexMetaTool(found.name)
        let def = found
        try {
            if (!meta) {
                try {
                    await hooks.authorize?.(found)
                } catch (error) {
                    // Pela proxy, a ferramenta que perdeu o acesso no meio do turno some como qualquer indisponível (D4).
                    if (proxied) return { erro: TOOL_UNAVAILABLE_TEXT }
                    throw error
                }
            }
            // MCP montado pelo retrato (OPE-267): risco, confirmação e aprovação pela definição vigente no servidor.
            if (found.resolveCurrent) {
                const current = await found.resolveCurrent()
                if (!current) {
                    if (proxied) return { erro: TOOL_UNAVAILABLE_TEXT }
                    throw new OpexToolError("A ferramenta não existe mais no MCP.")
                }
                def = current
            }
            const confirms = !meta && (hooks.shouldConfirm ? hooks.shouldConfirm(def) : needsConfirmation(def, confirmationOverrides))
            const pending = async (approval?: McpApprovalDto) => {
                const confirmation = approval ? await hooks.requestConfirmation(def, input, toolCallId, approval) : await hooks.requestConfirmation(def, input, toolCallId)
                confirmations.set(toolCallId, confirmation)
                return { status: "confirmation_required", actionId: confirmation.actionId, summary: confirmation.summary, instruction: approval ? APPROVAL_INSTRUCTION : CONFIRMATION_INSTRUCTION }
            }
            if (confirms && !def.serverApproval) return await pending()
            let output: unknown
            try {
                output = await def.execute(def.input.parse(input), { ...context, signal: abortSignal ?? context.signal, ...(def.mcpServerId ? { mcpApproval: { mode: confirms ? "ask" : "auto" } } : {}) })
            } catch (error) {
                if (error instanceof McpApprovalPendingError) return await pending(error.approval)
                throw error
            }
            const result = chatToolOutput(def, output)
            if (result.files.length) files.set(toolCallId, result.files)
            return result.output
        } catch (error) {
            const message = toolErrorMessage(error)
            // Erro com código (ferramentas de MCP, OPE-259): o texto pode trazer detalhes do servidor externo; só o código vai
            // ao log. O modelo recebe a mensagem.
            const logCode = error instanceof OpexToolError ? error.logCode : undefined
            log.info({ tool: def.name, sessionId: context.sessionId, ...(logCode ? { errKind: logCode } : def.mcpServerId ? { errKind: "mcp_error" } : { err: message }) }, "[opex] ferramenta falhou")
            throw new Error(message)
        } finally {
            durations.set(toolCallId, Date.now() - startedAt)
        }
    }

    for (const def of dynamic ? dynamic.tools : list) {
        tools[def.name] = dynamicTool({
            description: def.description,
            inputSchema: def.modelInputSchema ?? def.input,
            execute: async (input: unknown, options) => {
                executed.add(options.toolCallId)
                if (dynamic && def.name === OPEX_TOOL_EXECUTE) {
                    const call = await dynamic.prepareCall(input)
                    if (!call.ok) return call.output
                    return runOpexTool(call.tool, call.args, options.toolCallId, options.abortSignal, true)
                }
                return runOpexTool(def, input, options.toolCallId, options.abortSignal)
            },
        })
    }
    return { tools, confirmations, durations, files, executed }
}
