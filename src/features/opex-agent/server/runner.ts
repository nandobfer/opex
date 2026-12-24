import { isLoopFinished, streamText, type ModelMessage } from "ai"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { recordAiConsumption } from "@nandobfer/integracoes/modules/integrations/ia/ai/consumption"
import { describeAiError, prepareModel, samplingOptions, type PreparedModel } from "@nandobfer/integracoes/modules/integrations/ia/ai/stream"
import { getLocalUser } from "@/lib/local-user"
import { loggerFor } from "@/lib/logger"
import { DEFAULT_OPEX_CLIENT_INSTRUCTIONS, OPEX_CLIENT_CONSUMPTION_ORIGIN, OPEX_CLIENT_JOBS_INSTRUCTION, OPEX_CLIENT_WATCH_INSTRUCTION, OPEX_CONSUMPTION_ORIGIN, OPEX_WATCH_INSTRUCTION, type OpexProviderId } from "../constants"
import { redactToolCalls, settleMemorySnapshot } from "../history"
import { closeRunningTools, dropPendingSteers, partsText } from "../live-message"
import type { OpexAgentSettings } from "../schemas"
import type { OpexTool, OpexToolContext } from "./tools/define"
import type { OpexMessageDto, OpexMessageStatus, OpexPart, OpexSessionStatus, OpexUsageDto } from "../types"
import { refreshConfirmations, requestConfirmation } from "./confirmations"
import { beginTurn, endTurn, enqueueFollowUp, isTurnActive, liveMessageOf, markTurnStarting, publishLine, setSteerSink, takeFollowUp, abortTurn, withSessionLock, type OpexFollowUp } from "./hub"
import { OpexMessage, OpexSession, type IOpexFileRef, type IOpexMessage, type IOpexSession, type OpexTurnToolStats } from "@/lib/db/models/Opex"
import { claimOpexFiles } from "./files"
import { createModelSteering, type ModelSteering, type SteeredStep } from "./model-steering"
import { acceptSteer, confirmReservedSteers, findSentMessage, isPermanentOpeningError, isTransientOpeningFailure, loadWaitingSteers, markSteerDelivered, markSteersFailed, reserveSteers, settleDeliveredSteers, settleReservedSteers, userModelContent, userTextWithFiles, type ChatMessageInput, type SteerDoc, type SteerOpening } from "./steer"
import { addStepCost, type AiStepCost } from "@nandobfer/integracoes/modules/integrations/ia/ai/provider-cost"
import type { TokenDetails } from "@nandobfer/integracoes/modules/integrations/ia/ai/pricing/types"
import { tokenDetailsOf, tokensFromUsage } from "@nandobfer/integracoes/modules/integrations/ia/ai/pricing/usage"
import { loadSession, loadSessionRaw, opexDb, publishSessionUpdated, toMessageDto } from "./sessions"
import { loadOpexSettings, opexAvailability } from "./settings"
import { refreshSessionTitle, refreshSessionTitleWith, type TitleTurn } from "./titler"
import { ROUTINE_CHAT_CONSUMPTION_ORIGIN, ROUTINE_CHAT_TITLE_CONSUMPTION_ORIGIN } from "@/features/routine-agents/chat"
import { memoriesSection, memoryCacheNotice } from "@/features/ai/memories-prompt"
import { selfMemoryInstructions } from "@/features/ai/self-memory"
import type { MemoryTurn } from "@/features/ai/agents"
import { buildToolRuntime, redactToolInput, stringifyForDisplay, type ToolRuntimeHooks } from "./tool-runtime"
import { assertClientOpexEnabled, assertClientToolAllowed, enabledClientToolNamesFor } from "./client-config"
import { clientActorFor } from "@/features/auth/server/context"
import { enabledClientOpexServerTools, findOpexClientServerTool } from "./client-tools/registry"
import { OWNER_SCOPE, actorIdOf, agentOf, sessionScopeOf, type OpexServerScope } from "./scope"
import { loadTurnHistory, recordPromptState, type loadSessionHistory } from "./turn-history"
import { createOpexDynamicTurn, OPEX_CORE_GROUPS, proxyErrorText, realToolCall, redactCallInput, type OpexDynamicTurn } from "./dynamic-tools"
import { DEFAULT_OPEX_TOOL_LOADING, OPEX_TOOL_EXECUTE, type OpexToolLoading } from "../dynamic-tools"
import { createStepRecorder, toolStatsLog, type promptChanges } from "./turn-metrics"
import { cachedInstructions, markLastMessageForCache, usesExplicitPromptCache } from "@nandobfer/integracoes/modules/integrations/ia/ai/prompt-cache"
import { enabledOpexTools, findOpexTool } from "./tools/registry"
import { skillsCatalogBlock, type OpexSkillCatalogItem } from "../skills"
import { MCP_APPROVAL_GUIDANCE, portalOptions } from "../mcp-approval"

const log = loggerFor({ module: "opex-agent" })
const INTERRUPTED = "Interrompido pelo usuário"

/**
 * Estável entre os turnos: o raciocínio assinado e o cache do provedor dependem do prompt de sistema.
 * No portal, a dica de jobs só entra com o grupo "Jobs agendados" ligado para o cliente. A dica de
 * observação de eventos (OPE-194) só entra com o grupo "Observação de eventos" ligado no turno. A regra das
 * aprovações dos MCPs (OPE-259) só entra quando o turno tem ferramentas de MCP.
 */
export function instructionsFor(
    settings: OpexAgentSettings,
    scope: OpexServerScope,
    memories = "",
    options: { jobs?: boolean; watches?: boolean; mcp?: boolean; selfMemory?: boolean; memoryRead?: boolean; counts?: { titles: number; overflow: number } | null; skills?: readonly OpexSkillCatalogItem[] } = {},
): string {
    const read = options.memoryRead ?? false
    const write = options.selfMemory ?? false
    const self = read || write ? selfMemoryInstructions("opex", memoryTurnOf(scope), { counts: options.counts, read, write }) : ""
    if (scope.kind === "owner") {
        const skills = skillsCatalogBlock(options.skills ?? [])
        const instructions = [settings.instructions, ...(options.watches ? [OPEX_WATCH_INSTRUCTION] : []), ...(options.mcp ? [MCP_APPROVAL_GUIDANCE] : [])].join("\n")
        return [instructions, "", `Dono do app: ${getLocalUser().name}. A data e a hora de cada turno vêm ao fim da mensagem do usuário.`, memoriesSection(memories), ...(self ? [self] : []), ...(skills ? [skills] : [])].join("\n")
    }
    const role = scope.actor.isAdmin ? "administrador do cliente" : "usuário do cliente"
    return [
        [DEFAULT_OPEX_CLIENT_INSTRUCTIONS, ...(options.jobs ? [OPEX_CLIENT_JOBS_INSTRUCTION] : []), ...(options.watches ? [OPEX_CLIENT_WATCH_INSTRUCTION] : []), ...(options.mcp ? [MCP_APPROVAL_GUIDANCE] : [])].join("\n"),
        "",
        `Cliente em escopo: ${scope.actor.client.name}. Usuário: ${scope.actor.displayName} (${role}).`,
        "A data e a hora de cada turno vêm ao fim da mensagem do usuário.",
        memoriesSection(memories),
        ...(self ? [self] : []),
    ].join("\n")
}

/** Turno das memórias: dono ou o cliente do portal. */
export function memoryTurnOf(scope: OpexServerScope): MemoryTurn {
    return scope.kind === "client" ? { kind: "client", clientId: String(scope.actor.client._id) } : { kind: "owner" }
}

