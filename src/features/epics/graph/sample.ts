import type { WorkbenchStage } from "@/features/agentic/constants"
import { epicProgress } from "../progress"
import { linkVersion, taskKey } from "../keys"
import { hasActiveWorkbench } from "./delivery-state"
import { projectEdges, type DependencyLink } from "./project"
import type { EpicGraphDto, GraphNodeDto, GraphWorkbenchDto } from "./types"

/** Épico fictício e determinístico (testes e página de amostra). Módulo puro: não lê nem grava nada. */

const DATE = "2026-01-01T12:00:00.000Z"
const PER_LAYER = 5
const STAGES: readonly WorkbenchStage[] = ["planning", "plan_review", "implementing", "preview", "pr_open"]

export const sampleNode = (id: string, change: Partial<GraphNodeDto> = {}): GraphNodeDto => ({
    key: taskKey(id),
    kind: "delivery",
    label: id.toUpperCase(),
    title: `Entrega ${id}`,
    summary: null,
    task: { id, code: id.toUpperCase(), title: `Entrega ${id}`, columnId: "todo", archived: false, isEpic: false },
    issue: null,
    epic: null,
    projectId: "amostra",
    projectName: "Amostra",
    repo: "amostra/projeto",
    priority: "medium",
    taskType: null,
    order: 0,
    concluded: false,
    cancelled: false,
    archived: false,
    delivered: false,
    counted: true,
    pr: null,
    workbench: null,
    queue: null,
    estimateHours: null,
    blockers: [],
    sync: "synced",
    syncError: null,
    ...change,
})

export const sampleWorkbench = (stage: WorkbenchStage, change: Partial<GraphWorkbenchDto> = {}): GraphWorkbenchDto => ({
    id: `mesa-${stage}`,
    centralId: "central",
    stage,
    runState: "idle",
    running: false,
    waitingFor: null,
    pendingRequests: 0,
    pendingDecisions: 0,
    waitingSlot: false,
    error: null,
    previewUrl: stage === "preview" ? "https://exemplo.invalid" : null,
    pr: stage === "pr_open" ? { number: 1, url: "https://exemplo.invalid/pull/1", state: "open" } : null,
    flow: "preview",
    startedAt: null,
    turnStartedAt: null,
    updatedAt: DATE,
    ...change,
})

export const sampleLink = (source: string, target: string, change: Partial<DependencyLink> = {}): DependencyLink => ({ source, target, satisfied: false, via: null, reason: "no_pr", message: "Nenhum PR mergeado encontrado", exception: null, version: linkVersion("0".repeat(24), null), sync: "synced", syncError: null, ...change })

/** `count` entregas em camadas de cinco; `links` acrescenta dependências até esse total. */
export function sampleGraph(count: number, links = 0): EpicGraphDto {
    const id = (index: number) => `amostra-${index + 1}`
    const pairs = new Set<string>()
    const add = (from: number, to: number) => void (from >= 0 && from < to && to < count && pairs.add(`${from}|${to}`))
    for (let index = PER_LAYER; index < count; index++) {
        add(index - PER_LAYER, index)
        if (index % 3 === 0) add(index - PER_LAYER + 1 - (index % PER_LAYER === PER_LAYER - 1 ? 2 : 0), index)
    }
    for (let step = PER_LAYER + 1; step < count && pairs.size < links; step++) for (let to = step; to < count && pairs.size < links; to++) if (Math.floor((to - step) / PER_LAYER) < Math.floor(to / PER_LAYER)) add(to - step, to)

    const done = Math.floor(count / 4)
    const externalKey = "issue:amostra/externo#7"
    const dependencies = [...pairs].map((pair) => {
        const [from, to] = pair.split("|").map(Number) as [number, number]
        return sampleLink(taskKey(id(from)), taskKey(id(to)), from < done ? { satisfied: true, via: "delivery", reason: null, message: null } : {})
    })
    if (count > PER_LAYER) dependencies.push(sampleLink(externalKey, taskKey(id(PER_LAYER)), { satisfied: true, via: "delivery", reason: null, message: null }))
    const deliveries = Array.from({ length: count }, (_, index) => {
        const key = taskKey(id(index))
        const blockers = dependencies.filter((link) => link.target === key && !link.satisfied).map((link) => ({ key: link.source, label: link.source.slice(5).toUpperCase(), message: link.message! }))
        const finished = index < done
        const active = !finished && !blockers.length && index % 2 === 0
        const stage = STAGES[index % STAGES.length]!
        const running = stage === "planning" || stage === "implementing"
        return sampleNode(id(index), { order: index, concluded: finished, delivered: finished, blockers, workbench: active ? sampleWorkbench(stage, { id: `mesa-${index}`, runState: running ? "running" : "idle", running }) : null })
    })
    const root = sampleNode("amostra-epico", { kind: "epic", title: `Épico de amostra com ${count} entregas`, counted: false })
    const external = sampleNode("externa", { key: externalKey, kind: "external", label: "amostra/externo#7", title: "Entrega de outro repositório", task: null, issue: { repo: "amostra/externo", number: 7, url: "https://github.com/amostra/externo/issues/7", state: "closed" }, delivered: true, counted: false })
    const nodes = [root, ...deliveries, ...(count > PER_LAYER ? [external] : [])]
    return {
        epic: {
            id: "amostra-epico",
            code: "AMOSTRA",
            title: root.title,
            color: "var(--primary)",
            icon: "target",
            status: "active",
            columnKey: null,
            columnName: "Amostra",
            projectId: "amostra",
            progress: epicProgress(deliveries.map((node) => ({ concluded: node.concluded, delivered: node.delivered, archived: false, cancelled: false, blocked: node.blockers.length > 0, active: hasActiveWorkbench(node) }))),
            sync: "synced",
            checkedAt: DATE,
            concludedAt: null,
            execution: { mode: "assisted", maxParallel: null, flow: null, state: "idle" },
            development: "developing",
            monitoring: "disabled",
            repo: "amostra/projeto",
            projectName: "Amostra",
            issue: null,
        },
        nodes,
        edges: projectEdges(root.key, nodes, dependencies),
        divergences: [],
        structureRevision: "amostra",
        evolution: { analyses: [], proposals: [], origins: [], cycles: [] },
        fetchedAt: DATE,
    }
}
