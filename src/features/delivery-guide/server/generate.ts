import { isSessionNotFoundError } from "@opencode/client"
import { DEFAULT_PROVIDER_LIMIT_POLICY } from "@/lib/ai/opencode-events"
import { runAgentTurn, type TurnResult } from "@/lib/ai/opencode-run"
import { loggerFor } from "@/lib/logger"
import { shellQuote } from "@/features/agentic/preview-backup"
import { fallbackNotice, runWithFallback } from "@/features/agentic/server/model-fallback"
import { publishAgentic } from "@/features/agentic/server/centrals"
import type { AgentConfig } from "@/features/agentic/schemas"
import { withTimeout } from "@/features/architect-agent/server/generate"
import { runHostCommandFull } from "@/features/sentinel-agent/server/host-shell"
import { HEARTBEAT_INTERVAL_MS } from "@/features/routine-agents/heartbeat-rules"
import { getTask } from "@/features/tasks/server/service"
import { getOpencodeClient, type OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { DELIVERY_GUIDE_CONSUMPTION_ORIGIN, DELIVERY_GUIDE_TIMEOUT_MS } from "../constants"
import { parseGuide, technicalItems } from "../parse"
import { decideGuidePermission, DELIVERY_GUIDE_REJECT_MESSAGE, DELIVERY_GUIDE_SESSION_PERMISSIONS } from "../permission-policy"
import { buildContentRepairPrompt, buildFormatRepairPrompt, buildGuideInstructions, buildGuidePrompt } from "../prompt"
import type { RawGuideItem } from "../schemas"
import { checkItems, rejectedStillCited, type CheckedItem } from "./check"
import { DeliveryGuide, type IDeliveryGuide } from "./models"
import { registerRun, releaseRun } from "./registry"

/**
 * Geração do guia de uma versão do código (SOMENTE servidor): sessão própria do OpenCode, só leitura, sobre a
 * árvore congelada. Roda em paralelo à mesa, nunca toca na etapa dela e nunca lança: a falha fica no próprio guia.
 * Toda gravação exige o `runId` da execução, então uma resposta atrasada não substitui um guia mais novo.
 */

const log = loggerFor({ module: "delivery-guide" })
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300)
const DELETE_TIMEOUT_MS = 15_000

export interface GuideRunContext {
    centralId: string
    /** Repositório que tem a árvore: a central, com o worktree de reserva. */
    directories: string[]
    agent: AgentConfig
    instructions: string
    plan: string | null
    title: string
    plugin: boolean
}

export async function removeSession(client: OpencodeClient, sessionId: string): Promise<boolean> {
    try {
        await client.session.remove({ sessionID: sessionId }, { signal: AbortSignal.timeout(DELETE_TIMEOUT_MS) })
        return true
    } catch (error) {
        if (isSessionNotFoundError(error)) return true
        log.warn({ err: errorText(error), sessionId }, "[guia] falha ao excluir a sessão do OpenCode")
        return false
    }
}

/** Exclui as sessões que sobraram de gerações encerradas da mesa. */
export async function removeLeftoverSessions(client: OpencodeClient, workbenchId: string, options: { includeRunning?: string } = {}): Promise<void> {
    const docs = await DeliveryGuide.find({ workbenchId }).lean()
    for (const doc of docs) {
        if (doc.state === "generating" && String(doc._id) !== options.includeRunning) continue
        for (const session of doc.sessions ?? []) if (await removeSession(client, session)) await DeliveryGuide.updateOne({ _id: doc._id }, { $pull: { sessions: session } })
    }
}

/** Primeiro diretório cujo repositório tem a árvore da versão. */
async function repositoryWith(client: OpencodeClient, tree: string, base: string, directories: string[], signal: AbortSignal): Promise<string> {
    for (const directory of directories) {
        const probe = await runHostCommandFull(client, directory, `git cat-file -e ${shellQuote(`${tree}^{tree}`)} && git cat-file -e ${shellQuote(`${base}^{commit}`)}`, { maxBytes: 2_000, timeoutMs: 15_000, signal }).catch((error: unknown) => {
            if (signal.aborted) throw error
            return null
        })
        if (probe?.exitCode === 0) return directory
    }
    throw new Error("O código desta versão não está mais disponível no repositório")
}