/**
 * Memórias do turno (contexto do Engramind, com o foco na mensagem do usuário) e as ferramentas
 * "Memória própria": as de leitura sempre (faixa de títulos acionável); as de gravação só ligadas.
 */
async function memoriesForTurn(
    scope: OpexServerScope,
    sessionId: string,
    turnKey: string,
    actorId: string,
    disabledTools: readonly string[] = [],
    userText = "",
    frozen: FrozenMemories | null = null,
): Promise<{ block: string; notice: string | null; selfTools: OpexTool[]; write: boolean; read: boolean; counts: { titles: number; overflow: number } | null; ok: boolean }> {
    const turn = memoryTurnOf(scope)
    const [{ agentMemoryContext }, { selfMemoryEnabled }, { buildMemoryFocus }] = await Promise.all([
        import("@/features/ai/server/agent-memory-context"),
        import("@/features/ai/server/self-memory/settings"),
        import("@/features/ai/memory-focus"),
    ])
    // Memórias congeladas na sessão (OPE-267, D9d): o bloco só é relido (com o foco da mensagem) quando não há cópia válida.
    const context = frozen
        ? { block: frozen.block, source: "live" as const, counts: frozen.counts ?? { titles: 0, overflow: 0 }, frozen: true }
        : { ...(await agentMemoryContext("opex", turn, { focus: buildMemoryFocus("opex", { kind: "message", text: userText }) })), frozen: false }
    const write = await selfMemoryEnabled("opex")
    const { selfMemoryTools } = await import("@/features/ai/server/self-memory/tools")
    const label = scope.kind === "client" ? `Agente Opex · ${scope.actor.client.name}` : "Agente Opex"
    // Desligadas pelo dono (Ferramentas do Agente Opex) ficam de fora; a confirmação segue os ajustes do dono.
    const disabled = new Set(scope.kind === "owner" ? disabledTools : [])
    const selfTools = selfMemoryTools({ consumer: "opex", turn, label, turnKey, actorId, auditContext: { sessao: sessionId } }, undefined, { write }).filter((tool) => !disabled.has(tool.name))
    const read = selfTools.some((tool) => tool.name === "get_hints")
    const counts = frozen ? frozen.counts : context.source === "none" ? null : { titles: context.counts.titles, overflow: context.counts.overflow }
    const notice = context.frozen ? null : memoryCacheNotice(context as Parameters<typeof memoryCacheNotice>[0])
    return { block: context.block, notice, selfTools, write: write && selfTools.some((tool) => tool.name === "remember"), read, counts, ok: context.source === "live" }
}

interface FrozenMemories {
    block: string
    counts: { titles: number; overflow: number } | null
}

/** Ferramentas e política do turno, conforme o escopo. */
async function toolsForTurn(scope: OpexServerScope, settings: OpexAgentSettings): Promise<{ tools: OpexTool[]; overrides: Record<string, boolean> }> {
    if (scope.kind === "owner") return { tools: enabledOpexTools(settings.disabledTools, new Set(scope.previewPlugins ?? [])), overrides: settings.confirmationOverrides }
    await assertClientOpexEnabled(scope.actor)
    const { names } = await enabledClientToolNamesFor(scope.actor)
    // Portal: catálogo próprio (nomes podem coincidir com os do dono), confirmação pelo padrão do risco.
    return { tools: enabledClientOpexServerTools(names, scope.actor.isAdmin), overrides: {} }
}

/** Ferramentas de MCP do turno (pelo nome no modelo). */
type TurnToolMap = ReadonlyMap<string, OpexTool>

function findTool(scope: OpexServerScope, name: string, extra?: TurnToolMap): OpexTool | undefined {
    return (scope.kind === "owner" ? findOpexTool(name, new Set(scope.previewPlugins ?? [])) : findOpexClientServerTool(name)) ?? extra?.get(name)
}

/** Entrada sem segredos; na proxy (OPE-267, D7), a `entrada` passa pelo `redact` da ferramenta real. */
const redactInput = (scope: OpexServerScope, toolName: string, input: unknown, extra?: TurnToolMap) => redactCallInput(toolName, input, (name) => findTool(scope, name, extra), redactToolInput)

/** A lib tipa os `providerOptions` como `Record<string, unknown>`; o conteúdo (`cacheControl`) é JSON. */
type StreamInstructions = Parameters<typeof streamText>[0]["instructions"]

const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)

const sessionBusy = () => new DomainError(409, "O agente ainda está respondendo nesta sessão: aguarde ou pare a resposta", "OPEX_SESSION_BUSY")
const isBusy = (error: unknown) => error instanceof DomainError && error.code === "OPEX_SESSION_BUSY"

/**
 * Reserva a sessão para um turno (atômico: um turno por sessão), grava a mensagem do usuário e
 * dispara o turno em segundo plano — fechar o chat não interrompe.
 */
async function startTurn(sessionId: string, followUp: OpexFollowUp, actorId: string, scope: OpexServerScope = OWNER_SCOPE): Promise<OpexMessageDto> {
    return withSessionLock(sessionId, () => startTurnLocked(sessionId, followUp, actorId, scope))
}

/**
 * `startTurn` com a sessão já travada. As mensagens enviadas durante uma execução e ainda sem resposta (OPE-280) entram
 * antes da mensagem nova, na ordem do envio, e são respondidas no mesmo turno.
 */
async function startTurnLocked(sessionId: string, followUp: OpexFollowUp, actorId: string, scope: OpexServerScope, clientId?: string): Promise<OpexMessageDto> {
    const { settings, model } = await turnSetup(followUp.fileIds ?? [], scope)
    await loadSession(sessionId, scope)
    const now = new Date()
    const started = markTurnStarting(sessionId)
    try {
        const claimed = await OpexSession.findOneAndUpdate(
            { _id: sessionId, status: { $ne: "running" } },
            { $set: { status: "running", lastError: null, lastMessageAt: now }, $inc: { nextSeq: 2, messageCount: 2 } },
            { new: false },
        ).lean()
        if (!claimed || isTurnActive(sessionId)) {
            if (claimed) await OpexSession.updateOne({ _id: sessionId }, { $inc: { nextSeq: -2, messageCount: -2 } })
            throw sessionBusy()
        }
        const userId = new Types.ObjectId()
        let files: IOpexFileRef[]
        let waiting: SteerDoc[]
        try {
            waiting = await loadWaitingSteers(sessionId, { failed: followUp.kind === "message" })
            files = await claimOpexFiles(sessionId, userId, followUp.fileIds ?? [], settings.files)
        } catch (error) {
            await OpexSession.updateOne({ _id: sessionId }, { $set: { status: claimed.status, lastError: claimed.lastError }, $inc: { nextSeq: -2, messageCount: -2 } })
            throw error
        }
        const assistantId = new Types.ObjectId()
        const controller = new AbortController()
        beginTurn(
            sessionId,
            assistantId.toString(),
            controller,
            waiting.map((doc) => doc._id.toString()),
        )

        const text = followUp.display ?? followUp.text
        const userDoc = await OpexMessage.create({
            _id: userId,
            sessionId: new Types.ObjectId(sessionId),
            seq: claimed.nextSeq,
            role: "user",
            kind: followUp.kind,
            ...(followUp.job ? { job: followUp.job } : {}),
            ...(followUp.watch ? { watch: followUp.watch } : {}),
            text,
            files,
            parts: [],
            modelMessages: JSON.stringify([{ role: "user", content: userModelContent(followUp.text, files) }]),
            status: "complete",
            ...(clientId ? { clientId } : {}),
        })
        await reserveSteers(waiting, assistantId.toString())
        // Observações: a mensagem fica anotada nelas, que continuam "delivering" até o turno gravar a resposta.
        const watch = followUp.watch ? { ids: followUp.watch.ids, messageId: userId.toString() } : null
        if (watch) await recordWatchDelivery(watch)
        await publishSessionUpdated(sessionId)
        const userText = [...waiting.map((doc) => userTextWithFiles(doc.text, doc.files ?? [])), userTextWithFiles(text, files)].join("\n\n")
        void executeTurn({ sessionId, assistantId, seq: claimed.nextSeq + 1, controller, settings, model, actorId, scope, userText, reserved: waiting.length > 0, jobId: followUp.job?.id ?? null, watch })
        return toMessageDto(userDoc.toObject() as IOpexMessage & { _id: Types.ObjectId })
    } finally {
        started()
    }
}

