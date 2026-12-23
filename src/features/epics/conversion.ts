import { issueRefKey, taskKey } from "./keys"
import type { EpicChildInput, EpicDependencyInput } from "./schemas"
import type { ConversionCandidateDto, ConversionOrigin, ConversionPreviewDto } from "./types"

/** Regras da conversão de uma tarefa em épico (módulo puro: tela, API e agentes). */

export const CONVERSION_ORIGIN_LABELS: Record<ConversionOrigin, string> = {
    sub_issue: "Sub-issue no GitHub",
    index: "Índice da tarefa principal",
    declares: "Declara o épico no texto",
    blocking: "Só relação de bloqueio",
    mention: "Só citação",
    column: "Só mesma coluna",
}

/** Origens que comprovam a filiação; bloqueio, citação e coluna sozinhos não bastam. */
const STRONG_ORIGINS: readonly ConversionOrigin[] = ["sub_issue", "index", "declares"]
export const isStrongOrigin = (origins: readonly ConversionOrigin[]) => origins.some((origin) => STRONG_ORIGINS.includes(origin))

/** Identificador da candidata dentro da conversão. */
export function candidateKey(node: string): string {
    if (node.startsWith("task:")) return node.slice(5)
    const [repo = "", number = ""] = node.slice("issue:".length).split("#")
    return `i${number}-${repo.replace(/[^\w-]/g, "-").slice(-28)}`
}

type CandidateRef = Pick<ConversionCandidateDto, "task" | "issue">

/** Nó real da candidata (`task:<id>` ou `issue:<repo>#<n>`). */
export const candidateNode = (candidate: CandidateRef): string => (candidate.task ? taskKey(candidate.task.id) : issueRefKey(candidate.issue!))

/** Nó de uma bloqueadora do assistente (`item:<key>` vira a tarefa ou issue da candidata). */
export function blockerNode(blocker: string, candidates: readonly ConversionCandidateDto[]): string {
    if (!blocker.startsWith("item:")) return blocker
    const candidate = candidates.find((item) => item.key === blocker.slice(5))
    return candidate ? candidateNode(candidate) : blocker
}

export interface ConversionPlan {
    children: EpicChildInput[]
    dependencies: EpicDependencyInput[]
    /** Alguma escolhida é de outro épico. */
    transfers: string[]
}

/**
 * Pedido de conversão a partir da prévia. `selected`: candidatas escolhidas, na ordem do épico (ausente = a sugestão).
 * A dependência de uma candidata que ficou de fora continua valendo, agora como tarefa externa ao épico.
 */
export function conversionPlan(preview: Pick<ConversionPreviewDto, "candidates">, selected?: readonly string[]): ConversionPlan {
    const byKey = new Map(preview.candidates.map((candidate) => [candidate.key, candidate]))
    const keys = selected ?? preview.candidates.filter((candidate) => candidate.selected).map((candidate) => candidate.key)
    const chosen = keys.flatMap((key) => {
        const candidate = byKey.get(key)
        return candidate && !candidate.conflict ? [candidate] : []
    })
    const inside = new Set(chosen.map((candidate) => candidate.key))
    return {
        children: chosen.map((candidate): EpicChildInput => (candidate.task ? { kind: "task", key: candidate.key, taskId: candidate.task.id } : { kind: "issue", key: candidate.key, repo: candidate.issue!.repo, number: candidate.issue!.number })),
        dependencies: chosen.flatMap((candidate) =>
            candidate.dependencies.map((item): EpicDependencyInput => {
                const outside = item.blocker.startsWith("item:") && !inside.has(item.blocker.slice(5))
                return { blocked: candidate.key, blocker: outside ? blockerNode(item.blocker, preview.candidates) : item.blocker }
            }),
        ),
        transfers: chosen.filter((candidate) => candidate.currentEpic).map((candidate) => candidate.key),
    }
}

/** Filhas que ficarão bloqueadas depois da conversão, com o motivo de cada bloqueio. `nameOf`: rótulo das bloqueadoras acrescentadas à mão. */
export function blockedAfterConversion(
    preview: Pick<ConversionPreviewDto, "candidates" | "blockers">,
    plan: { children: readonly { key: string }[]; dependencies: readonly EpicDependencyInput[] },
    nameOf: (blocker: string) => string = (blocker) => blocker,
): { key: string; label: string; reasons: string[] }[] {
    const byKey = new Map(preview.candidates.map((candidate) => [candidate.key, candidate]))
    return plan.children.flatMap((child) => {
        const candidate = byKey.get(child.key)
        if (!candidate || candidate.concluded) return []
        const reasons = plan.dependencies
            .filter((item) => item.blocked === child.key)
            .flatMap((item) => {
                const state = preview.blockers[blockerNode(item.blocker, preview.candidates)]
                if (state?.satisfied) return []
                const label = candidate.dependencies.find((dependency) => dependency.blocker === item.blocker || blockerNode(dependency.blocker, preview.candidates) === item.blocker)?.label ?? nameOf(item.blocker)
                return [`${label}: ${state?.message ?? "entrega ainda não verificada"}`]
            })
        return reasons.length ? [{ key: child.key, label: candidate.task?.code ?? `${candidate.issue!.repo}#${candidate.issue!.number}`, reasons }] : []
    })
}

const COLUMN_NAME_LIMIT = 40

/** Nome de coluna a partir do título: tira o prefixo "[Épico …]" e corta na primeira separação. */
export function suggestColumnName(title: string): string {
    const clean = title
        .replace(/^\s*\[[^\]]*\]\s*/, "")
        .replace(/^\s*[ée]pico\s*[·:–—-]\s*/i, "")
        .trim()
    const short = clean.split(/\s+[–—|·]\s+|:\s+/)[0]!.trim() || clean || title.trim()
    if (short.length <= COLUMN_NAME_LIMIT) return short
    const cut = short.slice(0, COLUMN_NAME_LIMIT)
    return (cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut).trim()
}
