import type { OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { recordAiConsumption } from "@nandobfer/integracoes/modules/integrations/ia/ai/consumption"
import { tokenDetailsOf, tokensFromOpencode } from "@nandobfer/integracoes/modules/integrations/ia/ai/pricing/usage"
import { appendTextDelta, joinTextBlocks } from "@/lib/ai/opencode-text"
import {
    describeToolInput,
    DEFAULT_PROVIDER_LIMIT_POLICY,
    isProviderLimitError,
    normalizeOpencodeEvent,
    retryNotice,
    shouldAbandonRetry,
    toOpencodeForm,
    toOpencodeModelRef,
    toOpencodePermission,
    type OpencodeFormDto,
    type OpencodePermissionDto,
    type OpencodeRetry,
    type OpencodeTokenUsage,
    type ProviderLimitPolicy,
} from "@/lib/ai/opencode-events"
import { BACKGROUND_REQUEST_TIMEOUT_MS, cancelBackgroundWork, hasBackgroundWork, sameBackgroundCounts, sessionBackgroundWork, sessionIsActive, type BackgroundWork } from "@/lib/ai/opencode-background"
import { isPermanentHttpStatus } from "@/lib/http-status"
import { SCHEDULE_TIMEZONE } from "@nandobfer/integracoes"

/**
 * Um turno de agente numa sessão longa do OpenCode (`@opencode/client`): troca agente/modelo, envia
 * a mensagem e acompanha os eventos até a execução terminar, repassando tudo pelo `publish`
 * informado. Genérico e SEM estado — serve à mesa de trabalho (`features/agentic`) e ao refinamento
 * de tarefas (`features/refinement`), que decidem o que fazer com o resultado.
 *
 * NÃO usa o `streamAi` (Vercel AI SDK): a sessão precisa sobreviver entre turnos e responder
 * permissões e perguntas (formulários), o que o `streamAi` não oferece.
 */

export interface TurnAgent {
    agent: string | null
    model: string | null
    variant: string | null
}

export interface TurnRequest {
    /** Identificador da execução (mesa ou refinamento) — usado só pelo `publish`. */
    id: string
    sessionId: string
    /** Rótulo curto da execução (ex.: "Planejando", "Refinando"). */
    stage: string
    title: string
    agent: TurnAgent
    text: string
    timeoutMs: number
    /** Abortado = interromper (botão Parar, exclusão, desligamento). */
    signal: AbortSignal
    /**
     * Reconexão: acompanha a execução em andamento na sessão SEM enviar prompt e SEM trocar
     * agente/modelo. Se a execução já terminou, o resultado é recuperado do histórico e fechado.
     */
    attach?: boolean
    /**
     * Instante (epoch ms) em que o turno começou; no modo `attach` delimita a execução acompanhada
     * (resultado do OpenCode só conta se ficou ocioso depois dele). Padrão: agora.
     */
    startedAt?: number
    /** Contexto do painel de consumo: origem (ex.: `agentic`, `refinement`) e referência. */
    consumption?: { origin: string; subject?: string | null }
    /**
     * Inclui a entrada completa das ferramentas (`rawInput`) nos eventos `tool`. Só para quem trata a
     * entrada antes de exibir ou gravar (Agente Maddox, que aplica o `redact` das ferramentas do Opex);
     * os demais (mesas, forks, revisões) recebem só o resumo cortado.
     */
    exposeRawToolInput?: boolean
    /** Id da mensagem no OpenCode, para conferir depois se ela chegou quando a resposta do envio se perde (OPE-280). */
    messageId?: string
    /** Arquivos anexados à mensagem (`uri` pode ser `data:<mime>;base64,…`), enviados junto do texto. */
    files?: readonly { uri: string; name: string }[]
    /**
     * Limite/cota do provedor: o turno desiste das novas tentativas do OpenCode (que respeitam o
     * `retry-after`, às vezes de horas), interrompe a execução e termina como falha do modelo
     * (`limited`), que o `runWithFallback` usa para seguir ao próximo modelo. Ausente, vale
     * `DEFAULT_PROVIDER_LIMIT_POLICY` (OPE-181): nenhum turno do app fica preso no `retry-after`.
     */
    providerLimit?: ProviderLimitPolicy
}

/** Evento neutro de um turno; quem publica decide o canal (barramento da mesa, etc.). */
export type TurnEvent =
    | { type: "turn"; stage: string; title: string; agent: string | null; model: string | null }
    | { type: "text"; text: string }
    | { type: "reasoning"; text?: string }
    | {
          type: "tool"
          id: string
          name: string
          state: "running" | "done" | "error"
          input?: string | null
          output?: string | null
          error?: string | null
          /** Entrada completa da chamada (quem publica decide o que exibir; pode conter segredos). */
          rawInput?: Record<string, unknown> | null
      }
    | { type: "tool-progress"; id: string; output: string }
    | { type: "notice"; level: "info" | "warn" | "error" | "success"; message: string }
    | { type: "permission"; permission: OpencodePermissionDto }
    | { type: "permission-replied"; id: string; decision: string }
    | { type: "form"; form: OpencodeFormDto }
    | { type: "form-closed"; id: string }
    /**
     * Trabalho em segundo plano que o turno aguarda (OPE-216): a execução terminou, mas a sessão ainda tem
     * subagentes, comandos ou outros jobs rodando. Tudo zerado = a espera acabou (a sessão acordou ou ficou quieta).
     */
    | { type: "background"; subagents: number; shells: number; other: number }
    | { type: "turn-end"; outcome: "succeeded" | "failed" | "interrupted"; message: string | null; durationMs: number; costUsd: number }

export interface TurnHooks {
    /** Publica o evento (barramento). Sem `publish`, a saída não vai a lugar nenhum. */
    publish?: (event: TurnEvent) => void
    onPermission?: (permission: OpencodePermissionDto) => void | Promise<void>
    onPermissionClosed?: (id: string) => void | Promise<void>
    onForm?: (form: OpencodeFormDto) => void | Promise<void>
    onFormClosed?: (id: string) => void | Promise<void>
    /** Cada pedaço de texto do agente (para acumular e extrair, ex.: a especificação). */
    onText?: (delta: string) => void | Promise<void>
    onStep?: (usage: { costUsd: number; tokens: OpencodeTokenUsage; stepId?: string }) => void | Promise<void>
    onMoved?: (directory: string) => void | Promise<void>
    /**
     * Começou a espera pelo trabalho em segundo plano (OPE-216): quem acumula o `onText` zera o acumulado, porque
     * o resultado do turno é o texto da execução final (a que vem depois da espera).
     */
    onSegment?: () => void | Promise<void>
    heartbeat?: () => void | Promise<void>
    /** Reconexão (`attach`): a sessão respondeu e o acompanhamento começou. */
    onAttached?: () => void
    /** Última conferência, imediatamente antes de enviar a mensagem do turno: lançar encerra o turno sem enviá-la (OPE-280). */
    beforePrompt?: () => Promise<void>
    /**
     * O OpenCode aceitou a mensagem do turno: a partir daqui um `steerAgentTurn` entra depois dela (OPE-280). Uma vez por
     * turno: na resposta do envio ou, com `messageId`, na entrega dela ao modelo, que vale mesmo se a resposta se perder.
     */
    onAccepted?: () => void
    /** Um item da caixa de entrada da sessão foi entregue ao modelo (o `inboxId` de um `steerAgentTurn`). */
    onInboxDelivered?: (inboxId: string) => void | Promise<void>
}

export interface TurnResult {
    outcome: "succeeded" | "failed" | "interrupted"
    /** Texto do agente neste turno (o plano, o resumo, o bloco JSON final…). */
    text: string
    message: string | null
    costUsd: number
    durationMs: number
    /**
     * Causa da falha: `model` = o modelo/provedor falhou (execução encerrada com erro pelo OpenCode,
     * modelo não selecionável ou mensagem recusada) — elegível a modelo de fallback; `other` = conexão,
     * sessão, tempo limite etc. Ausente quando o turno não falhou.
     */
    failure?: "model" | "other"
    /** A falha foi o limite de uso/cota do provedor (desistência das novas tentativas do OpenCode). */
    limited?: boolean
    /** O OpenCode recusou o pedido (modelo inexistente, credencial, pedido inválido): repetir igual não resolve. */
    refused?: boolean
    /**
     * Só com `messageId`: uma execução da sessão terminou, mas nem a resposta do envio nem o evento de entrega provaram que
     * a mensagem do turno chegou. Quem chamou confere pelo id antes de repeti-la.
     */
    unacknowledged?: boolean
    /**
     * Reconexão que nem começou porque o OpenCode não respondeu: nada se sabe da execução, que pode continuar na
     * sessão. Quem chamou tenta de novo em vez de dar o turno como falho.
     */
    unattached?: boolean
}

const HEARTBEAT_MS = 30_000
const RECONNECT_DELAY_MS = 2_000
const MAX_RECONNECTS = 30
const READY_TIMEOUT_MS = 3_000
/** Reconexão: prazo para os eventos do OpenCode começarem a chegar. */
const ATTACH_TIMEOUT_MS = 15_000
const INTERRUPT_GRACE_MS = 15_000
/** Nova leitura das pendências durante a espera (rede de segurança se a sessão não acordar). */
export const BACKGROUND_POLL_MS = 5_000
/** Leituras seguidas sem pendência (e sem execução) que encerram a espera. */
const QUIET_READS_TO_FINISH = 2
/** Releitura logo após o fim quando só a própria sessão aparece em execução (o mapa de ativas pode atrasar). */
const ACTIVE_RECHECK_MS = 500

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

const REFUSAL_TAGS: ReadonlySet<string> = new Set(["InvalidRequestError", "AgentNotFoundError", "ModelNotFoundError", "ProviderNotFoundError", "UnsupportedModelError", "UnauthorizedError", "ForbiddenError"])

/** Recusa que não passa sozinha, pelo tipo do erro do cliente (nunca pelo texto). Sem tipo conhecido = pode ser passageira. */
function isRefusal(error: unknown): boolean {
    const { _tag: tag, cause } = (error ?? {}) as { _tag?: unknown; cause?: { status?: unknown } }
    if (typeof tag === "string") return REFUSAL_TAGS.has(tag)
    return isPermanentHttpStatus(cause?.status)
}

/**
 * Reconstrói o texto do turno a partir do histórico da sessão (usado na reconexão: parte da saída
 * pode ter passado antes de reatarmos). Junta as partes de texto das mensagens do assistente
 * criadas depois de `sinceMs` (ou, sem marco, apenas a última). `null`: o OpenCode não respondeu (diferente de não haver texto).
 * `lastExecution` (OPE-216): só as mensagens depois da última entrega sintética (o resultado de um
 * subagente que acordou a sessão), ou seja, o texto da execução final do turno.
 */
async function recoverTurnText(client: OpencodeClient, sessionId: string, sinceMs: number, options: { lastExecution?: boolean; requireBoundary?: boolean } = {}): Promise<string | null> {
    try {
        const response = await client.message.list(options.lastExecution ? { sessionID: sessionId, order: "desc", limit: 100 } : { sessionID: sessionId, type: "assistant", order: "desc", limit: 50 }, { signal: AbortSignal.timeout(BACKGROUND_REQUEST_TIMEOUT_MS) })
        const all = [...(response.data ?? [])].reverse()
        let since = all
        if (options.lastExecution && sinceMs > 0) {
            const recent = all.filter((item) => (item.time?.created ?? 0) >= sinceMs)
            let boundary = -1
            recent.forEach((item, index) => {
                if (item.type === "synthetic") boundary = index
            })
            // `requireBoundary`: sem a entrega do resultado, a sessão não acordou — não há execução final.
            if (boundary < 0 && options.requireBoundary) return ""
            since = boundary >= 0 ? recent.slice(boundary + 1) : recent
        }
        const items = since.filter((item) => item.type === "assistant")
        const relevant = sinceMs > 0 ? items.filter((item) => (item.time?.created ?? 0) >= sinceMs) : []
        const chosen = relevant.length ? relevant : items.slice(-1)
        const parts = chosen
            .flatMap((item) => (item.type === "assistant" ? (item.content ?? []) : []))
            .filter((part) => part.type === "text")
            .map((part) => part.text)
        return joinTextBlocks(parts)
    } catch {
        return null
    }
}

/**
 * Estado atual da sessão para reconectar: em andamento, terminada durante a queda (com o desfecho)
 * ou sem nada a acompanhar. `get` resolvendo `null` = sessão inexistente; erro de rede/timeout vira
 * `unavailable` (transitório — não é o mesmo que sessão inexistente).
 */
export type AttachProbe =
    | { kind: "unavailable" }
    | { kind: "missing-session" }
    /** `background`: a execução terminou, mas a sessão aguarda trabalho em segundo plano (OPE-216). */
    | { kind: "running"; background?: BackgroundWork }
    | { kind: "finished"; outcome: TurnResult["outcome"]; message: string | null }
    | { kind: "idle" }

/** Confere o estado da sessão antes de acompanhar (attach): distingue "o que acompanhar" do "nada". */
export async function probeAttachSession(client: OpencodeClient, sessionId: string, startedAt: number): Promise<AttachProbe> {
    let info: Awaited<ReturnType<OpencodeClient["session"]["get"]>>
    try {
        info = await client.session.get({ sessionID: sessionId })
    } catch {
        return { kind: "unavailable" }
    }
    if (!info) return { kind: "missing-session" }
    let running = false
    try {
        // Método ausente numa versão antiga do cliente não é queda: cai no desfecho do `outcome`.
        if (typeof client.session.active === "function") {
            const active = await client.session.active()
            running = Boolean(active && (active as Record<string, unknown>)[sessionId])
        }
    } catch {
        return { kind: "unavailable" }
    }
    if (running) return { kind: "running" }
    // Parada, mas com subagentes/comandos rodando ou entrega pendente: o turno ainda não acabou.
    const background = await sessionBackgroundWork(client, sessionId)
    if (hasBackgroundWork(background)) return { kind: "running", background }
    // Sem a leitura completa não dá para saber se a sessão está quieta: o desfecho gravado pode ser só o anúncio da espera.
    if (!background.complete) return { kind: "unavailable" }
    if (info.outcome && (info.time?.idle ?? 0) >= startedAt) {
        return { kind: "finished", outcome: info.outcome, message: info.outcome === "failed" ? "O agente terminou com erro" : info.outcome === "interrupted" ? "Interrompido" : null }
    }
    return { kind: "idle" }
}

type End = { outcome: TurnResult["outcome"]; message: string | null; failure?: "model"; limited?: boolean; refused?: boolean; unattached?: boolean }

const retryTime = new Intl.DateTimeFormat("pt-BR", { timeZone: SCHEDULE_TIMEZONE, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })

/** Motivo da desistência: "Limite de uso do provedor em anthropic/opus (provider.rate-limit: …); o OpenCode só tentaria de novo em 03/11, 18:40". */
export function providerLimitMessage(retry: OpencodeRetry, model: string | null): string {
    const where = model ? ` em ${model}` : ""
    const detail = retry.error.type ? `${retry.error.type}: ${retry.error.message}` : retry.error.message
    const next = retry.at > 0 ? `; o OpenCode só tentaria de novo em ${retryTime.format(new Date(retry.at))}` : ""
    return `Limite de uso do provedor${where} (${detail})${next}`
}

/** Turnos acompanhados agora, por `request.id` (mesa, fork ou refinamento): quem pode receber mensagem no meio da execução. */
interface LiveTurn {
    client: OpencodeClient
    sessionId: string
    finished: () => boolean
    /** Envios de `steerAgentTurn` ainda sem resposta do OpenCode: o turno não fecha com sucesso antes deles. */
    sending: Set<Promise<unknown>>
}
const globalLive = globalThis as unknown as { __opencodeLiveTurns?: Map<string, LiveTurn> }
const liveTurns = (globalLive.__opencodeLiveTurns ??= new Map())

/** Há um turno em andamento (ainda não terminado) acompanhado com este id? */
export function isAgentTurnLive(id: string): boolean {
    const live = liveTurns.get(id)
    return Boolean(live && !live.finished())
}

/**
 * Mensagem do usuário no meio da execução em andamento (`delivery: "steer"`): entra como contexto do
 * turno atual, sem interromper nem abrir turno novo. `false` = não há turno vivo com esse id (terminou
 * ou está trocando de etapa) e nada foi enviado. `files`: anexos da mensagem (`data:` URI), como no turno.
 * `inboxId`: id do item na caixa de entrada (`msg_…`), para acompanhar a entrega (`onInboxDelivered`).
 */
export async function steerAgentTurn(id: string, text: string, files: readonly { uri: string; name: string }[] = [], inboxId?: string): Promise<boolean> {
    const live = liveTurns.get(id)
    if (!live || live.finished()) return false
    const attached = files.length ? { files: files.map((file) => ({ uri: file.uri, name: file.name })) } : {}
    const sending = live.client.session.prompt({ sessionID: live.sessionId, text, delivery: "steer", ...attached, ...(inboxId ? { id: inboxId } : {}) })
    live.sending.add(sending)
    try {
        await sending
    } finally {
        live.sending.delete(sending)
    }
    return true
}

export async function runAgentTurn(client: OpencodeClient, request: TurnRequest, hooks: TurnHooks = {}): Promise<TurnResult> {
    const { sessionId } = request
    const attach = request.attach === true
    const startedAt = request.startedAt ?? Date.now()
    const beginAt = Date.now()
    const providerLimit = request.providerLimit ?? DEFAULT_PROVIDER_LIMIT_POLICY
    const publish = (event: TurnEvent) => hooks.publish?.(event)
    // Na reconexão não há cabeçalho de turno novo (a execução é a mesma); só as alterações de estado.
    if (!attach) publish({ type: "turn", stage: request.stage, title: request.title, agent: request.agent.agent, model: request.agent.model })

    let text = ""
    // Bloco de texto atual: um delta de outra parte/mensagem, ou depois de um evento que não é texto,
    // começa em linha nova no texto do turno (a saída publicada segue com o delta original).
    let lastTextBlock: string | null = null
    let textBoundary = false
    // Execução atual do turno (OPE-216): o texto dela começa em `segmentStart`; o resultado é o da execução final.
    let segmentStart = 0
    let costUsd = 0
    const toolNames = new Map<string, string>()
    const toolInputs = new Map<string, string | null>()
    const toolRawInputs = new Map<string, Record<string, unknown>>()
    const rawOf = (id: string) => (request.exposeRawToolInput ? { rawInput: toolRawInputs.get(id) ?? null } : {})
    // Pendências vivas NESTE acompanhamento (dedupe por id): nem o evento ao vivo nem a releitura do
    // estado (reconexão) publicam duas vezes a mesma pergunta/permissão.
    const liveForms = new Map<string, OpencodeFormDto>()
    const livePermissions = new Map<string, OpencodePermissionDto>()

    const emitForm = async (form: OpencodeFormDto) => {
        if (liveForms.has(form.id)) return
        liveForms.set(form.id, form)
        publish({ type: "form", form })
        await hooks.onForm?.(form)
    }
    const emitPermission = async (permission: OpencodePermissionDto) => {
        if (livePermissions.has(permission.id)) return
        livePermissions.set(permission.id, permission)
        publish({ type: "permission", permission })
        await hooks.onPermission?.(permission)
    }
    const closeForm = async (id: string) => {
        if (!liveForms.delete(id)) return
        publish({ type: "form-closed", id })
        await hooks.onFormClosed?.(id)
    }
    const closePermission = async (id: string) => {
        if (!livePermissions.delete(id)) return
        await hooks.onPermissionClosed?.(id)
    }

    /**
     * Relê as pendências da sessão e publica só o que ainda não foi emitido neste acompanhamento — o
     * SSE é ao vivo, então o que nasceu num buraco de conexão nunca chegou. O que saiu da lista
     * (respondido/dispensado em outro lugar durante a queda) é fechado aqui. Falha de leitura é
     * transitória: mantém o que já foi emitido e tenta de novo na próxima reconexão.
     */
    const syncSessionPending = async (): Promise<boolean> => {
        let forms: unknown[]
        let permissions: unknown[]
        try {
            ;[forms, permissions] = await Promise.all([client.session.form.list({ sessionID: sessionId }), client.permission.list({ sessionID: sessionId })])
        } catch {
            return false
        }
        const formIds = new Set<string>()
        for (const raw of forms) {
            const form = toOpencodeForm(raw)
            if (!form) continue
            formIds.add(form.id)
            await emitForm(form)
        }
        for (const id of [...liveForms.keys()]) if (!formIds.has(id)) await closeForm(id)
        const permissionIds = new Set<string>()
        for (const raw of permissions) {
            const permission = toOpencodePermission(raw)
            if (!permission) continue
            permissionIds.add(permission.id)
            await emitPermission(permission)
        }
        for (const id of [...livePermissions.keys()]) if (!permissionIds.has(id)) await closePermission(id)
        return true
    }

    // Agente e modelo da etapa (a sessão é a mesma do início ao fim). Na reconexão, preserva o que já está na sessão.
    if (!attach) {
        try {
            if (request.agent.agent) await client.session.switchAgent({ sessionID: sessionId, agent: request.agent.agent })
            if (request.agent.model) await client.session.switchModel({ sessionID: sessionId, model: toOpencodeModelRef(request.agent.model, request.agent.variant) })
        } catch (error) {
            const result: TurnResult = { outcome: "failed", text: "", message: `Não foi possível selecionar o agente/modelo: ${message(error)}`, costUsd: 0, durationMs: Date.now() - beginAt, failure: "model", ...(isRefusal(error) ? { refused: true } : {}) }
            publish({ type: "turn-end", outcome: "failed", message: result.message, durationMs: result.durationMs, costUsd: 0 })
            return result
        }
    }

    let interruptRequested = false
    // Parar do usuário (o abort chega antes do fim da desistência por limite, que espera até 15 s).
    let userStop = false
    // Limite/cota do provedor: fim já decidido, aguardando a execução parar no OpenCode.
    let limitEnd: End | null = null
    /** Fim da desistência: o Parar do usuário manda mais que o limite (a mesa fica "interrompida", não falha). */
    const limitFinish = (end: End): End => (userStop ? { outcome: "interrupted", message: request.signal.reason instanceof Error ? request.signal.reason.message : "Interrompido" } : end)
    const abandonForLimit = async (retry: OpencodeRetry) => {
        const reason = providerLimitMessage(retry, request.agent.model)
        interruptRequested = true
        limitEnd = { outcome: "failed", message: reason, failure: "model", limited: true }
        publish({ type: "notice", level: "warn", message: `${reason}. Desistindo das novas tentativas do OpenCode.` })
        const end = limitEnd
        setTimeout(() => finish(limitFinish(end)), INTERRUPT_GRACE_MS).unref?.()
        await client.session.interrupt({ sessionID: sessionId }).catch(() => undefined)
    }

    let resolveEnd: (end: End) => void = () => undefined
    const ended = new Promise<End>((resolve) => {
        resolveEnd = resolve
    })
    let finished = false
    const finish = (end: End) => {
        if (finished) return
        finished = true
        resolveEnd(end)
    }

    // Prova de que a mensagem do turno chegou (OPE-280): o SSE e a resposta do envio vêm em qualquer ordem.
    let promptAccepted = false
    const acceptPrompt = () => {
        if (promptAccepted) return
        promptAccepted = true
        hooks.onAccepted?.()
    }
    /** O fim de uma execução da sessão já foi visto (o turno pode ainda estar conferindo o segundo plano). */
    let executionEnded = false

    const live: LiveTurn = { client, sessionId, finished: () => finished, sending: new Set() }
    liveTurns.set(request.id, live)

    // Espera pelo trabalho em segundo plano (OPE-216): a execução terminou, mas a sessão ainda tem
    // subagentes/comandos rodando ou entrega pendente — o OpenCode acorda a sessão numa execução nova.
    let waiting = false
    let shown = { subagents: 0, shells: 0, other: 0 }
    let quietReads = 0
    // Uma releitura por vez: eventos `job` seguidos e o relógio não empilham leituras.
    let polling = false
    // Houve espera neste turno: o texto anterior a ela não é o resultado (é o anúncio).
    let waited = false
    let waitPoll: ReturnType<typeof setInterval> | null = null
    // A espera fechou pelas leituras, sem ver a sessão acordar (ex.: SSE caiu no meio): o texto final vem do histórico.
    let quietFinish = false
    const showBackground = (work: Pick<BackgroundWork, "subagents" | "shells" | "other">) => {
        const next = { subagents: work.subagents, shells: work.shells, other: work.other }
        if (sameBackgroundCounts(next, shown)) return
        shown = next
        publish({ type: "background", ...next })
    }
    const stopWaiting = () => {
        waiting = false
        quietReads = 0
        if (waitPoll) clearInterval(waitPoll)
        waitPoll = null
        showBackground({ subagents: 0, shells: 0, other: 0 })
    }
    /** Só a própria sessão em execução conta como pendência: ela acordou e a execução nova vem pelo SSE. */
    const ownRunning = () => sessionIsActive(client, sessionId)
    /**
     * Relê as pendências na espera. Só a leitura do relógio (`fromTimer`, a cada `BACKGROUND_POLL_MS`) conta para
     * fechar a espera: o evento `job` apenas atualiza a contagem exibida (dois subagentes que terminam juntos não
     * fecham o turno antes de o OpenCode entregar o resultado).
     */
    const pollWaiting = async (fromTimer: boolean) => {
        if (!waiting || finished || interruptRequested || polling) return
        polling = true
        try {
            const work = await sessionBackgroundWork(client, sessionId)
            if (!waiting || finished || interruptRequested) return
            if (work.ok && (hasBackgroundWork(work) || (await ownRunning()))) {
                quietReads = 0
                // A caixa de entrada não entra na contagem exibida (é o resultado já a caminho da sessão).
                if (hasBackgroundWork({ ...work, inbox: 0 })) showBackground(work)
                return
            }
            if (!fromTimer || !waiting || finished || interruptRequested) return
            // Reconexão ainda sem eventos: uma leitura sem resposta não prova que o trabalho acabou.
            if (attach && !connected && !work.complete) return
            // O job acabou e a sessão não acordou: depois de leituras seguidas sem nada, o turno fecha.
            if (live.sending.size) return
            if (++quietReads >= QUIET_READS_TO_FINISH) {
                quietFinish = true
                stopWaiting()
                finish({ outcome: "succeeded", message: null })
            }
        } finally {
            polling = false
        }
    }
    const enterWaiting = (work: BackgroundWork) => {
        waiting = true
        waited = true
        quietReads = 0
        // O texto que vier daqui em diante é o da execução seguinte (a final, se não houver outra espera).
        segmentStart = text.length
        lastTextBlock = null
        // Quem acumula o `onText` descarta o texto anterior (o anúncio): o resultado é o que vier depois.
        void Promise.resolve(hooks.onSegment?.()).catch(() => undefined)
        // Só a entrega pendente ou a própria sessão rodando: não há contagem a exibir (a execução nova já vem).
        if (hasBackgroundWork({ ...work, inbox: 0 })) showBackground(work)
        if (!waitPoll) {
            waitPoll = setInterval(() => void pollWaiting(true).catch(() => undefined), BACKGROUND_POLL_MS)
            waitPoll.unref?.()
        }
    }
    /** Fim de uma execução com sucesso: termina o turno só com a sessão quieta. */
    const settleOrWait = async (): Promise<void> => {
        // Mensagem a caminho da sessão: fechar agora deixaria a execução que ela abre sem ninguém acompanhando.
        if (live.sending.size) await Promise.race([Promise.allSettled([...live.sending]), sleep(BACKGROUND_REQUEST_TIMEOUT_MS)])
        const sentBefore = new Set(live.sending)
        let work = await sessionBackgroundWork(client, sessionId)
        let running = !hasBackgroundWork(work) && (await ownRunning())
        if (running) {
            // O mapa de sessões ativas pode atrasar um instante em relação ao evento de fim: confere de novo.
            await sleep(ACTIVE_RECHECK_MS)
            work = await sessionBackgroundWork(client, sessionId)
            running = !hasBackgroundWork(work) && (await ownRunning())
        }
        if (finished) return
        if (attach && !connected && !work.complete && !hasBackgroundWork(work)) {
            finishUnattached()
            return
        }
        if (!work.ok) publish({ type: "notice", level: "warn", message: "Não foi possível conferir o trabalho em segundo plano da sessão do OpenCode; o turno foi dado como concluído" })
        if (work.ok && (hasBackgroundWork(work) || running)) {
            enterWaiting(work)
            return
        }
        // Um envio começou durante as leituras: confere de novo (o que não respondeu no prazo não segura o turno).
        if ([...live.sending].some((item) => !sentBefore.has(item))) return settleOrWait()
        if (waiting) stopWaiting()
        finish({ outcome: "succeeded", message: null })
    }

    const subscription = new AbortController()
    let readyResolve: () => void = () => undefined
    const ready = new Promise<void>((resolve) => {
        readyResolve = resolve
    })
    /** Os eventos do OpenCode já chegaram alguma vez neste turno. */
    let connected = false
    void ready.then(() => {
        connected = true
    })
    let attachTimer: ReturnType<typeof setTimeout> | null = null
    const finishUnattached = () => finish(request.signal.aborted ? { outcome: "interrupted", message: "Interrompido" } : { outcome: "failed", message: "Não foi possível falar com o OpenCode para reconectar", unattached: true })

    const handle = async (raw: unknown) => {
        const event = normalizeOpencodeEvent(raw, sessionId)
        if (!event) return
        if (event.kind !== "text" && event.kind !== "inbox-delivered") textBoundary = true
        switch (event.kind) {
            case "text": {
                const newBlock = event.block ? event.block !== lastTextBlock : textBoundary
                const appended = appendTextDelta(text, event.delta, newBlock)
                text = appended.text
                if (event.block) lastTextBlock = event.block
                textBoundary = false
                publish({ type: "text", text: event.delta })
                await hooks.onText?.(appended.piece)
                break
            }
            case "reasoning":
                publish(event.delta ? { type: "reasoning", text: event.delta } : { type: "reasoning" })
                break
            case "tool-start":
                toolNames.set(event.id, event.name)
                publish({ type: "tool", id: event.id, name: event.name, state: "running" })
                break
            case "tool-called": {
                const input = describeToolInput(event.input)
                toolInputs.set(event.id, input)
                if (request.exposeRawToolInput) toolRawInputs.set(event.id, event.input)
                publish({ type: "tool", id: event.id, name: toolNames.get(event.id) ?? "ferramenta", state: "running", input, ...rawOf(event.id) })
                break
            }
            case "tool-progress":
                if (event.output) publish({ type: "tool-progress", id: event.id, output: event.output.slice(-20_000) })
                break
            case "tool-done":
                publish({ type: "tool", id: event.id, name: toolNames.get(event.id) ?? "ferramenta", state: "done", input: toolInputs.get(event.id) ?? null, ...rawOf(event.id), output: event.output })
                break
            case "tool-error":
                publish({ type: "tool", id: event.id, name: toolNames.get(event.id) ?? "ferramenta", state: "error", input: toolInputs.get(event.id) ?? null, ...rawOf(event.id), output: event.output || null, error: event.message })
                break
            case "step":
                costUsd += event.costUsd
                await hooks.onStep?.({ costUsd: event.costUsd, tokens: event.tokens, stepId: event.stepId ?? undefined })
                if (request.consumption && event.stepId) {
                    await recordAiConsumption({
                        dedupKey: `session:${request.consumption.origin}:${request.id}:${event.stepId}`,
                        provider: "opencode",
                        origin: request.consumption.origin,
                        subject: request.consumption.subject ?? null,
                        model: request.agent.model ?? "",
                        inputTokens: event.tokens.input,
                        outputTokens: event.tokens.output,
                        totalTokens: event.tokens.input + event.tokens.output + event.tokens.reasoning,
                        costUsd: event.costUsd,
                        // OPE-205: `inputTokens` segue a entrada sem cache do OpenCode; o cache vai separado.
                        tokenDetails: tokenDetailsOf(tokensFromOpencode(event.tokens)),
                    })
                }
                break
            case "notice":
                publish({ type: "notice", level: "warn", message: event.message })
                break
            case "retry":
                publish({ type: "notice", level: "warn", message: retryNotice(event) })
                if (!attach && !limitEnd && shouldAbandonRetry(event, Date.now(), providerLimit)) await abandonForLimit(event)
                break
            case "permission":
                await emitPermission(event.permission)
                break
            case "permission-replied":
                await closePermission(event.id)
                break
            case "form":
                await emitForm(event.form)
                break
            case "form-closed":
                await closeForm(event.id)
                break
            case "moved":
                publish({ type: "notice", level: "info", message: `Sessão movida para ${event.directory}` })
                await hooks.onMoved?.(event.directory)
                break
            case "start":
                // A sessão acordou com o resultado do trabalho em segundo plano: começa a execução final (o resultado do turno).
                if (waiting) stopWaiting()
                break
            case "job":
                if (waiting) await pollWaiting(false)
                break
            case "inbox-delivered":
                if (event.id === request.messageId) acceptPrompt()
                await hooks.onInboxDelivered?.(event.id)
                break
            case "end":
                executionEnded = true
                // Desistência por limite: o fim (interrompido) que vier é o da interrupção pedida aqui.
                if (limitEnd) finish(limitFinish(limitEnd))
                else if (event.outcome === "succeeded" && !interruptRequested) await settleOrWait()
                else
                    finish(event.outcome === "succeeded" ? { outcome: "succeeded", message: null } : event.outcome === "failed" ? { outcome: "failed", message: event.message, failure: "model", ...(event.error && !attach && isProviderLimitError(event.error) ? { limited: true } : {}) } : { outcome: "interrupted", message: event.reason === "user" ? "Interrompido" : `Interrompido (${event.reason})` })
                break
        }
    }

    // Assinatura do SSE com reconexão; ao reconectar, relê as pendências do buraco e confere se a execução terminou no intervalo.
    const pump = (async () => {
        let attempts = 0
        let dropped = false
        while (!finished && !subscription.signal.aborted) {
            try {
                const iterable = client.event.subscribe({ signal: subscription.signal, onActivity: readyResolve })
                let first = true
                for await (const raw of iterable) {
                    readyResolve()
                    attempts = 0
                    if (first) {
                        first = false
                        // Voltou depois de uma queda: o que foi criado no buraco nunca chegou pelo SSE.
                        if (dropped) await syncSessionPending().catch(() => undefined)
                    }
                    await handle(raw).catch(() => undefined)
                    if (finished) break
                }
            } catch {
                // queda do stream: tenta de novo
            }
            dropped = true
            if (finished || subscription.signal.aborted) break
            if (++attempts > MAX_RECONNECTS) {
                finish({ outcome: "failed", message: "Conexão com o OpenCode perdida durante a execução" })
                break
            }
            await sleep(RECONNECT_DELAY_MS)
            const info = await client.session.get({ sessionID: sessionId }).catch(() => null)
            if (!finished && limitEnd && info?.outcome) finish(limitFinish(limitEnd))
            else if (!finished && !waiting && info?.outcome && (info.time.idle ?? 0) >= startedAt && !(await ownRunning())) {
                executionEnded = true
                publish({ type: "notice", level: "warn", message: "A conexão com o OpenCode caiu; parte da saída pode não ter sido exibida" })
                // Terminou com sucesso durante a queda: só fecha com a sessão quieta (pode estar aguardando subagentes).
                if (info.outcome === "succeeded" && !interruptRequested) await settleOrWait()
                else finish({ outcome: info.outcome, message: info.outcome === "failed" ? "O agente terminou com erro" : info.outcome === "interrupted" ? "Interrompido" : null, ...(info.outcome === "failed" ? { failure: "model" as const } : {}) })
            }
        }
    })()

    const heartbeat = setInterval(() => void Promise.resolve(hooks.heartbeat?.()).catch(() => undefined), HEARTBEAT_MS)
    heartbeat.unref?.()

    const interrupt = async (reason: string) => {
        if (request.signal.aborted) userStop = true
        if (interruptRequested || finished) return
        interruptRequested = true
        // A folga e o fim na espera vêm antes das chamadas: um host que não responde não prende o Parar.
        setTimeout(() => finish({ outcome: "interrupted", message: reason }), INTERRUPT_GRACE_MS).unref?.()
        // Na espera não há execução para o OpenCode encerrar: o turno fecha na hora.
        if (waiting) {
            stopWaiting()
            finish({ outcome: "interrupted", message: reason })
        }
        // Parar também encerra os subagentes e comandos em segundo plano da sessão (OPE-216).
        await Promise.all([client.session.interrupt({ sessionID: sessionId }, { signal: AbortSignal.timeout(BACKGROUND_REQUEST_TIMEOUT_MS) }).catch(() => undefined), cancelBackgroundWork(client, sessionId)])
    }
    const onAbort = () => void interrupt(request.signal.reason instanceof Error ? request.signal.reason.message : "Interrompido")
    request.signal.addEventListener("abort", onAbort, { once: true })
    const timeout = setTimeout(() => void interrupt(`Tempo limite (${Math.round(request.timeoutMs / 60_000)} min) atingido`), request.timeoutMs)
    timeout.unref?.()

    // Reconexão: confere o estado da sessão ANTES de acompanhar. Se a execução já terminou, recupera o
    // resultado do histórico; se não há execução em andamento, não há o que reconectar.
    if (attach) {
        const probe = await probeAttachSession(client, sessionId, startedAt)
        if (probe.kind === "missing-session") {
            finish({ outcome: "failed", message: "A sessão do OpenCode não existe mais; reconectar não é possível (use Tentar novamente para criar outra)" })
        } else if (probe.kind === "unavailable") {
            finishUnattached()
        } else if (probe.kind === "idle") {
            finish({ outcome: "interrupted", message: "Não há execução em andamento nesta sessão do OpenCode" })
        } else {
            // Perguntas e permissões que ficaram pendentes durante a queda: relê do estado da sessão.
            await syncSessionPending()
            if (probe.kind === "finished") {
                const recovered = await recoverTurnText(client, sessionId, startedAt, { lastExecution: true })
                // Sem o histórico, o resultado pareceria vazio: a reconexão fica para outra tentativa.
                if (recovered === null) finishUnattached()
                else {
                    text = recovered
                    finish({ outcome: probe.outcome, message: probe.message })
                }
            } else if (probe.background) {
                // A sessão está parada aguardando o trabalho em segundo plano: o acompanhamento começa na espera.
                enterWaiting(probe.background)
            }
            if (!finished) {
                // Só acompanha de fato com os eventos chegando: sem eles, a sessão seguiria sem ninguém a ouvir.
                attachTimer = setTimeout(finishUnattached, ATTACH_TIMEOUT_MS)
                attachTimer.unref?.()
                void ready.then(() => {
                    if (attachTimer) clearTimeout(attachTimer)
                    if (!finished) hooks.onAttached?.()
                })
            }
        }
    }

    /** `beforePrompt` liberou o envio e o turno não foi parado durante a conferência. */
    const allowed = async (beforePrompt: () => Promise<void>) => {
        try {
            await beforePrompt()
        } catch (error) {
            finish({ outcome: "failed", message: message(error) })
        }
        if (request.signal.aborted) finish({ outcome: "interrupted", message: "Interrompido antes de começar" })
        return !finished
    }

    try {
        await Promise.race([ready, sleep(READY_TIMEOUT_MS)])
        if (request.signal.aborted) finish({ outcome: "interrupted", message: "Interrompido antes de começar" })
        else if (!attach && (!hooks.beforePrompt || (await allowed(hooks.beforePrompt)))) {
            try {
                const files = request.files?.length ? { files: request.files.map((file) => ({ uri: file.uri, name: file.name })) } : {}
                await client.session.prompt({ sessionID: sessionId, text: request.text, ...files, ...(request.messageId ? { id: request.messageId } : {}) })
                acceptPrompt()
            } catch (error) {
                // A resposta do envio se perdeu, mas a mensagem chegou ou a execução já terminou: quem decide o fim é ela.
                const arrived = request.messageId !== undefined && (promptAccepted || executionEnded)
                if (!arrived) finish({ outcome: "failed", message: `O OpenCode recusou a mensagem: ${message(error)}`, failure: "model", ...(isRefusal(error) ? { refused: true } : {}) })
            }
        }
        const end = await ended
        if (waiting) stopWaiting()
        // Resultado = texto da execução final (depois da espera pelo segundo plano). Com espera e sem texto depois
        // dela, o resultado fica vazio: o texto anterior é o anúncio ("fecho quando chegarem"), nunca o resultado.
        const finalText = text.slice(segmentStart).replace(/^\s+/, "")
        let resultText = finalText.trim() ? finalText : waited ? "" : text
        // Reconectado (ou espera fechada sem ver a sessão acordar): recupera a execução final do histórico.
        if ((attach || quietFinish) && end.outcome === "succeeded") {
            const recovered = await recoverTurnText(client, sessionId, startedAt, { lastExecution: true, requireBoundary: quietFinish })
            if (recovered) resultText = recovered
        }
        const durationMs = Date.now() - beginAt
        if (!end.unattached) publish({ type: "turn-end", outcome: end.outcome, message: end.message, durationMs, costUsd })
        return { outcome: end.outcome, text: resultText, message: end.message, costUsd, durationMs, ...(end.outcome === "failed" ? { failure: attach ? "other" : (end.failure ?? "other") } : {}), ...(end.limited ? { limited: true } : {}), ...(end.refused ? { refused: true } : {}), ...(request.messageId !== undefined && executionEnded && !promptAccepted ? { unacknowledged: true } : {}), ...(end.unattached ? { unattached: true } : {}) }
    } finally {
        if (liveTurns.get(request.id) === live) liveTurns.delete(request.id)
        if (waitPoll) clearInterval(waitPoll)
        if (attachTimer) clearTimeout(attachTimer)
        clearInterval(heartbeat)
        clearTimeout(timeout)
        request.signal.removeEventListener("abort", onAbort)
        subscription.abort()
        await pump.catch(() => undefined)
    }
}