/** Configuração e modelo do turno, com o acesso e a disponibilidade conferidos. */
async function turnSetup(fileIds: readonly string[], scope: OpexServerScope): Promise<{ settings: OpexAgentSettings; model: TurnModel }> {
    if (scope.kind === "client") await assertClientOpexEnabled(scope.actor)
    const settings = (await loadOpexSettings()).settings
    if (agentOf(scope) !== "routine") return { settings, model: await opexTurnModel(settings) }
    // Conversa com um agente rotineiro (OPE-160): disponível pelo agente (ativo, provisionado, motor
    // Opex), com o modelo da configuração atual dele; sem anexos.
    assertRoutineFiles(fileIds, scope)
    const { routineChatTurnModel } = await import("@/features/routine-agents/server/chat/turn")
    return { settings, model: await routineChatTurnModel(scope) }
}

function assertRoutineFiles(fileIds: readonly string[], scope: OpexServerScope): void {
    if (agentOf(scope) === "routine" && fileIds.length) throw new DomainError(400, "A conversa com o agente rotineiro não aceita anexos", "ROUTINE_CHAT_FILES_UNSUPPORTED")
}

/**
 * Turno das mensagens que esperavam (OPE-280): enviadas durante a execução e não entregues até o fim dela. Um turno só,
 * com todas, na ordem do envio. O escopo é reconstruído da sessão gravada, com o acesso revalidado. Se o turno não pode
 * começar, o motivo fica na mensagem; falha de infraestrutura as deixa pendentes para o agendador.
 */
async function startPendingLocked(sessionId: string, previewPlugins?: readonly string[]): Promise<boolean> {
    const waiting = await loadWaitingSteers(sessionId)
    if (!waiting.length || isTurnActive(sessionId)) return false
    const started = markTurnStarting(sessionId)
    try {
        const saved = await sessionScopeOf(await loadSessionRaw(sessionId))
        const scope: OpexServerScope = saved.kind === "owner" && previewPlugins?.length ? { ...saved, previewPlugins: [...previewPlugins] } : saved
        const { settings, model } = await turnSetup([], scope)
        const claimed = await OpexSession.findOneAndUpdate(
            { _id: sessionId, status: { $ne: "running" } },
            { $set: { status: "running", lastError: null, lastMessageAt: new Date() }, $inc: { nextSeq: 1, messageCount: 1 } },
            { new: false },
        ).lean()
        if (!claimed) return false
        const assistantId = new Types.ObjectId()
        const controller = new AbortController()
        await reserveSteers(waiting, assistantId.toString())
        beginTurn(
            sessionId,
            assistantId.toString(),
            controller,
            waiting.map((doc) => doc._id.toString()),
        )
        const userText = waiting.map((doc) => userTextWithFiles(doc.text, doc.files ?? [])).join("\n\n")
        void executeTurn({ sessionId, assistantId, seq: claimed.nextSeq, controller, settings, model, actorId: actorIdOf(scope), scope, userText, reserved: true, jobId: null })
        return true
    } catch (error) {
        log.warn({ err: error, sessionId }, "[opex] não foi possível responder às mensagens que esperavam")
        const passing = await isTransientOpeningFailure(error, async () => {
            const { settings } = await loadOpexSettings()
            return { enabled: settings.enabled, provider: settings.main.provider, model: settings.main.model }
        })
        if (!passing) await markSteersFailed(waiting, error instanceof Error ? error.message : String(error))
        return false
    } finally {
        started()
    }
}

/** Retomada pelo agendador: mensagens que ficaram sem turno (o servidor reiniciou). */
export async function resumePendingSteers(sessionId: string): Promise<boolean> {
    const session = await loadSessionRaw(sessionId)
    if (session.agent === "maddox") {
        const { resumeMaddoxPendingSteers } = await import("@/features/maddox-agent/server/runner")
        return resumeMaddoxPendingSteers(sessionId)
    }
    const started = await withSessionLock(sessionId, () => startPendingLocked(sessionId))
    await publishSessionUpdated(sessionId)
    return started
}

/** Modelo do turno do Agente Opex (dono ou portal), com a disponibilidade conferida. */
async function opexTurnModel(settings: OpexAgentSettings): Promise<TurnModel> {
    const availability = await opexAvailability(settings)
    if (!availability.available) throw new DomainError(409, availability.reason ?? "O Agente Opex não está disponível", "OPEX_UNAVAILABLE")
    return { provider: settings.main.provider!, model: settings.main.model!, variant: settings.main.variant, temperature: settings.main.temperature, maxOutputTokens: settings.main.maxOutputTokens }
}

/**
 * Retoma o turno de uma notificação de sistema cuja mensagem já foi gravada mas cujo turno não terminou (o
 * processo caiu entre gravar e responder): roda o turno com a MESMA mensagem, na posição reservada para a
 * resposta dela, sem gravar outra mensagem. Sessão respondendo: "busy" (a recuperação tenta no tick seguinte).
 */
export async function resumeWatchTurn(sessionId: string, message: { id: string; seq: number; text: string }, ids: string[], scope: OpexServerScope): Promise<"started" | "busy"> {
    await opexDb()
    return withSessionLock(sessionId, () => resumeWatchTurnLocked(sessionId, message, ids, scope))
}

async function resumeWatchTurnLocked(sessionId: string, message: { id: string; seq: number; text: string }, ids: string[], scope: OpexServerScope): Promise<"started" | "busy"> {
    if (isTurnActive(sessionId)) return "busy"
    if (scope.kind === "client") await assertClientOpexEnabled(scope.actor)
    const settings = (await loadOpexSettings()).settings
    const model = await opexTurnModel(settings)
    // Reconcilia a sessão presa em "respondendo" pelo processo que caiu.
    await loadSession(sessionId, scope)
    const claimed = await OpexSession.findOneAndUpdate({ _id: sessionId, status: { $ne: "running" } }, { $set: { status: "running", lastError: null, lastMessageAt: new Date() } }, { new: false }).lean()
    if (!claimed || isTurnActive(sessionId)) return "busy"
    const assistantId = new Types.ObjectId()
    const controller = new AbortController()
    beginTurn(sessionId, assistantId.toString(), controller)
    const watch = { ids, messageId: message.id }
    await recordWatchDelivery(watch)
    await publishSessionUpdated(sessionId)
    void executeTurn({ sessionId, assistantId, seq: message.seq + 1, controller, settings, model, actorId: actorIdOf(scope), scope, userText: message.text, jobId: null, watch })
    return "started"
}

/**
 * Mensagem do usuário: abre um turno ou, com o agente respondendo, entra no turno em andamento na próxima etapa
 * (steer, OPE-280). Repetir o envio com a mesma chave devolve a mensagem já gravada.
 */
