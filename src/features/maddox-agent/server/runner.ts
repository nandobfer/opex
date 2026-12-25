import { Types } from "mongoose"
import { clientActorFor } from "@/features/auth/server/context"
import type { MemoryTurn } from "@/features/ai/agents"
import { memoriesSection, memoryCacheNotice } from "@/features/ai/memories-prompt"
import { selfMemoryInstructions } from "@/features/ai/self-memory"
import { findOpexClientTool } from "@/features/opex-agent/client-tools"
import { OPEX_FILE_CONTENT_MAX_BYTES } from "@/features/opex-agent/constants"
import { closePendingRequests, closeRunningTools, dropPendingSteers, partsText } from "@/features/opex-agent/live-message"
import { beginTurn, endTurn, enqueueFollowUp, isTurnActive, liveMessageOf, markTurnStarting, publishLine, setSteerSink, takeFollowUp, abortTurn, withSessionLock, type OpexFollowUp } from "@/features/opex-agent/server/hub"
import { claimOpexFiles, readOpexFileBytes, type OpexFileDoc } from "@/features/opex-agent/server/files"
import { OWNER_SCOPE, sessionScopeOf, withAgent, type OpexServerScope } from "@/features/opex-agent/server/scope"
import { loadSession, loadSessionRaw, opexDb, publishSessionUpdated, toMessageDto } from "@/features/opex-agent/server/sessions"
import { acceptSteer, confirmAnsweredSteers, confirmReservedSteers, findSentMessage, hasEarlierWaiting, isPermanentOpeningError, isTransientOpeningFailure, loadAnsweredPrompts, loadWaitingSteers, markSteersFailed, reserveSteers, setSteersInbox, settleDeliveredSteers, settleReservedSteers, type ChatMessageInput, type SteerDoc, type SteerOpening } from "@/features/opex-agent/server/steer"
import { refreshSessionTitleWith } from "@/features/opex-agent/server/titler"
import { redactToolInput, stringifyForDisplay } from "@/features/opex-agent/server/tool-display"
import type { OpexTool } from "@/features/opex-agent/server/tools/define"
import type { OpexConfirmationDto, OpexMessageDto, OpexMessageStatus, OpexPart, OpexSessionStatus, OpexToolPartGroup, OpexUsageDto } from "@/features/opex-agent/types"
import { listAiModels } from "@nandobfer/integracoes/modules/integrations/ia/ai/catalog"
import { getOpencodeClient, type OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { BACKGROUND_REQUEST_TIMEOUT_MS } from "@/lib/ai/opencode-background"
import { DEFAULT_PROVIDER_LIMIT_POLICY, type OpencodeFormDto, type OpencodePermissionDto } from "@/lib/ai/opencode-events"
import { fallbackNotice, runWithFallback } from "@/features/agentic/server/model-fallback"
import { runAgentTurn, type TurnEvent } from "@/lib/ai/opencode-run"
import { DomainError } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { loggerFor } from "@/lib/logger"
import { OpexFile, OpexMessage, OpexSession, type IOpexFileRef, type IOpexMessage } from "@/lib/db/models/Opex"
import { parseMaddoxMcpToolName } from "../catalog"
import {
    DEFAULT_MADDOX_CLIENT_INSTRUCTIONS,
    MADDOX_CLIENT_CONSUMPTION_ORIGIN,
    MADDOX_CLIENT_TITLE_CONSUMPTION_ORIGIN,
    MADDOX_CONSUMPTION_ORIGIN,
    MADDOX_NATIVE_TOOL_GROUP,
    MADDOX_TITLE_CONSUMPTION_ORIGIN,
    MADDOX_TURN_TIMEOUT_MS,
} from "../constants"
import type { MaddoxAgentSettings } from "../schemas"
import { assertClientMaddoxEnabled } from "./client-config"
import { setPendingRequest } from "./requests"
import { applySessionSetup, createOpencodeSession, ensureMaddoxMcp, maddoxDirectory, opencodeSessionExists } from "./opencode-session"
import { maddoxPermissionsFor } from "./scope-tools"
import { createOpencodeSteering, newInboxId, reclaimInboxItem, type OpencodeSteering } from "./steering"
import { resolveTurnModel } from "./runner-model"
export { resolveTurnModel }
import { loadMaddoxSettings, maddoxAvailability } from "./settings"

/**
 * Turnos do **Agente Maddox** (SOMENTE servidor): a conversa roda numa sessão do OpenCode
 * (`runAgentTurn`), no diretório padrão da integração OpenCode. O Opex guarda as mensagens e a resposta
 * exibida (mesmo formato do Agente Opex) e repassa cada evento ao chat pelo mesmo barramento NDJSON.
 * As ferramentas nativas do OpenCode seguem as permissões do OpenCode; as do Opex chegam pelo servidor
 * MCP do Opex (`/api/maddox/mcp/*`), que revalida o escopo a cada chamada.
 */

const log = loggerFor({ module: "maddox-agent" })
const INTERRUPTED = "Interrompido pelo usuário"
/** Revalidação do usuário do portal durante o turno (vínculo, papel e Maddox ligado). */
const CLIENT_RECHECK_MS = 30_000

type SessionDoc = Awaited<ReturnType<typeof loadSession>>

const maddoxScope = (scope: OpexServerScope): OpexServerScope => withAgent(scope, "maddox")

/** Instruções da sessão: as configuradas (dono) ou as fixas do portal + escopo + memórias. */
export function maddoxInstructionsFor(
    settings: MaddoxAgentSettings,
    scope: OpexServerScope,
    memories = "",
    notices: readonly string[] = [],
    options: { selfMemory?: boolean; memoryRead?: boolean; counts?: { titles: number; overflow: number } | null } = {},
): string {
    const head =
        scope.kind === "owner"
            ? [settings.instructions, "", `Dono do app: ${getLocalUser().name}.`]
            : [
                  DEFAULT_MADDOX_CLIENT_INSTRUCTIONS,
                  "",
                  `Cliente em escopo: ${scope.actor.client.name}. Usuário: ${scope.actor.displayName} (${scope.actor.isAdmin ? "administrador do cliente" : "usuário do cliente"}).`,
              ]
    const read = options.memoryRead ?? false
    const write = options.selfMemory ?? false
    const self = read || write ? [selfMemoryInstructions("maddox", maddoxMemoryTurn(scope), { toolPrefix: "opex_memorias_", counts: options.counts, read, write })] : []
    return [...head, ...notices, memoriesSection(memories), ...self].join("\n")
}

/** Turno das memórias do Maddox: dono ou o cliente da sessão do portal. */
export function maddoxMemoryTurn(scope: OpexServerScope): MemoryTurn {
    return scope.kind === "client" ? { kind: "client", clientId: String(scope.actor.client._id) } : { kind: "owner" }
}

type ToolCard = { group: OpexToolPartGroup | null; label: string; tool?: OpexTool; opex: boolean }

/**
 * Cards das ferramentas: as do Opex com o rótulo e o grupo do catálogo (e a ferramenta, para o
 * `redact` da entrada); as nativas do OpenCode com o próprio nome. Carregado antes do turno para a
 * tradução dos eventos ser síncrona (a ordem das linhas do chat segue a dos eventos).
 */
export async function toolCardResolver(): Promise<(name: string) => ToolCard> {
    const [{ findOpexTool }, { findOpexClientServerTool }] = await Promise.all([import("@/features/opex-agent/server/tools/registry"), import("@/features/opex-agent/server/client-tools/registry")])
    return (name) => {
        const parsed = parseMaddoxMcpToolName(name)
        if (!parsed) return { group: MADDOX_NATIVE_TOOL_GROUP, label: name, opex: false }
        if (parsed.scope === "portal") {
            const meta = findOpexClientTool(parsed.tool)
            return { group: meta?.group ?? null, label: meta?.label ?? parsed.tool, tool: findOpexClientServerTool(parsed.tool), opex: true }
        }
        const tool = findOpexTool(parsed.tool)
        return { group: tool?.group ?? null, label: tool?.label ?? parsed.tool, tool, opex: true }
    }
}

/**
 * Entrada exibida no card (e gravada nas partes): nas ferramentas do Opex, a entrada completa com o
 * `redact` da ferramenta (nunca o resumo cru do OpenCode, que pode trazer segredos); sem a entrada
 * completa (reconexão), nada. Nas nativas, o resumo do OpenCode.
 */
export function toolInputForDisplay(card: ToolCard, event: { input?: string | null; rawInput?: Record<string, unknown> | null }): string | null | undefined {
    if (!card.opex) return event.input
    if (event.rawInput === undefined) return undefined
    if (!event.rawInput) return null
    return stringifyForDisplay(redactToolInput(card.tool, event.rawInput, { strict: true }))
}

const sessionBusy = () => new DomainError(409, "O agente ainda está respondendo nesta sessão: aguarde ou pare a resposta", "OPEX_SESSION_BUSY")
const isBusy = (error: unknown) => error instanceof DomainError && error.code === "OPEX_SESSION_BUSY"

async function startTurn(sessionId: string, followUp: OpexFollowUp, scope: OpexServerScope): Promise<OpexMessageDto> {
    return withSessionLock(sessionId, () => startTurnLocked(sessionId, followUp, scope))
}

/** Configuração do turno, com o acesso do portal e a disponibilidade do Maddox conferidos. */
async function turnSettings(scope: OpexServerScope): Promise<MaddoxAgentSettings> {
    if (scope.kind === "client") await assertClientMaddoxEnabled(scope.actor)
    const settings = (await loadMaddoxSettings()).settings
    const availability = await maddoxAvailability(settings)
    if (!availability.available) throw new DomainError(409, availability.reason ?? "O Agente Maddox não está disponível", "MADDOX_UNAVAILABLE")
    return settings
}

const steerInput = (doc: SteerDoc): TurnInput => ({ steerId: doc._id.toString(), text: doc.text, displayText: doc.text, files: doc.files ?? [], inboxId: doc.steer.inboxId ?? null })

/**
 * Confere no OpenCode as mensagens que podem ter chegado à caixa de entrada; `null` = não deu para saber (o turno não abre
 * e elas seguem pendentes, com o item gravado, para o agendador conferir de novo).
 */
async function settledInputs(session: SessionDoc, waiting: readonly SteerDoc[]): Promise<TurnInput[] | null> {
    const inputs = waiting.map(steerInput)
    if (!session.opencodeSessionId || inputs.every((input) => !input.inboxId)) return inputs
    try {
        const client = await getOpencodeClient()
        for (const input of inputs) {
            if (!input.inboxId) continue
            const state = await reclaimInboxItem(client, session.opencodeSessionId, input.inboxId)
            if (state === "unknown") return null
            input.known = { state, opencodeSessionId: session.opencodeSessionId }
        }
        return inputs
    } catch (error) {
        log.warn({ sessionId: session._id.toString(), err: error instanceof Error ? error.message : error }, "[maddox] OpenCode indisponível: as mensagens pendentes esperam o próximo tick")
        return null
    }
}

/**
 * Mensagens cuja resposta já está gravada, embora elas ainda esperem (o processo caiu entre as duas escritas ou o OpenCode
 * não respondeu à conferência): o prompt daquela resposta chegou à sessão. `unsure`: não deu para conferir agora.
 */
async function answeredSteers(session: Pick<SessionDoc, "opencodeSessionId">, docs: readonly SteerDoc[]): Promise<{ answered: SteerDoc[]; unsure: SteerDoc[] }> {
    const prompts = await loadAnsweredPrompts(docs)
    if (!prompts.size || !session.opencodeSessionId) return { answered: [], unsure: [] }
    const client = await getOpencodeClient().catch(() => null)
    const states = new Map<string, Awaited<ReturnType<typeof reclaimInboxItem>>>()
    for (const promptId of new Set(prompts.values())) states.set(promptId, client ? await reclaimInboxItem(client, session.opencodeSessionId, promptId) : "unknown")
    const inState = (state: string) => docs.filter((doc) => states.get(prompts.get(doc._id.toString()) ?? "") === state)
    return { answered: inState("delivered"), unsure: inState("unknown") }
}

/**
 * Início do turno com a sessão já travada. As mensagens enviadas durante uma execução e ainda sem resposta (OPE-280)
 * entram antes da mensagem nova, na ordem do envio. Enquanto não dá para saber se uma delas já foi respondida, nada do que a
 * pessoa enviou depois passa à frente: a mensagem nova também espera na fila (um aviso do sistema abre o turno sozinho).
 */
async function startTurnLocked(sessionId: string, followUp: OpexFollowUp, scope: OpexServerScope, clientId?: string): Promise<OpexMessageDto> {
    const settings = await turnSettings(scope)
    await loadSession(sessionId, scope)
    const now = new Date()
    const started = markTurnStarting(sessionId)
    try {
        const claimed = await OpexSession.findOneAndUpdate(
            { _id: sessionId, agent: "maddox", status: { $nin: ["running", "awaiting_confirmation"] } },
            { $set: { status: "running", lastError: null, lastMessageAt: now, pendingRequests: [] }, $inc: { nextSeq: 2, messageCount: 2 } },
            { new: false },
        ).lean()
        if (!claimed || isTurnActive(sessionId)) {
            if (claimed) await OpexSession.updateOne({ _id: sessionId }, { $inc: { nextSeq: -2, messageCount: -2 } })
            throw sessionBusy()
        }
        const unclaim = () => OpexSession.updateOne({ _id: sessionId }, { $set: { status: claimed.status, lastError: claimed.lastError }, $inc: { nextSeq: -2, messageCount: -2 } })
        const userId = new Types.ObjectId()
        let files: IOpexFileRef[] = []
        let pending: SteerDoc[]
        let waiting: SteerDoc[]
        let uncertain: SteerDoc | undefined
        try {
            pending = await loadWaitingSteers(sessionId, { failed: followUp.kind === "message" })
            // A que já tem resposta gravada fica fora deste turno: abrir com ela perderia a ligação com aquela resposta.
            const { answered, unsure } = await answeredSteers(claimed, pending)
            await confirmAnsweredSteers(answered)
            uncertain = pending.find((doc) => unsure.includes(doc))
            // Nem as anteriores à incerta: se o turno falhasse antes do aceite, elas voltariam à fila depois dela.
            waiting = uncertain ? [] : pending.filter((doc) => !answered.includes(doc))
            if (!uncertain || followUp.kind !== "message") files = await claimOpexFiles(sessionId, userId, followUp.fileIds ?? [], settings.files)
        } catch (error) {
            await unclaim()
            throw error
        }
        if (uncertain && followUp.kind === "message") {
            await unclaim()
            return acceptSteer(sessionId, { text: followUp.text, fileIds: followUp.fileIds, clientId }, settings.files, { hold: true, turnId: uncertain.steer.absorbedBy ?? uncertain.steer.turnId, requeue: pending })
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
            text,
            files,
            parts: [],
            modelMessages: "[]",
            status: "complete",
            ...(clientId ? { clientId } : {}),
        })
        await reserveSteers(waiting, assistantId.toString())
        await publishSessionUpdated(sessionId)
        void executeTurn({ sessionId, assistantId, seq: claimed.nextSeq + 1, controller, settings, scope, inputs: [...waiting.map(steerInput), { steerId: null, text: followUp.text, displayText: text, files, inboxId: null }] })
        return toMessageDto(userDoc.toObject() as IOpexMessage & { _id: Types.ObjectId })
    } finally {
        started()
    }
}

