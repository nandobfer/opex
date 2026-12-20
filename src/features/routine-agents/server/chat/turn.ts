import { DomainError } from "@/lib/api/route"
import { routineIdentityOf } from "@/features/ai/agents"
import { OpexToolError, type OpexTool, type OpexToolContext } from "@/features/opex-agent/server/tools/define"
import type { OpexServerScope } from "@/features/opex-agent/server/scope"
import type { PreparedChatTurn, PrepareTurnInput, TurnModel } from "@/features/opex-agent/server/runner"
import { skillsCatalogBlock } from "@/features/opex-agent/skills"
import { HTTP_REQUEST_TOOL } from "@/features/opex-agent/server/tools/http"
import type { OpexProviderId } from "@/features/opex-agent/constants"
import { DEFAULT_OPEX_TOOL_LOADING } from "@/features/opex-agent/dynamic-tools"
import { ROUTINE_CHAT_ENGINE_UNSUPPORTED_MESSAGE, ROUTINE_CHAT_STOP_GRACE_MS, ROUTINE_CHAT_TURN_TIMEOUT_MESSAGE, ROUTINE_CHAT_TURN_TIMEOUT_MS, routineChatInstructions } from "../../chat"
import { isRoutineForbiddenToolGroup } from "../../constants"
import { routineAgentTitle } from "../../identity-plan"
import { isInvalidRoutineOpexProvider, ROUTINE_ENGINE_PROVIDER_INVALID_MESSAGE, withRoutineEngineDefaults } from "../../schemas"
import { routineAgentTarget, routineMemoryChannels } from "../engramind"
import { loadRoutineSecretVault } from "../secrets"
import { loadAgentDoc, routineLog, type RoutineAgentDoc } from "../shared"
import { routineMemoryTools } from "../tools/memory"
import { routineMuralTools } from "../tools/murals"

/**
 * Turno da **conversa com um agente rotineiro** (OPE-160), montado para o runner do Agente Opex (que
 * cuida da sessão, do stream, da gravação e das confirmações). Carrega só o que é do agente: o modelo da
 * configuração atual (motor Opex), as ferramentas liberadas (menos as desligadas pelo dono no Agente Opex
 * e os grupos proibidos aos rotineiros), os MCPs liberados, as skills da seleção, a memória com o token
 * do agente e os segredos para a Chamada HTTP. **Nenhuma instrução** além do que o dono digita
 * (`routineChatInstructions`), e nada de execução: sem `routine_runs`, fila, vaga, limites nem as
 * ferramentas de controle (`finish`, `hibernate`, `wait`, `request_confirmation`).
 */

/** Escopo das sessões da conversa com um agente (sempre do dono). */
export function routineChatScope(agentId: string): OpexServerScope {
    return { kind: "owner", agent: "routine", routineAgentId: agentId }
}

function agentIdOf(scope: OpexServerScope): string {
    if (scope.agent !== "routine" || !scope.routineAgentId) throw new DomainError(404, "Agente rotineiro não encontrado", "ROUTINE_AGENT_NOT_FOUND")
    return scope.routineAgentId
}

/** Pode conversar? (ativo, motor Opex, provisionado e com provedor/modelo válidos). Devolve o modelo. */
export function assertRoutineChatAvailable(agent: RoutineAgentDoc): TurnModel {
    if (agent.status !== "active") throw new DomainError(409, "O agente rotineiro está pausado ou arquivado: retome-o para conversar", "ROUTINE_AGENT_PAUSED")
    if (agent.engine === "opencode") throw new DomainError(409, ROUTINE_CHAT_ENGINE_UNSUPPORTED_MESSAGE, "ROUTINE_CHAT_ENGINE_UNSUPPORTED")
    if (agent.provisioning?.status !== "ok") throw new DomainError(409, "O agente rotineiro ainda não foi provisionado (ou o provisionamento falhou): use \"Tentar de novo\" na configuração", "ROUTINE_AGENT_NOT_PROVISIONED")
    if (isInvalidRoutineOpexProvider(agent.engine, agent.opex?.provider)) throw new DomainError(409, ROUTINE_ENGINE_PROVIDER_INVALID_MESSAGE, "ROUTINE_ENGINE_PROVIDER_INVALID")
    const { opex } = withRoutineEngineDefaults(agent)
    if (!opex.provider || !opex.model) throw new DomainError(409, "Escolha o provedor e o modelo do agente em Configurar", "ROUTINE_CHAT_MODEL_MISSING")
    return { provider: opex.provider as OpexProviderId, model: opex.model, variant: opex.variant ?? null }
}