export async function runDeliveryGuide(guide: IDeliveryGuide, context: GuideRunContext): Promise<void> {
    const { runId, workbenchId } = guide
    const own = { _id: guide._id, runId }
    const running = { ...own, state: "generating" as const }
    const controller = registerRun(runId, workbenchId)
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(DELIVERY_GUIDE_TIMEOUT_MS)])
    const deadline = Date.now() + DELIVERY_GUIDE_TIMEOUT_MS
    const publish = () => publishAgentic({ centralId: context.centralId, workbenchId, taskId: guide.taskId })
    // Outra instância pode ter assumido (ou substituído) a geração: o batimento sem efeito encerra esta.
    const beat = setInterval(() => {
        void DeliveryGuide.updateOne(running, { $set: { heartbeatAt: new Date() } })
            .then((result) => {
                if (result.matchedCount === 0) controller.abort()
            })
            .catch(() => undefined)
    }, HEARTBEAT_INTERVAL_MS)
    beat.unref?.()
    const finish = async (set: Partial<IDeliveryGuide>): Promise<boolean> => {
        const result = await DeliveryGuide.updateOne(running, { $set: { ...set, finishedAt: new Date() } })
        if (result.matchedCount === 0) {
            log.info({ workbenchId, runId }, "[guia] resposta atrasada descartada")
            return false
        }
        await publish()
        return true
    }

    let client: OpencodeClient | null = null
    let sessionId: string | null = null
    try {
        const opencode = await withTimeout(getOpencodeClient(), "O OpenCode", signal)
        client = opencode
        await removeLeftoverSessions(opencode, workbenchId, { includeRunning: String(guide._id) })
        const directory = await repositoryWith(opencode, guide.tree, guide.base, context.directories, signal)
        const task = await getTask(guide.taskId).catch(() => null)
        const session = await opencode.session.create(
            { title: `Guia da entrega · ${guide.taskCode}`.slice(0, 120), location: { directory }, metadata: { app: "opex", kind: "delivery-guide", workbenchId, runId }, permissions: [...DELIVERY_GUIDE_SESSION_PERMISSIONS] },
            { signal },
        )
        const sid = session.id
        sessionId = sid
        await DeliveryGuide.updateOne({ _id: guide._id }, { $addToSet: { sessions: sid } })

        const turn = (text: string): Promise<TurnResult> =>
            runWithFallback(
                context.agent,
                text,
                (agent, body) =>
                    runAgentTurn(
                        opencode,
                        {
                            id: `delivery-guide:${String(guide._id)}`,
                            sessionId: sid,
                            stage: "delivery-guide",
                            title: "Guia da entrega",
                            agent,
                            text: body,
                            timeoutMs: Math.max(1_000, deadline - Date.now()),
                            signal,
                            consumption: { origin: DELIVERY_GUIDE_CONSUMPTION_ORIGIN, subject: workbenchId },
                            providerLimit: DEFAULT_PROVIDER_LIMIT_POLICY,
                        },
                        {
                            onPermission: async (permission) => {
                                const decision = decideGuidePermission(permission, { tree: guide.tree, base: guide.base })
                                await opencode.permission.reply({ sessionID: sid, requestID: permission.id, decision, ...(decision === "reject" ? { message: DELIVERY_GUIDE_REJECT_MESSAGE } : {}) }).catch(() => undefined)
                            },
                            onForm: async (form) => {
                                await opencode.session.form.cancel({ sessionID: sid, formID: form.id }).catch(() => undefined)
                            },
                            onStep: async ({ costUsd, tokens }) => {
                                await DeliveryGuide.updateOne(own, { $inc: { "usage.costUsd": costUsd, "usage.inputTokens": tokens.input, "usage.outputTokens": tokens.output, "usage.reasoningTokens": tokens.reasoning } })
                            },
                        },
                    ),
                {
                    signal,
                    onSwitch: async (change) => {
                        log.warn({ workbenchId, from: change.from.model, to: change.to.model }, `[guia] ${fallbackNotice(change)}`)
                        await DeliveryGuide.updateOne(own, { $set: { model: change.to.model } })
                    },
                },
            )
        const ask = async (text: string): Promise<string> => {
            const result = await turn(text)
            if (result.outcome !== "succeeded") throw new Error(result.message ?? "O agente não concluiu o guia")
            return result.text
        }
        const check = (items: RawGuideItem[]): Promise<CheckedItem[]> => checkItems(opencode, { directory, tree: guide.tree, items, plugin: context.plugin }, signal)

        const prompt = buildGuidePrompt({ code: guide.taskCode, title: context.title, description: task?.description ?? null, technicalSpec: task?.technicalSpec ?? null, plan: context.plan, base: guide.base, tree: guide.tree, plugin: context.plugin })
        let parsed = parseGuide(await ask(`${buildGuideInstructions(context.instructions)}\n\n---\n\n${prompt}`))
        if (!parsed.ok) parsed = parseGuide(await ask(buildFormatRepairPrompt(parsed.error)))
        if (!parsed.ok) throw new Error(`O agente não devolveu um guia válido (${parsed.error})`)

        let checked = await check(parsed.items)
        const unconfirmed = checked.filter((entry) => entry.unconfirmed.length).map((entry) => ({ title: entry.item.title, names: entry.unconfirmed }))
        const technical = technicalItems(parsed.items)
        if (unconfirmed.length || technical.length) {
            // Uma correção só; se ela falhar, vale a primeira resposta, sem os itens que não passaram na conferência.
            const corrected = parseGuide(await ask(buildContentRepairPrompt({ unconfirmed, technical })).catch(() => ""))
            const rejected = [...new Set(unconfirmed.flatMap((entry) => entry.names))]
            if (corrected.ok) {
                const raw = corrected.items
                checked = (await check(raw)).map((entry, index) => ({ ...entry, unconfirmed: [...new Set([...entry.unconfirmed, ...rejectedStillCited(raw[index]!, entry.unconfirmed, rejected, entry.closeIcon)])] }))
            }
        }
        // Instrução que manda usar um controle que não existe não ajuda ninguém: o item sai e o guia fica incompleto.
        const items = checked.filter((entry) => !entry.unconfirmed.length).map((entry) => entry.item)
        const omitted = checked.length - items.length
        if (!items.length) throw new Error("Os botões e telas citados pelo agente não foram encontrados no código")
        if (await finish({ state: "done", items, omitted, error: null })) log.info({ workbenchId, items: items.length, omitted }, `[guia] ${guide.taskCode}: guia da entrega pronto`)
    } catch (error) {
        const timedOut = signal.aborted && !controller.signal.aborted
        log.warn({ err: errorText(error), workbenchId }, "[guia] a geração não terminou")
        // Nova tentativa de um guia incompleto que falhou: os itens que já valiam para esta versão continuam.
        await finish({ state: guide.items.length ? "done" : "failed", error: timedOut ? "O guia não ficou pronto no tempo limite" : errorText(error) }).catch(() => undefined)
    } finally {
        clearInterval(beat)
        releaseRun(runId)
        if (client && sessionId && (await removeSession(client, sessionId))) await DeliveryGuide.updateOne({ _id: guide._id }, { $pull: { sessions: sessionId } }).catch(() => undefined)
    }
}
