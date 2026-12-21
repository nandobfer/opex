import { compactToolResults, HISTORY_CUT_TARGET, historySize, OPEX_HISTORY_CHAR_BUDGET, stripPastReasoning, toolCallNames } from "@/features/opex-agent/history"

/**
 * Histórico do motor Opex entre as ativações de uma execução (OPE-130, módulo puro). A execução que
 * hiberna de minuto em minuto acumula uma ativação por ciclo; sem corte, o contexto estoura a janela
 * do modelo (e o documento, o limite do Mongo). Por isso:
 * - o raciocínio das ativações passadas sai (a Anthropic recusa o bloco assinado reenviado);
 * - o corte é por **ativação** (mensagem do usuário + chamadas e resultados que a seguem), nunca separa
 *   uma chamada do resultado dela;
 * - a primeira ativação (o disparo, com a solicitação) fica sempre;
 * - o corte tem histerese (OPE-267, D12): enquanto o histórico cabe no orçamento, nada muda e a ativação seguinte só
 *   acrescenta ao fim (o começo da requisição é o mesmo e o cache do provedor vale); estourou, ficam as ativações mais
 *   recentes que cabem em cerca de metade do orçamento, com um aviso (que acumula as omitidas dos cortes anteriores) e os
 *   resultados grandes de ferramenta das ativações antes das duas últimas compactados.
 */

export const ROUTINE_HISTORY_CHAR_BUDGET = OPEX_HISTORY_CHAR_BUDGET

const isUser = (message: unknown) => !!message && typeof message === "object" && (message as { role?: unknown }).role === "user"

/** Divide em ativações: cada uma começa numa mensagem do usuário. */
function activations(messages: readonly unknown[]): unknown[][] {
    const groups: unknown[][] = []
    for (const message of messages) {
        if (isUser(message) || groups.length === 0) groups.push([message])
        else groups[groups.length - 1]!.push(message)
    }
    return groups
}

const NOTE_PATTERN = /^\(Contexto: (\d+) ativações intermediárias desta execução foram omitidas/

export function omittedActivationsNote(count: number): { role: "user"; content: string } {
    return { role: "user", content: `(Contexto: ${count} ativações intermediárias desta execução foram omitidas para caber no contexto. As memórias e as entradas continuam valendo; confira o estado atual antes de agir.)` }
}

/** Omitidas registradas no aviso de um corte anterior (`null` = a ativação não é o aviso). */
function noteCount(group: readonly unknown[]): number | null {
    const content = (group[0] as { content?: unknown } | undefined)?.content
    const match = typeof content === "string" ? NOTE_PATTERN.exec(content) : null
    return match ? Number(match[1]) : null
}

export function trimRoutineHistory<T>(messages: readonly T[], budget = ROUTINE_HISTORY_CHAR_BUDGET, target = HISTORY_CUT_TARGET): T[] {
    const groups = activations(stripPastReasoning(messages))
    if (groups.length <= 1) return (groups[0] ?? []) as T[]
    // Histerese: cabendo no orçamento, o histórico fica como está (só cresce no fim).
    if (historySize(groups) <= budget) return groups.flat() as T[]
    const [first, ...all] = groups
    let previous = 0
    const rest = all.filter((group) => {
        const count = noteCount(group)
        if (count === null) return true
        previous += count
        return false
    })
    const goal = budget * target
    // A primeira ativação (o disparo) fica, com os pares chamada/resultado, mas é a mais antiga: no corte, os resultados
    // grandes dela são compactados e o tamanho é medido já compactado (senão ela sozinha mantém o histórico acima do
    // orçamento e o corte anda a cada ativação). Só quando já há duas ativações reais depois dela: enquanto ela é uma das
    // duas mais recentes, fica inteira (D12).
    const head = rest.length >= 2 ? compactToolResults(first!, toolCallNames(first!)) : first!
    let used = historySize(head)
    const kept: unknown[][] = []
    for (let index = rest.length - 1; index >= 0; index--) {
        const size = historySize(rest[index])
        // As duas ativações reais mais recentes ficam sempre (D12); o alvo da histerese vale só para as anteriores.
        if (kept.length >= 2 && used + size > goal) break
        kept.unshift(rest[index]!)
        used += size
    }
    const omitted = previous + rest.length - kept.length
    // O aviso entra como ativação própria, seguido de uma resposta curta (alternância usuário/assistente).
    const note = omitted > 0 ? [omittedActivationsNote(omitted), { role: "assistant", content: "Entendido." }] : []
    const names = toolCallNames(kept.flat())
    // Compactação no corte: as duas últimas ativações ficam inteiras.
    const body = kept.map((group, index) => (index < kept.length - 2 ? compactToolResults(group, names) : group))
    return [...head, ...note, ...body.flat()] as T[]
}
