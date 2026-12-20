/**
 * Histórico enviado ao modelo (módulo puro). Cada mensagem guardada carrega as mensagens da AI SDK
 * do seu turno inteiro (pedido do usuário, chamadas de ferramenta e resultados), então o corte é
 * sempre por turno — nunca separa uma chamada do resultado dela.
 */

/** Orçamento do histórico em caracteres de JSON (~100 mil tokens). */
export const OPEX_HISTORY_CHAR_BUDGET = 400_000

export interface StoredTurnMessages {
    role: "user" | "assistant"
    modelMessages: unknown[]
}

export interface SelectedHistory {
    messages: unknown[]
    /** Mensagens antigas que ficaram de fora (o resumo da sessão entra no lugar delas). */
    omitted: number
}

/** Tamanho em JSON, somando o peso dos arquivos (os marcadores `opex-file` carregam `weight`). */
export function historySize(value: unknown): number {
    let weights = 0
    const json =
        JSON.stringify(value, (_key, item: unknown) => {
            if (item && typeof item === "object" && (item as { type?: unknown }).type === "opex-file") weights += Number((item as { weight?: unknown }).weight) || 0
            return item
        }) ?? ""
    return json.length + weights
}

const sizeOf = historySize

export function selectHistory(stored: readonly StoredTurnMessages[], summary: string, budget = OPEX_HISTORY_CHAR_BUDGET): SelectedHistory {
    const kept: StoredTurnMessages[] = []
    let used = 0
    for (let index = stored.length - 1; index >= 0; index--) {
        const item = stored[index]!
        const size = sizeOf(item.modelMessages)
        if (kept.length > 0 && used + size > budget) break
        kept.unshift(item)
        used += size
    }
    // O histórico precisa começar por uma mensagem do usuário.
    while (kept.length > 1 && kept[0]!.role !== "user") kept.shift()
    const omitted = stored.length - kept.length
    const messages = kept.flatMap((item) => item.modelMessages)
    if (omitted > 0 && summary.trim()) {
        messages.unshift({ role: "user", content: `(Contexto: ${omitted} mensagens antigas desta sessão foram omitidas. Resumo da sessão até aqui: ${summary.trim()})` }, { role: "assistant", content: "Entendido." })
    }
    return { messages, omitted }
}

/**
 * Tira o raciocínio dos turnos já gravados. A Anthropic assina cada bloco de raciocínio e recusa
 * o bloco reenviado com outro modelo ou outro prompt de sistema; o raciocínio de turnos passados
 * nem entra no contexto do modelo, então descartá-lo não perde nada. Mensagens do assistente que
 * ficam vazias saem do histórico.
 */
export function stripPastReasoning(messages: readonly unknown[]): unknown[] {
    return messages.flatMap((message) => {
        if (!message || typeof message !== "object") return [message]
        const typed = message as { role?: string; content?: unknown }
        if (typed.role !== "assistant" || !Array.isArray(typed.content)) return [message]
        const content = typed.content.filter((part: unknown) => {
            const type = part && typeof part === "object" ? (part as { type?: unknown }).type : null
            return type !== "reasoning" && type !== "redacted-reasoning"
        })
        if (content.length === typed.content.length) return [message]
        return content.length ? [{ ...typed, content }] : []
    })
}

/**
 * Acrescenta o contexto do turno (data e hora) à última mensagem do usuário, só no envio. Fora do
 * prompt de sistema, ele fica estável entre os turnos (e o cache do provedor é reaproveitado).
 */
export function withTurnContext(messages: readonly unknown[], context: string): unknown[] {
    const index = messages.findLastIndex((message) => !!message && typeof message === "object" && (message as { role?: unknown }).role === "user")
    if (index < 0) return [...messages]
    const message = messages[index] as { role: "user"; content?: unknown }
    const note = { type: "text", text: `(${context})` }
    const content =
        typeof message.content === "string" ? [...(message.content ? [{ type: "text", text: message.content }] : []), note] : Array.isArray(message.content) ? [...message.content, note] : [note]
    return messages.map((item, position) => (position === index ? { ...message, content } : item))
}

/**
 * Estabilidade do prefixo (OPE-267, D9). O corte do histórico tem histerese: enquanto o que vem depois do corte cabe
 * no orçamento, o corte fica parado (o começo da requisição é o mesmo do turno anterior e o cache do provedor vale);
 * passou do orçamento, a janela volta para cerca de metade dele e o corte novo fica gravado na sessão, com uma cópia
 * do resumo daquele momento (o par do resumo no topo só muda no corte).
 */
export interface StoredTurnRow extends StoredTurnMessages {
    seq: number
    /** `provedor/modelo` da resposta (mensagens do assistente). */
    model?: string | null
    /** Nota de contexto gravada na mensagem do usuário (D9a); ausente nas mensagens anteriores à OPE-267. */
    turnContext?: string | null
}