export async function sendMessage(sessionId: string, input: ChatMessageInput, actorId: string, scope: OpexServerScope = OWNER_SCOPE): Promise<OpexMessageDto> {
    await opexDb()
    return withSessionLock(sessionId, async () => {
        await loadSession(sessionId, scope)
        const sent = await findSentMessage(sessionId, input.clientId)
        if (sent) return sent
        if (isTurnActive(sessionId)) {
            if (scope.kind === "client") await assertClientOpexEnabled(scope.actor)
            assertRoutineFiles(input.fileIds ?? [], scope)
            return acceptSteer(sessionId, input, (await loadOpexSettings()).settings.files)
        }
        return startTurnLocked(
            sessionId,
            { kind: "message", text: input.text, fileIds: input.fileIds ?? [], ...(scope.kind === "owner" && scope.previewPlugins?.length ? { previewPlugins: [...scope.previewPlugins] } : {}) },
            actorId,
            scope,
            input.clientId,
        )
    })
}

/** Mensagem do sistema (decisão de confirmação): roda já ou depois do turno atual. */
export async function queueFollowUp(sessionId: string, followUp: OpexFollowUp): Promise<void> {
    if (isTurnActive(sessionId)) {
        enqueueFollowUp(sessionId, followUp)
        return
    }
    // Notificação de observações que esperou na fila: entrega de novo pelo serviço, com o escopo e o alcance
    // dos alvos revalidados e o texto remontado (o texto da fila pode estar velho).
    if (followUp.kind === "event" && followUp.watch) {
        try {
            const { redeliverQueuedWatches } = await import("./watches")
            await redeliverQueuedWatches(sessionId, followUp.watch.ids)
        } catch (error) {
            log.error({ err: error, sessionId, watchIds: followUp.watch.ids }, "[opex] falha ao entregar a notificação da fila; nova tentativa no tick")
        }
        return
    }
    const failJob = (reason: string) =>
        Promise.all([
            followUp.job ? settleJobTurn(followUp.job.id, { status: "error", error: reason, pendingConfirmation: false }) : undefined,
            followUp.watch ? settleWatchDelivery(followUp.watch.ids, { failed: reason }) : undefined,
        ]).then(() => undefined)
    // O escopo é reconstruído da sessão gravada (nunca do pedido): o dono continua dono e o usuário
    // do portal tem o vínculo e o papel revalidados antes do turno.
    const session = await loadSessionRaw(sessionId).catch(() => null)
    if (!session) {
        await failJob("A sessão escolhida para o job foi excluída")
        return
    }
    // Sessão do Agente Maddox (ex.: aviso de fim de deploy pedido por ele): o turno roda no OpenCode.
    if (session.agent === "maddox") {
        // Observações são só do Agente Opex (recusadas na criação): nunca acordam uma sessão do Maddox.
        if (followUp.kind === "event") {
            await failJob("A sessão não é do Agente Opex")
            return
        }
        const { queueMaddoxFollowUp } = await import("@/features/maddox-agent/server/runner")
        await queueMaddoxFollowUp(sessionId, followUp)
        return
    }
    const scope = await sessionScopeOf(session).catch((error: unknown) => {
        log.warn({ sessionId, err: error instanceof Error ? error.message : error }, "[opex] escopo da sessão não resolve")
        void failJob(error instanceof Error ? error.message : String(error))
        return null
    })
    if (!scope) return
    // Ferramentas de plugin no canal do turno de origem (prévia ligada no navegador do dono).
    const turnScope: OpexServerScope = scope.kind === "owner" && followUp.previewPlugins?.length ? { ...scope, previewPlugins: followUp.previewPlugins } : scope
    await startTurn(sessionId, followUp, actorIdOf(turnScope), turnScope).catch((error: unknown) => {
        // Outro turno começou enquanto este esperava a vez (ex.: o das mensagens pendentes): volta para a fila.
        if (isBusy(error) && isTurnActive(sessionId)) return enqueueFollowUp(sessionId, followUp)
        log.warn({ sessionId, err: error instanceof Error ? error.message : error }, "[opex] não foi possível continuar após a confirmação")
        void failJob(error instanceof Error ? error.message : String(error))
    })
}

/**
 * Prompt de um job agendado: roda já ou, com a sessão respondendo, entra na fila e roda quando o
 * turno atual terminar. Erros (agente indisponível, sessão inexistente) sobem para o job.
 */
export async function sendJobMessage(sessionId: string, followUp: OpexFollowUp & { job: { id: string; title: string } }, scope: OpexServerScope = OWNER_SCOPE): Promise<"started" | "queued"> {
    await opexDb()
    if (isTurnActive(sessionId)) {
        enqueueFollowUp(sessionId, followUp)
        return "queued"
    }
    try {
        await startTurn(sessionId, followUp, actorIdOf(scope), scope)
        return "started"
    } catch (error) {
        if (!isBusy(error)) throw error
        enqueueFollowUp(sessionId, followUp)
        return "queued"
    }
}

/**
 * Notificação de sistema de observações (OPE-194): roda já ou, com a sessão respondendo, entra na fila e
 * roda quando o turno atual terminar. Erros (agente indisponível, sessão inexistente) sobem para quem entrega.
 */
export async function sendWatchMessage(sessionId: string, followUp: OpexFollowUp & { kind: "event"; watch: { ids: string[]; label: string } }, scope: OpexServerScope = OWNER_SCOPE): Promise<"started" | "queued"> {
    await opexDb()
    if (isTurnActive(sessionId)) {
        enqueueFollowUp(sessionId, followUp)
        return "queued"
    }
    try {
        await startTurn(sessionId, followUp, actorIdOf(scope), scope)
        return "started"
    } catch (error) {
        if (!isBusy(error)) throw error
        enqueueFollowUp(sessionId, followUp)
        return "queued"
    }
}

/**
 * Observações (import tardio: o serviço depende deste runner): a mensagem gravada fica anotada (o turno vai
 * começar), o turno que gravou a resposta as encerra, e a falha ao continuar as devolve para "disparada".
 */
async function recordWatchDelivery(watch: { ids: string[]; messageId: string }): Promise<void> {
    try {
        const { recordWatchMessage } = await import("./watches")
        await recordWatchMessage(watch.ids, watch.messageId)
    } catch (error) {
        log.error({ err: error, watchIds: watch.ids }, "[opex] falha ao anotar a mensagem nas observações")
    }
}

async function settleWatchDelivery(ids: string[], outcome: { messageId: string } | { failed: string }): Promise<void> {
    try {
        const { markWatchesWoken, releaseWatches } = await import("./watches")
        if ("messageId" in outcome) await markWatchesWoken(ids, outcome.messageId)
        else await releaseWatches(ids, outcome.failed)
    } catch (error) {
        log.error({ err: error, watchIds: ids }, "[opex] falha ao registrar a entrega das observações")
    }
}

/** Fim do turno de um job: conclui o job (import tardio: o serviço de jobs depende deste runner). */
async function settleJobTurn(jobId: string, outcome: { status: "complete" | "interrupted" | "error"; error: string | null; pendingConfirmation: boolean }): Promise<void> {
    try {
        const { finishJobTurn } = await import("./jobs")
        await finishJobTurn(jobId, outcome)
    } catch (error) {
        log.error({ err: error, jobId }, "[opex] falha ao concluir o job")
    }
}

export async function interruptSession(sessionId: string, scope: OpexServerScope = OWNER_SCOPE): Promise<void> {
    await loadSession(sessionId, scope)
    if (abortTurn(sessionId, INTERRUPTED)) return
    // Sem turno na memória: ele pode estar começando agora (a trava espera por ele) ou a sessão ficou presa.
    await withSessionLock(sessionId, async () => {
        if (abortTurn(sessionId, INTERRUPTED)) return
        await OpexSession.updateOne({ _id: sessionId, status: "running" }, { $set: { status: "idle" } })
    })
    await publishSessionUpdated(sessionId)
}