/**
 * Turno das mensagens enviadas durante a execução e não entregues até o fim dela (OPE-280): um turno só, com todas, na
 * ordem do envio. Se ele não pode começar, o motivo fica na mensagem; falha de infraestrutura as deixa para o agendador.
 */
async function startPendingLocked(sessionId: string): Promise<boolean> {
    const pending = await loadWaitingSteers(sessionId)
    if (!pending.length || isTurnActive(sessionId)) return false
    let waiting = pending
    const started = markTurnStarting(sessionId)
    try {
        const session = await loadSessionRaw(sessionId)
        const scope = maddoxScope(await sessionScopeOf(session))
        const settings = await turnSettings(scope)
        const settled = await settledInputs(session, pending)
        if (!settled) return false
        const { answered, unsure } = await answeredSteers(session, pending)
        if (unsure.length) return false
        await confirmAnsweredSteers(answered)
        waiting = pending.filter((doc) => !answered.includes(doc))
        if (!waiting.length) return false
        const inputs = settled.filter((_, index) => waiting.includes(pending[index]!))
        const claimed = await OpexSession.findOneAndUpdate(
            { _id: sessionId, agent: "maddox", status: { $nin: ["running", "awaiting_confirmation"] } },
            { $set: { status: "running", lastError: null, lastMessageAt: new Date(), pendingRequests: [] }, $inc: { nextSeq: 1, messageCount: 1 } },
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
        void executeTurn({ sessionId, assistantId, seq: claimed.nextSeq, controller, settings, scope, inputs })
        return true
    } catch (error) {
        log.warn({ sessionId, err: error instanceof Error ? error.message : error }, "[maddox] não foi possível responder às mensagens que esperavam")
        const passing = await isTransientOpeningFailure(error, async () => {
            const { settings } = await loadMaddoxSettings()
            return { enabled: settings.enabled, provider: "opencode", model: settings.main.model }
        })
        if (!passing) await markSteersFailed(waiting, error instanceof Error ? error.message : String(error))
        return false
    } finally {
        started()
    }
}

/** Retomada pelo agendador: mensagens que ficaram sem turno (o servidor reiniciou). */
export async function resumeMaddoxPendingSteers(sessionId: string): Promise<boolean> {
    const started = await withSessionLock(sessionId, () => startPendingLocked(sessionId))
    await publishSessionUpdated(sessionId)
    return started
}

/**
 * Mensagem do usuário: abre um turno ou, com o agente trabalhando (inclusive aguardando uma confirmação), entra no turno
 * em andamento entre as etapas (steer, OPE-280). Repetir o envio com a mesma chave devolve a mensagem já gravada.
 */
export async function sendMaddoxMessage(sessionId: string, input: ChatMessageInput, actorId: string, scope: OpexServerScope = OWNER_SCOPE): Promise<OpexMessageDto> {
    await opexDb()
    void actorId
    const chatScope = maddoxScope(scope)
    return withSessionLock(sessionId, async () => {
        await loadSession(sessionId, chatScope)
        const sent = await findSentMessage(sessionId, input.clientId)
        if (sent) return sent
        if (isTurnActive(sessionId)) {
            if (chatScope.kind === "client") await assertClientMaddoxEnabled(chatScope.actor)
            const { files } = (await loadMaddoxSettings()).settings
            // Turno de um aviso, aberto com mensagens anteriores ainda à espera: esta fica atrás delas.
            if (await hasEarlierWaiting(sessionId)) return acceptSteer(sessionId, input, files, { hold: true, requeue: await loadWaitingSteers(sessionId, { failed: true }) })
            return acceptSteer(sessionId, input, files)
        }
        return startTurnLocked(sessionId, { kind: "message", text: input.text, fileIds: input.fileIds ?? [] }, chatScope, input.clientId)
    })
}

/**
 * Mensagem do sistema numa sessão do Maddox (ex.: aviso do fim de um deploy pedido por ele): roda já
 * ou depois do turno atual. O escopo é reconstruído da sessão gravada, nunca do pedido.
 */
export async function queueMaddoxFollowUp(sessionId: string, followUp: OpexFollowUp): Promise<void> {
    if (isTurnActive(sessionId)) {
        enqueueFollowUp(sessionId, followUp)
        return
    }
    const session = await loadSessionRaw(sessionId).catch(() => null)
    if (!session) {
        log.info({ sessionId, kind: followUp.kind }, "[maddox] aviso descartado: a sessão não existe mais")
        return
    }
    const scope = await sessionScopeOf(session).catch((error: unknown) => {
        log.warn({ sessionId, err: error instanceof Error ? error.message : error }, "[maddox] escopo da sessão não resolve: aviso descartado")
        return null
    })
    if (!scope) return
    await startTurn(sessionId, followUp, maddoxScope(scope)).catch((error: unknown) => {
        // Outro turno começou enquanto este esperava a vez (ex.: o das mensagens pendentes): volta para a fila.
        if (isBusy(error) && isTurnActive(sessionId)) return enqueueFollowUp(sessionId, followUp)
        log.warn({ sessionId, err: error instanceof Error ? error.message : error }, "[maddox] não foi possível continuar a sessão")
    })
}

export async function interruptMaddoxSession(sessionId: string, scope: OpexServerScope = OWNER_SCOPE): Promise<void> {
    await loadSession(sessionId, maddoxScope(scope))
    if (abortTurn(sessionId, INTERRUPTED)) return
    // Sem turno na memória: ele pode estar começando agora (a trava espera por ele) ou a sessão ficou presa.
    await withSessionLock(sessionId, async () => {
        if (abortTurn(sessionId, INTERRUPTED)) return
        await OpexSession.updateOne({ _id: sessionId, status: { $in: ["running", "awaiting_confirmation"] } }, { $set: { status: "idle", pendingRequests: [] } })
    })
    await publishSessionUpdated(sessionId)
}

interface TurnInput {
    /** Mensagem que esperava (OPE-280), reservada até o OpenCode aceitar o prompt; `null` = a mensagem nova do turno. */
    steerId: string | null
    /** Texto enviado ao modelo. */
    text: string
    /** Texto exibido no chat (título e resumo usam este). */
    displayText: string
    files: IOpexFileRef[]
    /** Item que pode ter ficado na caixa de entrada do OpenCode (mensagem que esperava, OPE-280). */
    inboxId: string | null
    /** Onde o item está, conferido nesta sessão do OpenCode (em outra, a conferência não vale). */
    known?: { state: "reclaimed" | "delivered"; opencodeSessionId: string }
}

interface TurnArgs {
    sessionId: string
    assistantId: Types.ObjectId
    seq: number
    controller: AbortController
    settings: MaddoxAgentSettings
    scope: OpexServerScope
    /** Mensagens que abrem o turno, na ordem: as que esperavam (OPE-280) e a nova. */
    inputs: TurnInput[]
}

/** Arquivos da mensagem: conteúdo como `data:` URI até o teto; acima disso, só a referência no texto. */
async function turnFiles(files: readonly IOpexFileRef[]): Promise<{ uris: { uri: string; name: string }[]; references: string[] }> {
    if (!files.length) return { uris: [], references: [] }
    const docs = await OpexFile.find({ _id: { $in: files.map((file) => file.id) } }).lean<OpexFileDoc[]>()
    const byId = new Map(docs.map((doc) => [doc._id.toString(), doc]))
    const uris: { uri: string; name: string }[] = []
    const references: string[] = []
    for (const file of files) {
        const doc = byId.get(file.id)
        let delivered = false
        if (doc && file.size <= OPEX_FILE_CONTENT_MAX_BYTES) {
            try {
                const bytes = await readOpexFileBytes(doc)
                uris.push({ uri: `data:${file.mediaType || "application/octet-stream"};base64,${Buffer.from(bytes).toString("base64")}`, name: file.name })
                delivered = true
            } catch (error) {
                log.warn({ fileId: file.id, err: error instanceof Error ? error.message : error }, "[maddox] arquivo não baixado do storage: vai só a referência")
            }
        }
        references.push(`- ${file.name} (fileId ${file.id}, ${file.mediaType}, ${file.size} bytes)${delivered ? "" : " — só referência (grande demais ou indisponível)"}`)
    }
    return { uris, references }
}

/** Texto e arquivos de uma mensagem no formato do OpenCode. */
async function promptOf(text: string, files: readonly IOpexFileRef[]): Promise<{ text: string; uris: { uri: string; name: string }[] }> {
    const { uris, references } = await turnFiles(files)
    return { text: references.length ? `${text}${text ? "\n\n" : ""}Arquivos enviados nesta mensagem:\n${references.join("\n")}` : text, uris }
}

/**
 * Mensagem do turno: as que o abrem, na ordem. A que ficou na caixa de entrada do OpenCode sai de lá antes (senão iria
 * duas vezes); a que já chegou a ESTA sessão não é repetida. Se a sessão conferida foi trocada por outra, a nova não tem a
 * mensagem: texto e anexos vão de novo. `resent`: as que esperavam e vão neste prompt.
 */
async function openingPrompt(client: OpencodeClient, ocSessionId: string, inputs: readonly TurnInput[]): Promise<{ text: string; uris: { uri: string; name: string }[]; resent: string[] }> {
    const texts: string[] = []
    const uris: { uri: string; name: string }[] = []
    const resent: string[] = []
    for (const input of inputs) {
        const known = input.known && (input.known.opencodeSessionId === ocSessionId ? input.known.state : "reclaimed")
        const state = known ?? (input.inboxId ? await reclaimInboxItem(client, ocSessionId, input.inboxId) : "reclaimed")
        if (state === "unknown") throw new DomainError(502, "Não foi possível conferir no OpenCode a mensagem que esperava resposta", "OPENCODE_UNAVAILABLE")
        if (state === "delivered") continue
        if (input.steerId) resent.push(input.steerId)
        const prompt = await promptOf(input.text, input.files)
        texts.push(prompt.text)
        uris.push(...prompt.uris)
    }
    return { text: texts.length ? texts.join("\n\n") : "Responda às mensagens acima que ficaram sem resposta.", uris, resent }
}

/** Sessão do OpenCode da conversa (cria na primeira vez ou se foi removida no host). */
async function opencodeSessionFor(client: OpencodeClient, session: SessionDoc, directory: string | undefined, permissions: Parameters<typeof applySessionSetup>[2]["permissions"]): Promise<string> {
    if (session.opencodeSessionId && (await opencodeSessionExists(client, session.opencodeSessionId))) return session.opencodeSessionId
    const id = await createOpencodeSession(client, { directory, title: session.title, sessionId: session._id.toString(), permissions })
    await OpexSession.updateOne({ _id: session._id }, { $set: { opencodeSessionId: id } })
    return id
}

function confirmationOf(permission: OpencodePermissionDto): OpexConfirmationDto {
    const resources = permission.resources.filter((item) => item && item !== "*")
    const summary = permission.message ?? `Permitir "${permission.action}"${resources.length ? ` em ${resources.slice(0, 3).join(", ")}` : ""}?`
    return { actionId: permission.id, summary, status: "pending", error: null }
}

async function executeTurn(args: TurnArgs): Promise<void> {
    const { sessionId, controller, settings, scope } = args
    const startedAt = Date.now()
    let usage: OpexUsageDto = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    let status: OpexMessageStatus = "complete"
    let error: string | null = null
    let model: string | null = settings.main.model
    let variant: string | null = settings.main.variant
    const toolNames: string[] = []
    const toolStarts = new Map<string, number>()
    let recheck: ReturnType<typeof setInterval> | null = null
    let steering: OpencodeSteering | null = null
    // As mensagens que abriram o turno só saem da espera quando o OpenCode aceita o prompt.
    const reserved = args.inputs.some((input) => input.steerId)
    let accepted = false
    let answered = false
    let promptId: string | null = null
    // Recusa que se repete igual a cada tentativa (credencial, modelo, pedido inválido).
    let permanent = false
    let denied: string | null = null
    let abandon: (() => Promise<unknown>) | null = null

    try {
        const session = await loadSession(sessionId, scope)
        const client = await getOpencodeClient()
        const directory = await maddoxDirectory()
        const catalog = await listAiModels("opencode").catch(() => null)
        const resolved = resolveTurnModel(settings, session.modelOverride, catalog)
        model = resolved.model
        variant = resolved.variant
        if (resolved.fellBack) {
            await OpexSession.updateOne({ _id: sessionId }, { $set: { modelOverride: null } })
            publishLine(sessionId, { type: "text-delta", text: `> O modelo ${session.modelOverride?.model} saiu do catálogo do OpenCode: esta sessão voltou ao modelo padrão (${model}).\n\n` })
        }
        if (!model) throw new DomainError(409, "Selecione o modelo do Agente Maddox", "MADDOX_UNAVAILABLE")
        const notices: string[] = []
        const mcp = await ensureMaddoxMcp(client, directory, settings.mcpBaseUrl)
        if (!mcp.ok) notices.push(`Aviso: as ferramentas do Opex (MCP) estão indisponíveis neste turno (${mcp.error}).`)
        const permissions = await maddoxPermissionsFor(scope, settings)
        const ocSessionId = await opencodeSessionFor(client, session, directory, permissions)
        const { agentMemoryContext } = await import("@/features/ai/server/agent-memory-context")
        const { buildMemoryFocus } = await import("@/features/ai/memory-focus")
        const memories = await agentMemoryContext("maddox", maddoxMemoryTurn(scope), { focus: buildMemoryFocus("maddox", { kind: "message", text: args.inputs.map((input) => input.text).join("\n\n") }) })
        const cacheNotice = memoryCacheNotice(memories)
        if (cacheNotice) publishLine(sessionId, { type: "text-delta", text: `> ${cacheNotice}\n\n` })
        const { selfMemoryEnabled } = await import("@/features/ai/server/self-memory/settings")
        let selfMemory = await selfMemoryEnabled("maddox")
        // O MCP de memórias vale sempre que há contexto: leitura da faixa de títulos; gravação só com o aprendizado ligado.
        let memoryRead = true
        let selfRules: { action: string; resource: string; effect: "allow" | "deny" | "ask" }[] = []
        const { ensureAgentMemoryMcp, selfMemorySessionPermissions, selfMemoryToolPolicy } = await import("@/features/ai/server/self-memory/mcp")
        const registered = await ensureAgentMemoryMcp(client, [directory])
        if (!registered.ok) {
            memoryRead = false
            if (selfMemory) notices.push(`Aviso: o aprendizado autônomo (memória própria) está indisponível neste turno (${registered.error}).`)
            selfMemory = false
        } else {
            // Inativar/excluir pedem Confirmar/Cancelar no chat (padrão das destrutivas; o dono ajusta no Agente Opex).
            selfRules = selfMemorySessionPermissions(await selfMemoryToolPolicy(), { write: selfMemory })
        }
        const sessionPermissions = memoryRead ? [...permissions, ...selfRules] : permissions
        const counts = memories.source === "none" ? null : { titles: memories.counts.titles, overflow: memories.counts.overflow }
        await applySessionSetup(client, ocSessionId, { permissions: sessionPermissions, instructions: maddoxInstructionsFor(settings, scope, memories.block, notices, { selfMemory, memoryRead, counts }) })
        const { text: prompt, uris, resent } = await openingPrompt(client, ocSessionId, args.inputs)

        // Portal: revalida o ator durante o turno; perdeu o acesso → interrompe (as ferramentas nativas também param).
        if (scope.kind === "client") {
            recheck = setInterval(() => {
                void clientActorFor(scope.actor.userId, String(scope.actor.client._id))
                    .then((actor) => assertClientMaddoxEnabled(actor))
                    .catch((reason: unknown) => {
                        const message = reason instanceof Error ? reason.message : String(reason)
                        log.info({ sessionId, err: message }, "[maddox] acesso do usuário do portal revogado: turno interrompido")
                        controller.abort(new Error(message))
                    })
            }, CLIENT_RECHECK_MS)
            recheck.unref?.()
        }

        const toolCardOf = await toolCardResolver()
        const publish = (event: TurnEvent) => {
            switch (event.type) {
                case "text":
                    publishLine(sessionId, { type: "text-delta", text: event.text })
                    break
                case "reasoning":
                    publishLine(sessionId, { type: "reasoning-delta", text: event.text ?? "" })
                    break
                case "tool":
                    onTool(event)
                    break
                case "background":
                    // Subagentes/comandos em segundo plano (OPE-216): a resposta segue ao vivo até a sessão ficar quieta.
                    publishLine(sessionId, { type: "background", subagents: event.subagents, shells: event.shells, other: event.other })
                    break
                case "notice":
                    log.info({ sessionId, level: event.level, message: event.message }, "[maddox] aviso do OpenCode")
                    break
                default:
                    break
            }
        }
        const onTool = (event: Extract<TurnEvent, { type: "tool" }>) => {
            const live = liveMessageOf(sessionId)
            const exists = live?.parts.some((part) => part.type === "tool" && part.id === event.id)
            const card = toolCardOf(event.name)
            if (!exists) {
                toolNames.push(card.label)
                toolStarts.set(event.id, Date.now())
                publishLine(sessionId, { type: "tool-start", id: event.id, name: event.name, group: card.group, label: card.label })
            }
            const input = toolInputForDisplay(card, event)
            if (input !== undefined) publishLine(sessionId, { type: "tool-input", id: event.id, input })
            if (event.state !== "running") {
                const started = toolStarts.get(event.id)
                publishLine(sessionId, {
                    type: "tool-end",
                    id: event.id,
                    state: event.state === "done" ? "done" : "error",
                    output: stringifyForDisplay(event.output ?? null),
                    error: event.error ?? null,
                    confirmation: null,
                    durationMs: started ? Date.now() - started : null,
                })
            }
        }
        const onPermission = async (permission: OpencodePermissionDto) => {
            const live = liveMessageOf(sessionId)
            let partId = permission.toolCallId && live?.parts.some((part) => part.type === "tool" && part.id === permission.toolCallId) ? permission.toolCallId : null
            if (!partId) {
                // Sem a chamada correspondente: card próprio do pedido de permissão.
                partId = `permission:${permission.id}`
                const card = toolCardOf(permission.action)
                publishLine(sessionId, { type: "tool-start", id: partId, name: permission.action, group: card.group, label: `Permissão · ${card.label}` })
                publishLine(sessionId, { type: "tool-input", id: partId, input: permission.resources.length ? permission.resources.join("\n") : null })
            }
            publishLine(sessionId, { type: "tool-confirmation", id: partId, confirmation: confirmationOf(permission) })
            await setPendingRequest(sessionId, { id: permission.id, kind: "permission", partId, createdAt: new Date() })
        }
        const onPermissionClosed = async (id: string) => {
            // Respondida fora do chat (ou já registrada pela rota): só fecha o card se ainda estiver pendente.
            const part = liveMessageOf(sessionId)?.parts.find((item) => item.type === "tool" && item.confirmation?.actionId === id)
            if (part?.type === "tool" && part.confirmation?.status === "pending") publishLine(sessionId, { type: "tool-confirmation", id: part.id, confirmation: { ...part.confirmation, status: "confirmed" } })
            await setPendingRequest(sessionId, null, id)
        }
        const onForm = async (form: OpencodeFormDto) => {
            publishLine(sessionId, { type: "form", form })
            await setPendingRequest(sessionId, { id: form.id, kind: "form", partId: form.id, createdAt: new Date() })
        }
        const onFormClosed = async (id: string) => {
            const part = liveMessageOf(sessionId)?.parts.find((item) => item.type === "form" && item.id === id)
            if (part?.type === "form" && part.status === "pending") publishLine(sessionId, { type: "form-status", id, status: "answered" })
            await setPendingRequest(sessionId, null, id)
        }

        // Mensagens enviadas durante a execução (OPE-280): as que chegaram na preparação esperam o OpenCode aceitar o prompt.
        const accessProblem = async (): Promise<{ message: string; revoked: boolean } | null> => {
            if (scope.kind !== "client") return null
            try {
                await assertClientMaddoxEnabled(await clientActorFor(scope.actor.userId, String(scope.actor.client._id)))
                return null
            } catch (reason) {
                const message = reason instanceof DomainError ? reason.message : "Não foi possível conferir o acesso ao agente"
                log.info({ sessionId, err: message }, "[maddox] acesso não confirmado na entrega da mensagem: ela não vai ao OpenCode")
                return { message, revoked: reason instanceof DomainError }
            }
        }
        const authorize = async () => !(await accessProblem())
        const steer = createOpencodeSteering({ client, sessionId, opencodeSessionId: ocSessionId, turnId: `maddox:${sessionId}`, promptOf, authorize })
        steering = steer
        setSteerSink(sessionId, controller, steer.sink)

        // Corrente de fallback (OPE-181): o modelo do turno (o da sessão ou o padrão) e, atrás dele, os fallbacks do modelo padrão.
        const accept = () => {
            accepted = true
            void confirmReservedSteers(sessionId, args.assistantId.toString())
        }
        /** Abertura com mensagens que esperavam: o prompt leva um id, gravado nas que vão nele, para saber depois se chegou. */
        const nextPromptId = async (): Promise<string | undefined> => {
            if (accepted || !reserved) return undefined
            // O envio anterior terminou sem resposta: se ele chegou, repetir o texto com outro modelo duplicaria as mensagens.
            if (promptId && (await reclaimInboxItem(client, ocSessionId, promptId)) !== "reclaimed") {
                throw new DomainError(502, "Não foi possível confirmar se o OpenCode recebeu as mensagens que esperavam resposta", "OPENCODE_UNAVAILABLE")
            }
            promptId = newInboxId()
            abandon = () => client.session.interrupt({ sessionID: ocSessionId }, { signal: AbortSignal.timeout(BACKGROUND_REQUEST_TIMEOUT_MS) })
            await setSteersInbox(resent, promptId)
            return promptId
        }
        /** A execução terminou sem a confirmação do envio: o id do prompt diz se ela era a deste turno. */
        const settleUnacknowledged = async (succeeded: boolean) => {
            if (accepted || !promptId) return
            const state = await reclaimInboxItem(client, ocSessionId, promptId)
            if (state === "delivered") accept()
            // Resposta completa e OpenCode sem responder à conferência: o agendador confere depois, sem abrir outro turno.
            else if (state === "unknown" && succeeded) answered = true
        }
        const result = await runWithFallback(
            { agent: null, model, variant, fallbacks: settings.main.fallbacks ?? [] },
            prompt,
            async (turnAgent, body) => {
                const messageId = await nextPromptId()
                const outcome = await runAgentTurn(
                    client,
                    {
                        id: `maddox:${sessionId}`,
                        sessionId: ocSessionId,
                        stage: "Maddox",
                        title: session.title,
                        agent: turnAgent,
                        text: body,
                        timeoutMs: MADDOX_TURN_TIMEOUT_MS,
                        signal: controller.signal,
                        consumption: { origin: scope.kind === "client" ? MADDOX_CLIENT_CONSUMPTION_ORIGIN : MADDOX_CONSUMPTION_ORIGIN, subject: sessionId },
                        // Os arquivos vão até o OpenCode aceitar uma mensagem (depois disso, a sessão já os tem).
                        files: accepted ? [] : uris,
                        ...(messageId ? { messageId } : {}),
                        // A entrada completa só vem para aplicar o `redact` das ferramentas do Opex (`toolInputForDisplay`).
                        exposeRawToolInput: true,
                        providerLimit: DEFAULT_PROVIDER_LIMIT_POLICY,
                    },
                    {
                        publish,
                        onPermission,
                        onPermissionClosed,
                        onForm,
                        onFormClosed,
                        onStep: ({ tokens }) => {
                            usage = {
                                inputTokens: (usage.inputTokens ?? 0) + tokens.input,
                                outputTokens: (usage.outputTokens ?? 0) + tokens.output,
                                totalTokens: (usage.totalTokens ?? 0) + tokens.input + tokens.output + tokens.reasoning,
                            }
                        },
                        // Portal: a preparação e a troca de modelo levam tempo; o acesso vale no instante de cada envio (o
                        // fallback repete o texto das mensagens).
                        ...(reserved
                            ? {
                                  beforePrompt: async () => {
                                      const problem = await accessProblem()
                                      if (!problem) return
                                      if (problem.revoked) denied = problem.message
                                      throw new Error(problem.message)
                                  },
                              }
                            : {}),
                        onAccepted: () => {
                            accept()
                            steer.open()
                        },
                        onInboxDelivered: steer.delivered,
                    },
                )
                if (outcome.unacknowledged) await settleUnacknowledged(outcome.outcome === "succeeded")
                // Na troca de modelo, as não entregues esperam a execução voltar.
                await steer.close()
                return outcome
            },
            {
                signal: controller.signal,
                resumeText: (reason, body) => `A resposta anterior não terminou (${reason}). Retome de onde parou e responda à mensagem abaixo.\n\n${body}`,
                onSwitch: (change) => {
                    // A resposta gravada leva o modelo que concluiu.
                    model = change.to.model
                    variant = change.to.variant
                    const notice = fallbackNotice(change)
                    log.warn({ sessionId, from: change.from.model, to: change.to.model, index: change.index, total: change.total, reason: change.reason }, `[maddox] ${notice}`)
                    publishLine(sessionId, { type: "text-delta", text: `\n\n> ${notice}\n\n` })
                },
            },
        )
        status = result.outcome === "succeeded" ? "complete" : result.outcome === "interrupted" ? "interrupted" : "error"
        error = result.outcome === "succeeded" ? null : (result.message ?? (status === "interrupted" ? INTERRUPTED : "O agente terminou com erro"))
        permanent = result.refused === true
        if (status === "interrupted" && controller.signal.aborted && controller.signal.reason instanceof Error) error = controller.signal.reason.message
    } catch (failure) {
        if (controller.signal.aborted) {
            status = "interrupted"
            error = controller.signal.reason instanceof Error ? controller.signal.reason.message : INTERRUPTED
        } else {
            status = "error"
            error = failure instanceof Error ? failure.message : String(failure)
            permanent = isPermanentOpeningError(failure)
            log.warn({ sessionId, model, err: error }, "[maddox] falha no turno")
        }
    } finally {
        if (recheck) clearInterval(recheck)
        // Sem a aceitação, o OpenCode pode ter começado uma execução que ninguém acompanha: ela para antes da nova tentativa.
        if (!accepted) await (abandon as (() => Promise<unknown>) | null)?.().catch(() => undefined)
        await steering?.close().catch((closeError: unknown) => log.warn({ err: closeError, sessionId }, "[maddox] falha ao recolher as mensagens não entregues"))
    }

    await finishTurn(args, { startedAt, status, error, usage, model, variant, toolNames, promptId: accepted || answered ? promptId : null, opening: { accepted, stopped: status === "interrupted" && error === INTERRUPTED, denied, permanent, answered } })
}

interface TurnOutcome {
    startedAt: number
    status: OpexMessageStatus
    error: string | null
    usage: OpexUsageDto
    model: string | null
    variant: string | null
    toolNames: string[]
    /** Prompt que levou as mensagens que abriram o turno, quando esta é a resposta delas. */
    promptId: string | null
    /** Entrega das mensagens que abriram o turno (OPE-280). */
    opening: Omit<SteerOpening, "error">
}

async function finishTurn(args: TurnArgs, outcome: TurnOutcome): Promise<void> {
    const { sessionId } = args
    // Com a sessão travada: nenhuma mensagem é aceita entre gravar a resposta e abrir o turno das que esperavam.
    const text = await withSessionLock(sessionId, async () => {
        const { text: saved, retryLater } = await saveReply(args, outcome)
        // Antes do título (uma chamada de IA): quem escreveu durante a execução não espera por ele. O turno que falhou antes
        // de o OpenCode receber as mensagens não reabre na hora: a nova tentativa é do agendador.
        if (!retryLater) await startPendingLocked(sessionId).catch((startError: unknown) => log.error({ err: startError, sessionId }, "[maddox] falha ao abrir o turno das mensagens pendentes; nova tentativa no tick"))
        return saved
    })
    await publishSessionUpdated(sessionId)
    await refreshTitle(args, outcome, text)
    // Com outro turno já em andamento, a fila é dele.
    if (isTurnActive(sessionId)) return
    const next = takeFollowUp(sessionId)
    if (next) await queueMaddoxFollowUp(sessionId, next)
}

/** Grava a resposta e encerra o turno na memória. `retryLater`: as mensagens que o abriram voltaram a esperar o agendador. */
async function saveReply(args: TurnArgs, outcome: TurnOutcome): Promise<{ text: string; retryLater: boolean }> {
    const { sessionId, assistantId, controller } = args
    const { status, error } = outcome
    let parts: OpexPart[] = closePendingRequests(dropPendingSteers(liveMessageOf(sessionId)?.parts ?? []))
    if (status !== "complete") parts = closeRunningTools(parts, error ?? "Turno encerrado")
    const text = partsText(parts)
    const usage = outcome.usage.totalTokens ? outcome.usage : null
    let retryLater = !outcome.opening.accepted && args.inputs.some((input) => input.steerId)
    try {
        await OpexMessage.create({
            _id: assistantId,
            sessionId: new Types.ObjectId(sessionId),
            seq: args.seq,
            role: "assistant",
            kind: "message",
            text,
            parts,
            modelMessages: "[]",
            status,
            error,
            usage,
            durationMs: Date.now() - outcome.startedAt,
            model: outcome.model ? `${outcome.model}${outcome.variant ? ` (${outcome.variant})` : ""}` : null,
            ...(outcome.promptId ? { openingPromptId: outcome.promptId } : {}),
        })
        await settleDeliveredSteers(parts)
        retryLater = await settleReservedSteers(sessionId, assistantId.toString(), { ...outcome.opening, error })
        const sessionStatus: OpexSessionStatus = status === "error" ? "error" : "idle"
        await OpexSession.updateOne({ _id: sessionId }, { $set: { status: sessionStatus, lastError: status === "error" ? error : null, lastMessageAt: new Date(), pendingRequests: [] } })
    } catch (persistError) {
        log.error({ err: persistError, sessionId }, "[maddox] falha ao gravar o turno")
        await OpexSession.updateOne({ _id: sessionId }, { $set: { status: "error", lastError: "Não foi possível gravar a resposta", pendingRequests: [] } }).catch(() => undefined)
    }
    endTurn(sessionId, controller, { type: "turn-end", messageId: assistantId.toString(), status, error })
    return { text, retryLater }
}

/** Título e resumo: decide pelo conteúdo produzido (inclusive em turnos iniciados por aviso/retomada). */
async function refreshTitle(args: TurnArgs, { status, toolNames }: TurnOutcome, text: string): Promise<void> {
    const { sessionId, settings, scope } = args
    if (status !== "interrupted" || text) {
        const title = settings.title.model ? settings.title : settings.main
        await refreshSessionTitleWith(
            sessionId,
            {
                provider: "opencode",
                model: title.model,
                variant: title.variant,
                instructions: settings.titleInstructions,
                origin: scope.kind === "client" ? MADDOX_CLIENT_TITLE_CONSUMPTION_ORIGIN : MADDOX_TITLE_CONSUMPTION_ORIGIN,
            },
            { userText: args.inputs.map((input) => input.displayText).join("\n\n"), assistantText: text, tools: toolNames },
        ).catch((titleError: unknown) => log.warn({ err: titleError, sessionId }, "[maddox] falha no subagente de título"))
    } else {
        log.info({ sessionId }, "[maddox] título não atualizado: turno interrompido sem resposta")
    }
}