/** Modelo do turno (confere a disponibilidade antes de reservar a sessão). */
export async function routineChatTurnModel(scope: OpexServerScope): Promise<TurnModel> {
    return assertRoutineChatAvailable(await loadAgentDoc(agentIdOf(scope)))
}

/**
 * A ferramenta ainda vale para o agente? Conferido antes de cada chamada e antes de executar uma ação
 * confirmada (a configuração pode ter mudado): liberada no agente (ou de um MCP liberado), existente, fora
 * dos grupos proibidos e não desligada pelo dono no Agente Opex. Falha fechada.
 */
export async function assertRoutineChatToolAllowed(agentId: string, toolName: string, mcpServerId?: string | null): Promise<void> {
    const agent = await loadAgentDoc(agentId)
    assertRoutineChatAvailable(agent)
    const { opex } = withRoutineEngineDefaults(agent)
    if (mcpServerId) {
        if (!opex.enabledMcpServers.includes(mcpServerId)) throw new OpexToolError("O MCP desta ferramenta não está mais liberado para o agente rotineiro.")
        // Como no portal: o servidor também precisa continuar habilitado no cadastro de MCPs.
        const { loadEnabledMcpServers } = await import("@/features/opex-agent/server/mcp/service")
        if (!(await loadEnabledMcpServers([mcpServerId])).length) throw new OpexToolError("O MCP desta ferramenta está desabilitado no Agente Opex.")
        return
    }
    if (!opex.enabledTools.includes(toolName)) throw new OpexToolError("Esta ferramenta não está mais liberada para o agente rotineiro.")
    const [{ findOpexTool, enabledOpexTools }, { loadOpexSettings }] = await Promise.all([import("@/features/opex-agent/server/tools/registry"), import("@/features/opex-agent/server/settings")])
    const tool = findOpexTool(toolName)
    if (!tool || isRoutineForbiddenToolGroup(tool.group)) throw new OpexToolError("Esta ferramenta não pode ser usada pelo agente rotineiro.")
    const { settings } = await loadOpexSettings()
    if (!enabledOpexTools(settings.disabledTools).some((item) => item.name === toolName)) throw new OpexToolError("Esta ferramenta está desligada no Agente Opex.")
}

/** Segredos do agente para executar uma ação confirmada na conversa (Chamada HTTP com `{{secret:…}}`). */
export async function routineChatSecrets(scope: OpexServerScope): Promise<OpexToolContext["secrets"]> {
    return loadRoutineSecretVault(agentIdOf(scope))
}