/** Modelo do turno: o principal do Agente Opex ou o do agente rotineiro na conversa (OPE-160). */
export interface TurnModel {
    provider: OpexProviderId
    model: string
    variant: string | null
    temperature?: number | null
    maxOutputTokens?: number | null
}

interface TurnArgs {
    sessionId: string
    assistantId: Types.ObjectId
    seq: number
    controller: AbortController
    settings: OpexAgentSettings
    model: TurnModel
    actorId: string
    scope: OpexServerScope
    userText: string
    /** O turno abre com mensagens que esperavam (OPE-280), reservadas até o modelo receber o pedido. */
    reserved?: boolean
    /** Job agendado que disparou o turno. */
    jobId: string | null
    /** Observações que acordaram o agente (OPE-194): encerradas só quando o turno grava a resposta. */
    watch?: { ids: string[]; messageId: string } | null
}

/**
 * Turno montado: o que muda entre o Agente Opex e a conversa com um agente rotineiro (OPE-160). O resto
 * (reserva da sessão, stream, gravação, título, confirmações) é o mesmo.
 */
export interface PreparedChatTurn {
    tools: OpexTool[]
    overrides: Record<string, boolean>
    /** Ferramentas fora do registro do Agente Opex (MCPs, memória, skills), para os rótulos. */
    lookup: TurnToolMap
    instructions: string
    history: Awaited<ReturnType<typeof loadSessionHistory>>
    toolContext: OpexToolContext
    /** Avisos exibidos no início da resposta (ex.: memórias em cache, ferramenta indisponível). */
    notices: string[]
    hooks?: Pick<ToolRuntimeHooks, "authorize" | "shouldConfirm">
    /** Identificador da sessão no provedor (cache do prompt). */
    providerSession: string
    title?: string
    /** Teto técnico do turno: estourou → erro com a mensagem (e o turno fecha mesmo se o motor não parar). */
    timeout?: { ms: number; message: string; graceMs: number }
    /** Ferramentas sob demanda (OPE-267): `null` = todas as ferramentas em toda etapa. */
    dynamic?: OpexDynamicTurn | null
    mode?: OpexToolLoading
    /** O que mudou no prompt desde o turno anterior (D9f). */
    promptChanges?: ReturnType<typeof promptChanges>
    close: () => Promise<void>
}


export interface PrepareTurnInput {
    sessionId: string
    assistantId: string
    scope: OpexServerScope
    actorId: string
    userText: string
    model: TurnModel
    signal: AbortSignal
}

/** Turno do Agente Opex (dono ou portal). */
async function prepareOpexTurn(args: TurnArgs): Promise<PreparedChatTurn> {
    const { sessionId, assistantId, controller, settings, scope, model } = args
    const session = await loadSession(sessionId, scope)
    const mode = settings.toolLoading ?? DEFAULT_OPEX_TOOL_LOADING
    const { tools: appTools, overrides: appOverrides } = await toolsForTurn(scope, settings)
    // MCPs habilitados (no portal, os liberados ao cliente): falha de um MCP vira aviso no contexto. Sob demanda
    // (OPE-267, D8), o pool vem do retrato e a conexão só abre na primeira chamada.
    const mcpModule = await import("./mcp/tools")
    const mcp = mode === "dynamic" ? await mcpModule.loadMcpToolsLazy(scope, controller.signal) : await mcpModule.loadMcpTools(scope, controller.signal)
    try {
        const lookup = new Map(mcp.tools.map((tool) => [tool.name, tool]))
        const history = await loadTurnHistory(sessionId, session.summary, model.provider, model.model, { notices: mcp.notices, signal: controller.signal })
        const saved = await OpexSession.findById(sessionId).select({ memorySnapshot: 1, promptState: 1 }).lean<Pick<IOpexSession, "memorySnapshot" | "promptState">>()
        // Memórias congeladas (D9d): relidas no 1º turno, no corte do histórico ou depois de uma leitura que falhou.
        const snapshot = saved?.memorySnapshot
        const frozen = snapshot?.ok && !history.cutMoved ? { block: snapshot.block, counts: snapshot.counts } : null
        const memory = await memoriesForTurn(scope, sessionId, `opex:${sessionId}:${assistantId.toString()}`, args.actorId, settings.disabledTools, args.userText, frozen)
        if (!frozen) {
            // Leitura que falhou não apaga o último bloco válido da sessão: ele segue no prompt e a leitura é refeita no próximo turno.
            const settled = settleMemorySnapshot(snapshot, memory)
            memory.block = settled.block
            memory.counts = settled.counts
            await OpexSession.updateOne({ _id: sessionId }, { $set: { memorySnapshot: settled.save } }, { timestamps: false })
        }
        const selfNames = new Set(memory.selfTools.map((tool) => tool.name))
        // Skills (OPE-153): só o Agente Opex do dono, com as ligadas no início do turno (portal e Maddox fora).
        const skills = scope.kind === "owner" ? await (await import("./skills/turn")).ownerSkillsForTurn() : { catalog: [], tools: [] }
        const appNames = new Set([...appTools.map((tool) => tool.name), ...selfNames])
        const tools = [...appTools, ...memory.selfTools, ...skills.tools.filter((tool) => !appNames.has(tool.name)), ...mcp.tools.filter((tool) => !appNames.has(tool.name))]
        const overrides = { ...mcp.overrides, ...appOverrides }
        // O escopo é mutável: a revalidação antes de cada ferramenta troca o ator pelo atual (papel
        // pode ter mudado no meio do turno). As ferramentas leem sempre `context.scope`.
        const toolContext: OpexToolContext = { sessionId, actorId: args.actorId, signal: controller.signal, scope }
        for (const tool of [...memory.selfTools, ...skills.tools]) lookup.set(tool.name, tool)
        const hooks: PreparedChatTurn["hooks"] =
            scope.kind === "client"
                ? {
                      authorize: async (tool: OpexTool) => {
                          const current = toolContext.scope
                          if (!current || current.kind !== "client") return
                          // Memória própria: não é ferramenta do catálogo do portal; só revalida o acesso do usuário.
                          if (selfNames.has(tool.name)) {
                              const fresh = await clientActorFor(current.actor.userId, String(current.actor.client._id))
                              await assertClientOpexEnabled(fresh)
                              toolContext.scope = { kind: "client", actor: fresh }
                              return
                          }
                          const actor = await assertClientToolAllowed(tool.name, current.actor, tool.mcpServerId)
                          toolContext.scope = { kind: "client", actor }
                      },
                  }
                : undefined
        // Sob demanda (D2): núcleo (contexto, documentação, arquivos, memória própria e skills) + busca e proxy; o resto
        // fica no pool da proxy, já filtrado pela política do turno.
        const dynamic =
            mode === "dynamic"
                ? createOpexDynamicTurn({
                      core: [...appTools.filter((tool) => OPEX_CORE_GROUPS.has(tool.group)), ...memory.selfTools, ...skills.tools.filter((tool) => !appNames.has(tool.name))],
                      pool: tools,
                      servers: mcp.servers ?? [],
                      ...("loadSchema" in mcp ? { loadSchema: (mcp as { loadSchema: (tool: OpexTool) => Promise<Record<string, unknown> | null> }).loadSchema } : {}),
                      ...(hooks?.authorize ? { authorize: hooks.authorize } : {}),
                  })
                : null
        const base = instructionsFor(settings, scope, memory.block, { jobs: tools.some((tool) => tool.group === "jobs"), watches: tools.some((tool) => tool.group === "watches"), mcp: mcp.tools.length > 0, selfMemory: memory.write, memoryRead: memory.read, counts: memory.counts, skills: skills.catalog })
        const instructions = dynamic ? `${base}\n\n${dynamic.promptBlock}` : base
        const sent = dynamic ? dynamic.tools : tools
        const prompt = await recordPromptState(sessionId, saved?.promptState ?? null, { instructions, memories: memory.block, catalog: dynamic?.promptBlock ?? "", tools: sent.map((tool) => tool.name) })
        return {
            tools,
            overrides,
            lookup,
            instructions,
            history: history.messages,
            toolContext,
            notices: memory.notice ? [memory.notice] : [],
            hooks,
            providerSession: `opex-agent-${sessionId}`,
            dynamic,
            mode,
            promptChanges: prompt,
            close: () => mcp.close(),
        }
    } catch (error) {
        await mcp.close().catch(() => undefined)
        throw error
    }
}

