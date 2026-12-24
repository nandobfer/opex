import { TASK_PRIORITY_RANK, type TaskPriority } from "@/features/tasks/constants"
import { neighborsOf, reachable, type Neighbors } from "./relations"
import type { GraphEdgeDto, GraphNodeDto } from "./types"

/**
 * Planejamento pelo grafo (OPE-274, módulo PURO): o que cada entrega libera, a ordem recomendada, o caminho crítico e os
 * gargalos. A tela e a execução automática usam a mesma conta. Só entram as entregas que contam no épico e as dependências
 * de código: a raiz, as externas e as outras relações ficam de fora.
 */

export type PlanningNode = Pick<GraphNodeDto, "key" | "label" | "kind" | "priority" | "order" | "counted" | "concluded" | "delivered" | "estimateHours">
export type PlanningEdge = Pick<GraphEdgeDto, "source" | "target" | "type" | "satisfied">

export interface DeliveryPlan {
    key: string
    /** Entregas que esperam diretamente por esta. */
    direct: string[]
    /** Entregas que só são alcançadas por outras; quem está nas diretas não se repete aqui. */
    indirect: string[]
    /** Diretas que não esperam mais nada além desta. */
    releases: string[]
    /** Entregas na maior cadeia que começa nesta (contando ela). */
    depth: number
}

export interface CriticalPath {
    keys: string[]
    /** Horas da cadeia; `null` quando falta estimativa em alguma pendente e a conta usa a quantidade de entregas. */
    hours: number | null
    missingEstimates: number
}

export interface EpicPlanning {
    plans: ReadonlyMap<string, DeliveryPlan>
    /** Pendentes, da mais para a menos recomendada (sem olhar bloqueio, mesa ou fila). */
    order: string[]
    criticalPath: CriticalPath
    /** Pendentes que mais seguram o épico, da maior para a menor. */
    bottlenecks: string[]
}

const BOTTLENECK_MIN = 2
const BOTTLENECK_COUNT = 3

/** Ainda segura quem depende dela: o mesmo critério do portão (merge comprovado). */
const isPending = (node: PlanningNode) => node.kind === "delivery" && node.counted && !node.delivered

const rankOf = (priority: string | null) => TASK_PRIORITY_RANK[priority as TaskPriority] ?? TASK_PRIORITY_RANK.medium

/** Cadeia mais pesada a partir de cada nó (tolera ciclos: o nó já em visita não soma de novo). */
function longestChains(keys: readonly string[], after: Neighbors["after"], weight: (key: string) => number): Map<string, { total: number; next: string | null }> {
    const known = new Map<string, { total: number; next: string | null }>()
    const visiting = new Set<string>()
    const visit = (key: string): number => {
        const cached = known.get(key)
        if (cached) return cached.total
        if (visiting.has(key)) return 0
        visiting.add(key)
        let best = { total: 0, next: null as string | null }
        for (const next of after.get(key) ?? []) {
            const total = visit(next)
            if (best.next === null || total > best.total) best = { total, next }
        }
        visiting.delete(key)
        known.set(key, { total: best.total + weight(key), next: best.next })
        return known.get(key)!.total
    }
    for (const key of keys) visit(key)
    return known
}

function chainFrom(start: string, chains: ReadonlyMap<string, { next: string | null }>): string[] {
    const keys: string[] = []
    for (let key: string | null = start; key && !keys.includes(key); key = chains.get(key)?.next ?? null) keys.push(key)
    return keys
}

export function planEpic(nodes: readonly PlanningNode[], edges: readonly PlanningEdge[]): EpicPlanning {
    const pending = nodes.filter(isPending)
    const byKey = new Map(pending.map((node) => [node.key, node]))
    const links = edges.filter((edge) => edge.type === "code_dependency" && !edge.satisfied && byKey.has(edge.source) && byKey.has(edge.target))
    const { after } = neighborsOf(links)
    // Também contam os pré-requisitos de fora: a entrega que espera uma externa não é liberada só por esta.
    const waits = new Map<string, number>()
    for (const edge of edges) if (edge.type === "code_dependency" && !edge.satisfied) waits.set(edge.target, (waits.get(edge.target) ?? 0) + 1)

    const keys = pending.map((node) => node.key)
    const depths = longestChains(keys, after, () => 1)
    const plans = new Map(
        keys.map((key): [string, DeliveryPlan] => {
            const direct = [...new Set(after.get(key) ?? [])]
            const own = new Set(direct)
            const indirect = [...reachable(after, key)].filter((item) => !own.has(item))
            return [key, { key, direct, indirect, releases: direct.filter((item) => waits.get(item) === 1), depth: depths.get(key)!.total }]
        }),
    )
    const unlocked = (key: string) => plans.get(key)!.direct.length + plans.get(key)!.indirect.length

    const order = [...pending]
        .sort((a, b) => rankOf(a.priority) - rankOf(b.priority) || unlocked(b.key) - unlocked(a.key) || plans.get(b.key)!.depth - plans.get(a.key)!.depth || a.order - b.order || a.label.localeCompare(b.label, "pt-BR", { numeric: true }))
        .map((node) => node.key)

    // Concluída sem merge comprovado ainda segura as próximas, mas não tem mais trabalho a estimar.
    const hoursOf = (key: string) => (byKey.get(key)!.concluded ? 0 : byKey.get(key)!.estimateHours)
    const missingEstimates = keys.filter((key) => hoursOf(key) === null).length
    const useHours = keys.length > 0 && missingEstimates === 0
    const chains = useHours ? longestChains(keys, after, (key) => hoursOf(key) ?? 0) : depths
    const start = order.reduce<string | null>((best, key) => (best === null || chains.get(key)!.total > chains.get(best)!.total ? key : best), null)

    return {
        plans,
        order,
        criticalPath: { keys: start ? chainFrom(start, chains) : [], hours: useHours && start ? chains.get(start)!.total : null, missingEstimates },
        bottlenecks: order
            .filter((key) => unlocked(key) >= BOTTLENECK_MIN)
            .sort((a, b) => unlocked(b) - unlocked(a))
            .slice(0, BOTTLENECK_COUNT),
    }
}

const deliveries = (count: number) => (count === 1 ? "1 entrega" : `${count} entregas`)

/** Por que a entrega está nesta posição da lista de recomendações. */
export function recommendationReason(node: PlanningNode, planning: EpicPlanning): string {
    const plan = planning.plans.get(node.key)
    if (!plan) return ""
    const parts: string[] = []
    if (node.priority === "urgent") parts.push("prioridade urgente")
    else if (node.priority === "high") parts.push("prioridade alta")
    if (plan.releases.length) parts.push(`libera ${deliveries(plan.releases.length)} na hora`)
    const others = plan.direct.length + plan.indirect.length - plan.releases.length
    if (others) parts.push(`${plan.releases.length ? "e ajuda a liberar mais" : "ajuda a liberar"} ${deliveries(others)}`)
    if (planning.criticalPath.keys.length > 1 && planning.criticalPath.keys.includes(node.key)) parts.push("está no caminho crítico")
    if (!parts.length) return "Não segura outras entregas"
    const text = parts.join(", ").replace(", e ", " e ")
    return text.charAt(0).toUpperCase() + text.slice(1)
}