export async function prepareRoutineChatTurn(input: PrepareTurnInput): Promise<PreparedChatTurn> {
    const agentId = agentIdOf(input.scope)
    const agent = await loadAgentDoc(agentId)
    assertRoutineChatAvailable(agent)
    const engine = withRoutineEngineDefaults(agent).opex
    const { loadSession } = await import("@/features/opex-agent/server/sessions")
    const session = await loadSession(input.sessionId, input.scope)
    const notices: string[] = []
    const target = await routineAgentTarget(agent.engramindToken).catch(() => null)
    if (!target) throw new Error("Token do agente rotineiro indisponível no Engramind: use \"Reprovisionar\" na configuração do agente")
    const ns = await (await import("@/features/engramind/server/instance")).channelNamespaceOrLegacy()
    const { channels, memoryChannels, verified } = await routineMemoryChannels(
        agent,
        target,
        (message) => notices.push(message),
        (error) => routineLog.warn({ err: error, sessionId: input.sessionId }, "[routine-agents] conversa: não foi possível conferir os canais arquivados"),
        ns,
    )
    const { loadTurnHistory, loadPromptMemory, saveMemorySnapshot, recordPromptState } = await import("@/features/opex-agent/server/turn-history")
    const history = await loadTurnHistory(input.sessionId, session.summary, input.model.provider, input.model.model, { signal: input.signal, turnContext: false })
    // Memórias congeladas na sessão (OPE-267, D9d), como na conversa principal: relidas (com o foco da mensagem) só no
    // 1º turno, no corte do histórico ou depois de uma leitura que falhou; com os canais e o token do agente.
    const saved = await loadPromptMemory(input.sessionId)
    const { settleMemorySnapshot, snapshotInScope } = await import("@/features/opex-agent/history")
    // O bloco vale só para a identidade e os canais que o geraram: canal arquivado (ou agente trocado) invalida o
    // congelado e impede a reserva de um escopo anterior.
    const scope = JSON.stringify([routineIdentityOf(agent.slug), [...channels].sort()])
    // Canais não conferidos (falha ao verificar os arquivados): a lista é só a reserva dos assinados e pode trazer um
    // canal arquivado — sem reaproveitar o bloco congelado nem o cache de memórias desse conjunto.
    const snapshot = verified && snapshotInScope(saved.memorySnapshot, scope) ? saved.memorySnapshot : null
    let memoryBlock: string
    if (snapshot?.ok && !history.cutMoved) memoryBlock = snapshot.block
    else {
        const { getAgentMemoryContext } = await import("@/features/engramind/server/memory-context")
        // Sem os canais conferidos, a leitura não reaproveita o cache (nem numa resposta sem corpo): só vale o bloco do corpo.
        const memory = await getAgentMemoryContext(routineIdentityOf(agent.slug), channels, { target, focus: input.userText.slice(0, 1_000), ...(verified ? {} : { noCache: true }) })
        if (!verified && memory.source === "none") notices.push("Canais do agente não conferidos no Engramind: a resposta seguiu sem as memórias.")
        if (verified && memory.source === "none" && memory.reason && !snapshot?.block) throw new Error(`Engramind indisponível (${memory.reason}). Confira a integração Engramind e envie de novo.`)
        const settled = settleMemorySnapshot(snapshot, { block: memory.block, ok: verified && memory.source === "live", scope, counts: memory.source === "none" ? null : { titles: memory.counts.titles, overflow: memory.counts.overflow } })
        if (settled.kept) notices.push("Engramind indisponível: a resposta usou as memórias da última leitura desta conversa.")
        else if (memory.source === "cache") notices.push("Engramind indisponível: a resposta usou o último contexto de memórias em cache.")
        memoryBlock = settled.block
        await saveMemorySnapshot(input.sessionId, settled.save)
    }

    const [{ loadOpexSettings }, { needsConfirmation }, { appToolsFor, mcpToolsFor, lazySchemaOf, ROUTINE_CORE_DESCRIPTION }, { routineSkillsForRun }, { createOpexDynamicTurn }] = await Promise.all([
        import("@/features/opex-agent/server/settings"),
        import("@/features/opex-agent/server/tools/registry"),
        import("../engines/opex"),
        import("@/features/opex-agent/server/skills/turn"),
        import("@/features/opex-agent/server/dynamic-tools"),
    ])
    const mode = engine.toolLoading ?? DEFAULT_OPEX_TOOL_LOADING
    const { settings } = await loadOpexSettings()
    const appTools = await appToolsFor(engine.enabledTools, settings.disabledTools, notices)
    const mcp = await mcpToolsFor(engine.enabledMcpServers, input.signal, notices, mode)
    try {
        const skills = await routineSkillsForRun(engine.enabledSkills ?? [])
        if (skills.missing.length) notices.push(`Skill indisponível (removida do Agente Opex), fora desta conversa: ${skills.missing.join(", ")}.`)
        const memoryTools = routineMemoryTools({
            slug: agent.slug,
            label: `${routineAgentTitle(agent.name)} · conversa`,
            target,
            runId: "",
            sessionId: input.sessionId,
            allowed: memoryChannels,
            ns,
            warn: (message) => routineLog.warn({ sessionId: input.sessionId }, `[routine-agents] conversa: ${message}`),
        })
        // Murais (OPE-255): o dono pode pedir um mural na conversa; a auditoria registra a conversa.
        const muralTools = routineMuralTools({ agentId: String(agent._id), slug: agent.slug, runId: "", sessionId: input.sessionId })
        const muralCatalog = await (await import("../murals/service")).muralCatalog(String(agent._id)).catch((error: unknown) => {
            routineLog.warn({ err: error instanceof Error ? error.message : String(error), sessionId: input.sessionId }, "[routine-agents] conversa: não foi possível ler os murais")
            return []
        })
        const internal: OpexTool[] = [...memoryTools, ...muralTools, ...skills.tools]
        const internalNames = new Set(internal.map((tool) => tool.name))
        const external = [...appTools, ...(mcp?.tools ?? [])].filter((tool) => !internalNames.has(tool.name))
        // Mesma política do motor Opex dos rotineiros: ajustes dos MCPs, depois os do dono (que vencem).
        const overrides = { ...(mcp?.overrides ?? {}), ...settings.confirmationOverrides }
        const secrets = await loadRoutineSecretVault(agent._id)
        const http = appTools.some((tool) => tool.name === HTTP_REQUEST_TOOL)
        const confirmIrreversible = agent.confirmIrreversible !== false
        const tools = [...external, ...internal]
        // Sob demanda (OPE-267, D12): as internas ficam sempre ligadas; as liberadas vão para a busca e a proxy.
        const dynamic =
            mode === "dynamic"
                ? createOpexDynamicTurn({ core: internal, pool: external, servers: (mcp as { servers?: { id: string; slug: string; name: string; description: string }[] } | null)?.servers ?? [], coreDescription: ROUTINE_CORE_DESCRIPTION, ...lazySchemaOf(mcp), authorize: (tool) => assertRoutineChatToolAllowed(agentId, tool.name, tool.mcpServerId) })
                : null
        if (dynamic) for (const meta of dynamic.metaTools) internalNames.add(meta.name)
        const base = routineChatInstructions({ memoryBlock, skillsBlock: skillsCatalogBlock(skills.catalog), secrets: http ? secrets.list() : null, murals: { catalog: muralCatalog }, mcp: engine.enabledMcpServers.length > 0 })
        const instructions = dynamic ? `${base}\n\n${dynamic.promptBlock}` : base
        const promptChanges = await recordPromptState(input.sessionId, saved.promptState, { instructions, memories: memoryBlock, catalog: dynamic?.promptBlock ?? "", tools: (dynamic ? dynamic.tools : tools).map((tool) => tool.name) })
        return {
            tools,
            overrides,
            lookup: new Map(tools.map((tool) => [tool.name, tool])),
            instructions,
            dynamic,
            mode,
            promptChanges,
            history: history.messages,
            toolContext: { sessionId: input.sessionId, actorId: input.actorId, signal: input.signal, scope: input.scope, secrets, routine: { agentId: String(agent._id), runId: null } },
            notices,
            hooks: {
                // Internas (memória, skills) nunca pedem confirmação; as demais seguem o switch do agente (D4).
                shouldConfirm: (tool) => !internalNames.has(tool.name) && confirmIrreversible && needsConfirmation(tool, overrides),
                authorize: async (tool) => {
                    if (!internalNames.has(tool.name)) await assertRoutineChatToolAllowed(agentId, tool.name, tool.mcpServerId)
                },
            },
            providerSession: `opex-routine-chat-${input.sessionId}`,
            title: routineAgentTitle(agent.name),
            timeout: { ms: ROUTINE_CHAT_TURN_TIMEOUT_MS, message: ROUTINE_CHAT_TURN_TIMEOUT_MESSAGE, graceMs: ROUTINE_CHAT_STOP_GRACE_MS },
            close: async () => {
                await mcp?.close()
            },
        }
    } catch (error) {
        await mcp?.close().catch(() => undefined)
        throw error
    }
}
