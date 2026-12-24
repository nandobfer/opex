import type { ModelMessage } from "ai"
import { Types } from "mongoose"
import { OpexMessage, OpexSession, type IOpexMessage } from "@/lib/db/models/Opex"
import type { OpexProviderId } from "../constants"
import { modelFileKinds, type OpexFileKind } from "../files"
import { planHistoryCut, stableHistory, type HistoryCut, type MemorySnapshotState, type StoredTurnRow } from "../history"
import { resolveFileMarkers } from "./files"
import { liveMessageOf } from "./hub"
import { inModelHistory } from "./steer"
import { nowContext } from "./tools/context"
import { promptChanges, promptStateOf, type PromptState } from "./turn-metrics"

/**
 * Histórico do modelo de uma sessão (Agente Opex e conversa com um agente rotineiro, OPE-160): os turnos
 * que cabem no orçamento, sem o raciocínio passado e com os arquivos no formato do provedor.
 */

/** Tipos de arquivo que o modelo lê: no OpenCode Go e no Command Code vêm do catálogo (por modelo); nos demais, do provedor. */
export async function acceptedFileKinds(provider: OpexProviderId, model: string, signal?: AbortSignal): Promise<ReadonlySet<OpexFileKind> | undefined> {
    if (provider === "opencode-go") {
        const { opencodeGoModelInputs } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/opencode-go")
        return modelFileKinds(await opencodeGoModelInputs(model, signal))
    }
    if (provider === "command-code") {
        const { commandCodeModelInputs } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/command-code")
        return modelFileKinds(await commandCodeModelInputs(model, signal))
    }
    return undefined
}

export function turnContext(notices: readonly string[] = [], at?: Date): string {
    const now = nowContext(at)
    return [`Contexto do turno: agora é ${now.local} (${now.timeZone}; ${now.iso}).`, ...notices].join(" ")
}

export function parseModelMessages(json: string): unknown[] {
    try {
        const parsed: unknown = JSON.parse(json)
        return Array.isArray(parsed) ? parsed : []
    } catch {
        return []
    }
}

export interface LoadHistoryOptions {
    notices?: readonly string[]
    signal?: AbortSignal
    /**
     * Grava a data e a hora (e os avisos) no fim da mensagem do usuário do turno (D9a, OPE-267): a nota fica na
     * mensagem e chega igual nos turnos seguintes. Padrão: sim. A conversa com um agente rotineiro não acrescenta nada
     * além do que o dono digitou (OPE-160).
     */
    turnContext?: boolean
    /** Agora (testes). */
    now?: Date
}

export interface TurnHistory {
    messages: ModelMessage[]
    /** O corte andou neste turno (as memórias congeladas são relidas, D9d). */
    cutMoved: boolean
    cut: HistoryCut | null
}

type StoredRow = Pick<IOpexMessage, "role" | "modelMessages" | "seq" | "model" | "steer"> & { _id: Types.ObjectId; turnContext?: string | null }

/**
 * Histórico do turno com o prefixo estável (D9): nota de contexto gravada na mensagem do usuário do turno, corte com
 * histerese gravado na sessão (`historyCut`), compactação no corte e o raciocínio passado conforme o provedor.
 */
export async function loadTurnHistory(sessionId: string, summary: string, provider: OpexProviderId, model: string, options: LoadHistoryOptions = {}): Promise<TurnHistory> {
    const id = new Types.ObjectId(sessionId)
    const all = await OpexMessage.find({ sessionId: id }).sort({ seq: 1 }).select({ role: 1, modelMessages: 1, seq: 1, model: 1, turnContext: 1, steer: 1 }).lean<StoredRow[]>()
    // Mensagens enviadas durante a execução (OPE-280): as que esperam ficam de fora e as entregues já vêm na resposta que as recebeu.
    const replyIds = new Set(all.filter((item) => item.role === "assistant").map((item) => item._id.toString()))
    const currentTurnId = liveMessageOf(sessionId)?.id
    const stored = all.filter((item) => inModelHistory(item, replyIds, currentTurnId))
    const rows: StoredTurnRow[] = stored.map((item) => ({ role: item.role, seq: item.seq, model: item.model ?? null, turnContext: item.turnContext ?? null, modelMessages: parseModelMessages(item.modelMessages) }))
    const last = stored.findLastIndex((item) => item.role === "user")
    if (options.turnContext !== false && last >= 0 && !stored[last]!.turnContext) {
        // A nota é gravada uma vez, na mensagem do turno; nas antigas (sem o campo) nada é acrescentado.
        const note = turnContext(options.notices ?? [], options.now)
        await OpexMessage.updateOne({ _id: stored[last]!._id }, { $set: { turnContext: note } })
        rows[last] = { ...rows[last]!, turnContext: note }
    }
    if (options.turnContext === false) for (const row of rows) row.turnContext = null
    const session = await OpexSession.findById(id).select({ historyCut: 1 }).lean<{ historyCut?: HistoryCut | null }>()
    const plan = planHistoryCut(rows, session?.historyCut ?? null, summary)
    if (plan.moved) await OpexSession.updateOne({ _id: id }, { $set: { historyCut: plan.cut } }, { timestamps: false })
    // Os arquivos entram só nos turnos que ficaram, no formato que o provedor atual lê.
    const messages = await resolveFileMarkers(stableHistory(rows, plan.cut, provider), provider, await acceptedFileKinds(provider, model, options.signal))
    return { messages: messages as ModelMessage[], cutMoved: plan.moved, cut: plan.cut }
}

/** Memórias congeladas e hashes do prompt do último turno da sessão (D9d, D9f). */
export async function loadPromptMemory(sessionId: string): Promise<{ memorySnapshot: MemorySnapshotState | null; promptState: PromptState | null }> {
    const saved = await OpexSession.findById(sessionId).select({ memorySnapshot: 1, promptState: 1 }).lean<{ memorySnapshot?: MemorySnapshotState | null; promptState?: PromptState | null }>()
    return { memorySnapshot: saved?.memorySnapshot ?? null, promptState: saved?.promptState ?? null }
}

export async function saveMemorySnapshot(sessionId: string, snapshot: MemorySnapshotState): Promise<void> {
    await OpexSession.updateOne({ _id: sessionId }, { $set: { memorySnapshot: snapshot } }, { timestamps: false })
}

/** Grava os hashes dos componentes do prompt (D9f) e devolve o que mudou desde o turno anterior. */
export async function recordPromptState(
    sessionId: string,
    previous: PromptState | null,
    parts: { instructions: string; memories: string; catalog: string; tools: readonly string[] },
): Promise<ReturnType<typeof promptChanges>> {
    const next = promptStateOf(parts)
    await OpexSession.updateOne({ _id: sessionId }, { $set: { promptState: next } }, { timestamps: false })
    return promptChanges(previous, next)
}

export async function loadSessionHistory(sessionId: string, summary: string, provider: OpexProviderId, model: string, options: LoadHistoryOptions = {}): Promise<ModelMessage[]> {
    return (await loadTurnHistory(sessionId, summary, provider, model, options)).messages
}