/**
 * Espera o turno; com o teto técnico estourado (a resposta já foi abortada), se o motor não parar na
 * folga (provedor ou ferramenta que ignoram o sinal), segue mesmo assim para fechar o turno.
 */
function untilSettled(work: Promise<void>, signal: AbortSignal, graceMs: () => number | null): Promise<void> {
    let grace: ReturnType<typeof setTimeout> | null = null
    let onAbort: (() => void) | null = null
    const stopped = new Promise<void>((resolve) => {
        onAbort = () => {
            const ms = graceMs()
            if (ms !== null) grace = setTimeout(resolve, ms)
        }
        if (signal.aborted) onAbort()
        else signal.addEventListener("abort", onAbort, { once: true })
    })
    return Promise.race([work, stopped]).finally(() => {
        if (grace) clearTimeout(grace)
        if (onAbort) signal.removeEventListener("abort", onAbort)
    })
}

type StepEnd = SteeredStep & { finishReason?: string }

/** Partes do stream que só existem depois que o modelo recebeu o pedido da etapa. */
const MODEL_OUTPUT_PARTS: ReadonlySet<string> = new Set(["text-start", "text-delta", "reasoning-start", "reasoning-delta", "tool-input-start", "tool-call", "source", "file"])

async function executeTurn(args: TurnArgs): Promise<void> {
    const { sessionId, assistantId, controller, scope, model } = args
    const startedAt = Date.now()
    let prepared: PreparedModel | null = null
    let turn: PreparedChatTurn | null = null
    let errorMessage: string | null = null
    let aborted = false
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let usage: OpexUsageDto | null = null
    let tokenDetails: TokenDetails | null = null
    let cost: AiStepCost | null = null
    let responseMessages: unknown[] | null = null
    const toolNames: string[] = []
    let lookup: TurnToolMap | undefined
    const recorder = createStepRecorder()
    let toolStats: OpexTurnToolStats | null = null
    // Mensagens enviadas durante a execução (OPE-280): entram entre as etapas do modelo.
    let steering: ModelSteering | null = null
    let settled = false
    // Histórico das etapas concluídas: vale também quando o turno é interrompido ou falha no meio de outra etapa.
    const steps: StepEnd[] = []
    // As mensagens que abriram o turno só saem da espera quando o modelo recebe o pedido.
    let accepted = false
    const denied: { reason: string | null; revoked: boolean } = { reason: null, revoked: false }
    // Falha que se repete igual a cada tentativa (credencial, modelo, pedido inválido).
    let permanent = false
    let closedSteps = 0
    let openText = ""
    let openTools: string[] = []
    // Na proxy, o card, o rótulo e o grupo são os da ferramenta REAL (D7).
    const realTool = (toolName: string, input: unknown) => {
        const call = realToolCall(toolName, input, (name) => findTool(scope, name, lookup))
        return { name: call.name, tool: call.tool, input: call.input }
    }

    let executed: Parameters<typeof proxyErrorText>[2] | null = null
    const redact = (messages: readonly unknown[]) => redactToolCalls(messages, (name, input) => redactInput(scope, name, input, lookup), (name, id) => (executed ? proxyErrorText(name, id, executed) : null))

    const work = async () => {
        const steer = createModelSteering(model.provider, model.model, controller.signal)
        steering = steer
        setSteerSink(sessionId, controller, steer.sink)
        turn =
            agentOf(scope) === "routine"
                ? await (await import("@/features/routine-agents/server/chat/turn")).prepareRoutineChatTurn({ sessionId, assistantId: assistantId.toString(), scope, actorId: args.actorId, userText: args.userText, model, signal: controller.signal })
                : await prepareOpexTurn(args)
        const current = turn
        lookup = current.lookup
        if (current.timeout) {
            const { ms, message } = current.timeout
            timer = setTimeout(() => {
                timedOut = true
                errorMessage = message
                controller.abort(new Error(message))
            }, ms)
        }
        for (const notice of current.notices) publishLine(sessionId, { type: "text-delta", text: `> ${notice}\n\n` })
        const runtime = buildToolRuntime(current.tools, current.toolContext, current.overrides, {
            requestConfirmation: (tool, input, toolCallId, approval) =>
                requestConfirmation(
                    sessionId,
                    assistantId.toString(),
                    tool,
                    input,
                    toolCallId,
                    scope.kind === "owner" ? (scope.previewPlugins ?? []) : [],
                    // Portal (D2): as opções persistentes do servidor ficam só para o dono.
                    approval && scope.kind === "client" ? { ...approval, options: portalOptions(approval.options) } : approval,
                ),
            ...(current.hooks ?? {}),
        }, current.dynamic ?? null)
        executed = runtime.executed
        prepared = await prepareModel({ provider: model.provider, model: model.model, variant: model.variant, session: current.providerSession, ...(current.title ? { title: current.title } : {}), signal: controller.signal })
        const meteredModel = prepared
        const cached = usesExplicitPromptCache(model.provider)
        // Portal: o acesso é conferido no ponto em que a mensagem entra no pedido ao modelo, não só no envio (OPE-280).
        const prepareStep = async ({ messages, experimental_steeringMessages: steered }: { messages: ModelMessage[]; experimental_steeringMessages?: readonly unknown[] }) => {
            // Na primeira etapa, as mensagens que esperavam vêm no histórico, e os anexos delas já foram baixados.
            if ((steered?.length || (args.reserved && !accepted)) && scope.kind === "client") {
                try {
                    await assertClientOpexEnabled(await clientActorFor(scope.actor.userId, String(scope.actor.client._id)))
                } catch (error) {
                    denied.revoked = error instanceof DomainError
                    denied.reason = error instanceof DomainError ? error.message : "Não foi possível conferir o acesso ao agente"
                    throw error
                }
            }
            return cached ? { messages: markLastMessageForCache(model.provider, messages) } : {}
        }
        /** Primeira saída do modelo na etapa: ele recebeu o pedido, com as mensagens que entraram nela. */
        const received = async () => {
            if (!accepted) {
                accepted = true
                await confirmReservedSteers(sessionId, assistantId.toString())
            }
            for (const id of steer.confirm()) await markSteerDelivered(sessionId, id)
        }
        const result = streamText({
            model: prepared.model,
            // Cache de prompt da Anthropic (D11): marcação no fim das instruções e na última mensagem de cada etapa.
            instructions: cachedInstructions(model.provider, current.instructions) as StreamInstructions,
            messages: current.history,
            tools: runtime.tools,
            ...(cached || scope.kind === "client" ? { prepareStep } : {}),
            onStepEnd: (step: StepEnd) => void steps.push(step),
            stopWhen: isLoopFinished(),
            experimental_steering: steer.steering,
            abortSignal: controller.signal,
            providerOptions: prepared.providerOptions,
            ...(prepared.reasoning ? { reasoning: prepared.reasoning } : {}),
            ...samplingOptions({ provider: model.provider, variant: model.variant, temperature: model.temperature, maxOutputTokens: model.maxOutputTokens }),
        })
        for await (const part of result.fullStream) {
            // Turno já encerrado pelo teto técnico: o motor que insiste não escreve no turno seguinte.
            if (settled) break
            if (part.type !== "start-step" && part.type !== "finish-step" && part.type !== "start" && part.type !== "steering-message") recorder.chunk()
            if (MODEL_OUTPUT_PARTS.has(part.type) || ((part.type === "finish-step" || part.type === "finish") && part.finishReason !== "error")) await received()
            switch (part.type) {
                case "steering-message":
                    steer.taken(part.id, part.stepNumber)
                    break
                case "start-step":
                    recorder.start()
                    break
                case "text-delta":
                    if (part.text) {
                        recorder.text()
                        openText += part.text
                        publishLine(sessionId, { type: "text-delta", text: part.text })
                    }
                    break
                case "reasoning-delta":
                    publishLine(sessionId, { type: "reasoning-delta", text: part.text ?? "" })
                    break
                case "tool-input-start": {
                    // A proxy só revela a ferramenta real quando a entrada chega: o card nasce no `tool-call`, com o nome real.
                    if (part.toolName === OPEX_TOOL_EXECUTE) break
                    const tool = findTool(scope, part.toolName, lookup)
                    publishLine(sessionId, { type: "tool-start", id: part.id, name: part.toolName, group: tool?.group ?? null, label: tool?.label ?? part.toolName })
                    break
                }
                case "tool-call": {
                    const { name, tool, input } = realTool(part.toolName, part.input)
                    toolNames.push(tool?.label ?? name)
                    openTools.push(tool?.label ?? name)
                    publishLine(sessionId, { type: "tool-start", id: part.toolCallId, name, group: tool?.group ?? null, label: tool?.label ?? name })
                    // Proxy (pelo nome externo): sem destino resolvido (envelope sem `nome` válido ou nome fora do turno), a
                    // entrada não tem como ser conferida e não aparece; com destino, a entrada não passou pelo esquema real:
                    // máscara estrita (entrada que não valida não sai).
                    const proxied = part.toolName === OPEX_TOOL_EXECUTE
                    const hidden = proxied && (name === part.toolName || !tool)
                    publishLine(sessionId, { type: "tool-input", id: part.toolCallId, input: stringifyForDisplay(hidden ? {} : redactToolInput(tool, input, { strict: proxied })) })
                    break
                }
                case "tool-result": {
                    const confirmation = runtime.confirmations.get(part.toolCallId) ?? null
                    publishLine(sessionId, {
                        type: "tool-end",
                        id: part.toolCallId,
                        state: "done",
                        output: confirmation ? null : stringifyForDisplay(part.output),
                        error: null,
                        confirmation,
                        durationMs: runtime.durations.get(part.toolCallId) ?? null,
                        files: runtime.files.get(part.toolCallId) ?? null,
                    })
                    break
                }
                case "tool-error":
                    publishLine(sessionId, {
                        type: "tool-end",
                        id: part.toolCallId,
                        state: "error",
                        output: null,
                        // O erro de validação do envelope da proxy repete a entrada recebida: só ele vira texto fixo.
                        error: proxyErrorText(part.toolName, part.toolCallId, runtime.executed, part.error) ?? (part.error instanceof Error ? part.error.message : String(part.error)),
                        confirmation: null,
                        durationMs: runtime.durations.get(part.toolCallId) ?? null,
                    })
                    break
                case "finish-step":
                    recorder.finish(part.usage)
                    cost = addStepCost(cost, meteredModel.takeStepCost(part.providerMetadata))
                    if (part.finishReason === "error") break
                    closedSteps += 1
                    openText = ""
                    openTools = []
                    break
                case "error":
                    errorMessage = denied.reason ?? describeAiError(part.error, model.provider, model.model)
                    permanent = isPermanentOpeningError(part.error)
                    break
                case "abort":
                    aborted = true
                    break
                case "finish":
                    usage = { inputTokens: numberOrNull(part.totalUsage.inputTokens), outputTokens: numberOrNull(part.totalUsage.outputTokens), totalTokens: numberOrNull(part.totalUsage.totalTokens) }
                    tokenDetails = tokenDetailsOf(tokensFromUsage(part.totalUsage))
                    if (part.finishReason === "error" && !errorMessage) errorMessage = "O modelo terminou com erro"
                    break
            }
        }
        // As mensagens entregues no turno não vêm em `responseMessages`: o histórico é remontado etapa por etapa.
        if (!aborted && !errorMessage) responseMessages = redact(steer.hasDelivered() ? steer.weave(await result.steps) : await result.responseMessages)
    }
    /** Turno sem fim normal: as etapas concluídas, com as mensagens entregues em cada uma, e as da etapa que não terminou. */
    const partialOf = (): PartialReply => {
        const steer = steering as ModelSteering | null
        const closed = steps.slice(0, closedSteps)
        const messages = steer ? [...steer.weave(closed), ...steer.after(closed.length)] : []
        return { messages: redact(messages), open: closed.length ? { text: openText.trim(), tools: openTools } : null }
    }
    const statsOf = (): OpexTurnToolStats | null => {
        const current = turn as PreparedChatTurn | null
        if (!current) return null
        const dynamic = current.dynamic?.stats() ?? { buscas: 0, execucoes: 0, execucoesInvalidas: 0 }
        const changes = current.promptChanges ?? { ferramentasMudaram: false, instrucoesMudaram: false, motivosMudanca: [] }
        return { mode: current.mode ?? "full", tools: current.dynamic ? current.dynamic.tools.length : current.tools.length, ...dynamic, ...changes, steps: recorder.steps() }
    }

    try {
        // Só a conversa com um rotineiro tem teto técnico; no teto, a folga fecha o turno mesmo com o motor parado.
        await untilSettled(work(), controller.signal, () => (turn as PreparedChatTurn | null)?.timeout?.graceMs ?? null)
    } catch (error) {
        if (controller.signal.aborted) aborted = true
        else {
            errorMessage = describeAiError(error, model.provider, model.model)
            permanent = isPermanentOpeningError(error)
            log.warn({ sessionId, provider: model.provider, model: model.model, err: errorMessage }, "[opex] falha no turno")
        }
    } finally {
        settled = true
        if (timer) clearTimeout(timer)
        await (prepared as PreparedModel | null)?.dispose().catch(() => undefined)
        await (turn as PreparedChatTurn | null)?.close().catch(() => undefined)
    }
    // Teto técnico: o turno vira erro com o motivo (não "interrompido pelo usuário").
    if (timedOut) aborted = false
    toolStats = statsOf()
    if (toolStats) log.info({ sessionId, provider: model.provider, model: model.model, ...toolStatsLog(toolStats) }, "[opex] métricas do turno")

    await finishTurn(args, { startedAt, errorMessage, aborted, usage, tokenDetails, cost, responseMessages, partial: partialOf(), toolNames, toolStats, opening: { accepted, stopped: aborted, denied: denied.revoked ? denied.reason : null, permanent }, apiKeyId: (prepared as PreparedModel | null)?.apiKeyId ?? null })
}