export interface HistoryCut {
    /** Primeira mensagem (seq) que fica no histórico; as anteriores viram o resumo. */
    fromSeq: number
    /** Resumo da sessão no momento do corte. */
    summary: string
    /** Resultados de ferramenta das mensagens antes deste seq saem compactados (D9c); `null` = sem compactação. */
    compactBeforeSeq: number | null
}

/** Fração do orçamento para onde a janela volta no corte. */
export const HISTORY_CUT_TARGET = 0.5
/** Resultado de ferramenta até este tamanho (JSON) fica inteiro na compactação. */
export const COMPACT_KEEP_RESULT_CHARS = 1_500

const rowsSize = (rows: readonly StoredTurnRow[]) => rows.reduce((total, row) => total + historySize(row.modelMessages), 0)

/**
 * Decide o corte do turno. Sem corte e cabendo no orçamento: nenhum. Cabendo depois do corte gravado: o mesmo.
 * Estourou: corte novo, do fim para trás até cerca de `target` do orçamento, começando numa mensagem do usuário
 * (a última mensagem, o pedido atual, fica sempre).
 */
export function planHistoryCut(
    rows: readonly StoredTurnRow[],
    current: HistoryCut | null,
    summary: string,
    budget = OPEX_HISTORY_CHAR_BUDGET,
    target = HISTORY_CUT_TARGET,
): { cut: HistoryCut | null; moved: boolean } {
    const after = current ? rows.filter((row) => row.seq >= current.fromSeq) : rows
    if (rowsSize(after) <= budget) return { cut: current, moved: false }
    const goal = budget * target
    let used = 0
    let start = rows.length
    for (let index = rows.length - 1; index >= 0; index--) {
        const size = historySize(rows[index]!.modelMessages)
        if (start < rows.length && used + size > goal) break
        start = index
        used += size
    }
    while (start > 0 && rows[start]!.role !== "user") start--
    // Voltar até uma mensagem do usuário pode passar do alvo; o resto do turno ainda cabe no orçamento cheio.
    const kept = rows.slice(start)
    const fromSeq = kept[0]?.seq ?? (rows[rows.length - 1]?.seq ?? 0)
    // A fronteira não avançou (ex.: um único turno maior que o orçamento, que não tem como ser separado): o corte, o
    // resumo e as memórias ficam como estavam — nada muda no começo da requisição sem avanço real.
    if (fromSeq <= (current?.fromSeq ?? rows[0]?.seq ?? 0)) return { cut: current, moved: false }
    const userSeqs = kept.filter((row) => row.role === "user").map((row) => row.seq)
    const compactBeforeSeq = userSeqs.length > 2 ? userSeqs[userSeqs.length - 2]! : null
    return { cut: { fromSeq, summary: summary.trim(), compactBeforeSeq }, moved: true }
}

/** Nome da ferramenta de cada chamada (na proxy, o da ferramenta real), para a nota da compactação. */
export const toolCallNames = (messages: readonly unknown[]): Map<string, string> => {
    const names = new Map<string, string>()
    for (const message of messages) {
            const typed = message as { role?: string; content?: unknown }
            if (typed?.role !== "assistant" || !Array.isArray(typed.content)) continue
            for (const part of typed.content as { type?: string; toolCallId?: string; toolName?: string; input?: unknown }[]) {
                if (part?.type !== "tool-call" || !part.toolCallId) continue
                const proxied = part.toolName === "ferramenta_executar" && part.input && typeof part.input === "object" ? (part.input as { nome?: unknown }).nome : null
                names.set(part.toolCallId, typeof proxied === "string" ? proxied : (part.toolName ?? ""))
            }
        }
    return names
}

/** Resultados grandes de ferramenta viram uma nota (D9c); os da busca de ferramentas e os pequenos ficam. */
export function compactToolResults(messages: readonly unknown[], names: ReadonlyMap<string, string> = new Map()): unknown[] {
    return messages.map((message) => {
        const typed = message as { role?: string; content?: unknown }
        if (typed?.role !== "tool" || !Array.isArray(typed.content)) return message
        return {
            ...typed,
            content: (typed.content as { type?: string; toolCallId?: string; toolName?: string; output?: unknown }[]).map((part) => {
                if (part?.type !== "tool-result" || part.toolName === "ferramentas_buscar") return part
                if ((JSON.stringify(part.output ?? null) ?? "").length <= COMPACT_KEEP_RESULT_CHARS) return part
                const name = (part.toolCallId && names.get(part.toolCallId)) || part.toolName || "ferramenta"
                return { ...part, output: { type: "text", value: `resultado de ${name} omitido; consulte de novo se precisar` } }
            }),
        }
    })
}

const providerOf = (model: string | null | undefined) => (model ? model.split("/")[0]! : null)

