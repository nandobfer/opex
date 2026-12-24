/** Apenas operações conhecidas. O caminho (inclusive o nome da ação da mesa) nunca vira dado de telemetria. */
const mutations = [
    [/^\/tasks$/, "task_create"],
    [/^\/tasks\/[^/]+\/move$/, "task_move"],
    [/^\/agentic\/workbenches$/, "workbench_start"],
    [/^\/agentic\/workbenches\/refine$/, "workbench_refine"],
    [/^\/agentic\/workbenches\/[^/]+\/actions\/implement$/, "workbench_implement"],
    [/^\/agentic\/workbenches\/[^/]+\/actions\/approve$/, "workbench_approve"],
    [/^\/prognostic-agent\/runs$/, "prognostic_start"],
] as const

export function mutationName(method: string, path: string) {
    if (method.toUpperCase() !== "POST") return undefined
    return mutations.find(([pattern]) => pattern.test(path))?.[1]
}

export function isMutationName(name: unknown): name is (typeof mutations)[number][1] {
    return mutations.some(([, value]) => value === name)
}