/** Título da conversa com um rotineiro: o subagente de título do Agente Opex; sem modelo dele, o do agente. */
async function refreshRoutineChatTitle(sessionId: string, settings: OpexAgentSettings, model: TurnModel, turn: TitleTurn): Promise<void> {
    const title = settings.title.provider && settings.title.model ? settings.title : { provider: model.provider, model: model.model, variant: model.variant }
    await refreshSessionTitleWith(sessionId, { provider: title.provider, model: title.model, variant: title.variant, instructions: settings.titleInstructions, origin: ROUTINE_CHAT_TITLE_CONSUMPTION_ORIGIN }, turn)
}

interface PartialReply {
    /** Etapas concluídas e mensagens entregues, na ordem em que o modelo as recebeu. */
    messages: unknown[]
    /** O que a etapa inacabada produziu; `null` = nenhuma etapa terminou (vale o texto inteiro da resposta). */
    open: { text: string; tools: string[] } | null
}

interface TurnOutcome {
    startedAt: number
    errorMessage: string | null
    aborted: boolean
    usage: OpexUsageDto | null
    /** Tokens separados do turno (cache e raciocínio, OPE-205), somados pela SDK; `null` sem `finish`. */
    tokenDetails?: TokenDetails | null
    /** Custo informado pelo provedor no turno (OpenCode Go). */
    cost: AiStepCost | null
    responseMessages: unknown[] | null
    /** Histórico do turno interrompido ou com erro (OPE-280), antes do texto de reserva. */
    partial: PartialReply
    toolNames: string[]
    /** Entrega das mensagens que abriram o turno (OPE-280). */
    opening: Omit<SteerOpening, "error">
    /** Métricas das ferramentas sob demanda e do cache (OPE-267, D10). */
    toolStats?: OpexTurnToolStats | null
    /** Chave de API usada no turno (provedores diretos, OPE-155). */
    apiKeyId: string | null
}