/**
 * Histórico enviado ao modelo a partir das mensagens gravadas e do corte do turno (D9):
 * - o par do resumo só entra com corte (o resumo é o cópia gravada no corte, não o atual);
 * - a nota de contexto gravada fica no fim de cada mensagem do usuário (igual em todo turno);
 * - o raciocínio passado é reenviado igual só para o mesmo provedor que o gerou, e sai na Anthropic (bloco assinado);
 * - resultados de ferramenta antes de `compactBeforeSeq` saem compactados.
 */
export function stableHistory(rows: readonly StoredTurnRow[], cut: HistoryCut | null, provider: string): unknown[] {
    let kept = cut ? rows.filter((row) => row.seq >= cut.fromSeq) : [...rows]
    while (kept.length > 1 && kept[0]!.role !== "user") kept = kept.slice(1)
    const omitted = rows.length - kept.length
    const names = cut?.compactBeforeSeq != null ? toolCallNames(kept.flatMap((row) => row.modelMessages)) : new Map<string, string>()
    const messages = kept.flatMap((row) => {
        let items = row.modelMessages
        if (row.role === "user" && row.turnContext) items = withTurnContext(items, row.turnContext)
        if (row.role === "assistant" && (provider === "anthropic" || providerOf(row.model) !== provider)) items = stripPastReasoning(items)
        if (cut?.compactBeforeSeq != null && row.seq < cut.compactBeforeSeq) items = compactToolResults(items, names)
        return items
    })
    if (cut && omitted > 0 && cut.summary) {
        messages.unshift({ role: "user", content: `(Contexto: as mensagens antigas desta sessão foram omitidas. Resumo da sessão até o corte: ${cut.summary})` }, { role: "assistant", content: "Entendido." })
    }
    return messages
}

export interface MemorySnapshotState {
    block: string
    readAt: Date
    /** A última leitura deu certo; `false` = relida no próximo turno. */
    ok: boolean
    counts: { titles: number; overflow: number } | null
    /** Escopo da leitura (identidade + canais). Bloco de outro escopo não vale: nem reaproveitado nem como reserva. */
    scope?: string | null
}

/** O bloco congelado vale para este escopo (sem escopo nos dois lados = a conversa principal, sempre o mesmo). */
export function snapshotInScope(snapshot: MemorySnapshotState | null | undefined, scope?: string | null): snapshot is MemorySnapshotState {
    return !!snapshot && (snapshot.scope ?? null) === (scope ?? null)
}

/**
 * Memórias congeladas na sessão (D9d) depois de uma releitura. Leitura boa: vira o bloco congelado. Leitura que falhou:
 * o último bloco válido da sessão fica (o estado da tentativa é separado do conteúdo: `ok: false` pede nova leitura
 * no próximo turno); sem bloco anterior, vale o que a leitura trouxe.
 */
export function settleMemorySnapshot(
    previous: MemorySnapshotState | null | undefined,
    fresh: { block: string; ok: boolean; counts: MemorySnapshotState["counts"]; scope?: string | null },
    now: Date = new Date(),
): { block: string; counts: MemorySnapshotState["counts"]; kept: boolean; save: MemorySnapshotState } {
    const scope = fresh.scope ?? null
    if (!fresh.ok && snapshotInScope(previous, scope) && previous.block) return { block: previous.block, counts: previous.counts, kept: true, save: { ...previous, ok: false } }
    return { block: fresh.block, counts: fresh.counts, kept: false, save: { block: fresh.block, readAt: now, ok: fresh.ok, counts: fresh.counts, ...(scope !== null ? { scope } : {}) } }
}

/**
 * Troca a entrada das chamadas de ferramenta pela versão sem segredos. `errorText` (OPE-267) troca o texto dos resultados
 * de erro de uma ferramenta (o erro de validação da SDK repete a entrada recebida): devolve o texto novo ou `null`.
 */
export function redactToolCalls(messages: readonly unknown[], redact: (toolName: string, input: unknown) => unknown, errorText?: (toolName: string, toolCallId: string | undefined) => string | null): unknown[] {
    return messages.map((message) => {
        if (!message || typeof message !== "object") return message
        const typed = message as { role?: string; content?: unknown }
        if (typed.role === "tool" && Array.isArray(typed.content) && errorText) {
            return {
                ...typed,
                content: typed.content.map((part: unknown) => {
                    const result = part as { type?: string; toolName?: string; toolCallId?: string; output?: { type?: string } }
                    if (result?.type !== "tool-result" || !result.toolName || (result.output?.type !== "error-text" && result.output?.type !== "error-json")) return part
                    const text = errorText(result.toolName, result.toolCallId)
                    return text === null ? part : { ...result, output: { type: "error-text", value: text } }
                }),
            }
        }
        if (typed.role !== "assistant" || !Array.isArray(typed.content)) return message
        return {
            ...typed,
            content: typed.content.map((part: unknown) => {
                if (!part || typeof part !== "object") return part
                const call = part as { type?: string; toolName?: string; input?: unknown }
                return call.type === "tool-call" && call.toolName ? { ...call, input: redact(call.toolName, call.input) } : part
            }),
        }
    })
}