async function finishTurn(args: TurnArgs, outcome: TurnOutcome): Promise<void> {
    const { sessionId, scope } = args
    // Com a sessão travada: nenhuma mensagem é aceita entre gravar a resposta e abrir o turno das que esperavam.
    const { status, error, text, pendingConfirmation } = await withSessionLock(sessionId, async () => {
        const saved = await saveReply(args, outcome)
        // Antes do título (uma chamada de IA): quem escreveu durante a execução não espera por ele. O turno que falhou antes
        // de o modelo receber as mensagens não reabre na hora: a nova tentativa é do agendador.
        if (!saved.retryLater) await startPendingLocked(sessionId, scope.kind === "owner" ? scope.previewPlugins : undefined).catch((startError: unknown) => log.error({ err: startError, sessionId }, "[opex] falha ao abrir o turno das mensagens pendentes; nova tentativa no tick"))
        return saved
    })
    await publishSessionUpdated(sessionId)
    await afterTurn(args, outcome, { status, error, text, pendingConfirmation })
    // Com outro turno já em andamento, a fila é dele.
    if (isTurnActive(sessionId)) return
    const next = takeFollowUp(sessionId)
    if (next) await queueFollowUp(sessionId, next)
}

interface SavedReply {
    status: OpexMessageStatus
    error: string | null
    text: string
    pendingConfirmation: boolean
    /** As mensagens que abriram o turno voltaram a esperar o agendador. */
    retryLater: boolean
}

/** Grava a resposta e encerra o turno na memória. */
async function saveReply(args: TurnArgs, outcome: TurnOutcome): Promise<SavedReply> {
    const { sessionId, assistantId, controller } = args
    const status: OpexMessageStatus = outcome.aborted ? "interrupted" : outcome.errorMessage ? "error" : "complete"
    const error = outcome.aborted ? INTERRUPTED : outcome.errorMessage
    let parts: OpexPart[] = dropPendingSteers(liveMessageOf(sessionId)?.parts ?? [])
    if (status !== "complete") parts = closeRunningTools(parts, error ?? "Turno encerrado")
    const text = partsText(parts)
    let pendingConfirmation = false
    let retryLater = Boolean(args.reserved) && !outcome.opening.accepted
    try {
        parts = await refreshConfirmations(parts)
        await settleDeliveredSteers(parts)
        const open = outcome.partial.open ?? { text, tools: outcome.toolNames }
        const fallback = [
            open.text || "(sem resposta)",
            open.tools.length ? `\n\n[Ferramentas chamadas neste turno: ${open.tools.join(", ")}]` : "",
            status === "interrupted" ? "\n\n[Resposta interrompida pelo usuário.]" : status === "error" ? `\n\n[A resposta falhou: ${error}]` : "",
        ].join("")
        await OpexMessage.create({
            _id: assistantId,
            sessionId: new Types.ObjectId(sessionId),
            seq: args.seq,
            role: "assistant",
            kind: "message",
            text,
            parts,
            modelMessages: JSON.stringify(outcome.responseMessages ?? [...outcome.partial.messages, { role: "assistant", content: fallback }]),
            status,
            error,
            usage: outcome.usage,
            durationMs: Date.now() - outcome.startedAt,
            model: `${args.model.provider}/${args.model.model}`,
            ...(outcome.toolStats ? { toolStats: outcome.toolStats } : {}),
        })
        retryLater = await settleReservedSteers(sessionId, assistantId.toString(), { ...outcome.opening, error })
        const pending = parts.some((part) => part.type === "tool" && part.confirmation?.status === "pending")
        pendingConfirmation = pending
        const sessionStatus: OpexSessionStatus = status === "error" ? "error" : pending ? "awaiting_confirmation" : "idle"
        await OpexSession.updateOne({ _id: sessionId }, { $set: { status: sessionStatus, lastError: status === "error" ? error : null, lastMessageAt: new Date() } })
    } catch (persistError) {
        log.error({ err: persistError, sessionId }, "[opex] falha ao gravar o turno")
        await OpexSession.updateOne({ _id: sessionId }, { $set: { status: "error", lastError: "Não foi possível gravar a resposta" } }).catch(() => undefined)
    }
    endTurn(sessionId, controller, { type: "turn-end", messageId: assistantId.toString(), status, error })
    return { status, error, text, pendingConfirmation, retryLater }
}

/** Depois da resposta: job, observações, consumo e título. */
async function afterTurn(args: TurnArgs, outcome: TurnOutcome, { status, error, text, pendingConfirmation }: Omit<SavedReply, "retryLater">): Promise<void> {
    const { sessionId, assistantId, settings, scope } = args
    if (args.jobId) await settleJobTurn(args.jobId, { status, error, pendingConfirmation })
    // O turno acordado gravou a resposta: só agora as observações viram acordadas.
    if (args.watch) await settleWatchDelivery(args.watch.ids, { messageId: args.watch.messageId })

    const routine = agentOf(scope) === "routine"
    if (outcome.usage) {
        await recordAiConsumption({
            dedupKey: `opex:${assistantId.toString()}`,
            provider: args.model.provider,
            // Conversa com um rotineiro (OPE-160): origem própria, fora das execuções do agente.
            origin: routine ? ROUTINE_CHAT_CONSUMPTION_ORIGIN : scope.kind === "client" ? OPEX_CLIENT_CONSUMPTION_ORIGIN : OPEX_CONSUMPTION_ORIGIN,
            subject: sessionId,
            model: args.model.model,
            ...outcome.usage,
            costUsd: outcome.cost?.costUsd ?? null,
            billing: outcome.cost?.billing ?? null,
            apiKeyId: outcome.apiKeyId,
            tokenDetails: outcome.tokenDetails ?? null,
        })
    }
    if (status !== "interrupted" || text) {
        const titleTurn = { userText: args.userText, assistantText: text, tools: outcome.toolNames }
        const titled = routine ? refreshRoutineChatTitle(sessionId, settings, args.model, titleTurn) : refreshSessionTitle(sessionId, settings, titleTurn, scope)
        await titled.catch((titleError: unknown) =>
            log.warn({ err: titleError, sessionId }, "[opex] falha no subagente de título"),
        )
    }
}
