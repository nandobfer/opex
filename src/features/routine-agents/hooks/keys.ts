/** Chaves do TanStack Query dos agentes rotineiros (OPE-130). */
export const ROUTINE_QUERY_KEY = "routine-agents"
export const routineKeys = {
    all: [ROUTINE_QUERY_KEY] as const,
    list: (filter: string) => [ROUTINE_QUERY_KEY, "list", filter] as const,
    agent: (id: string) => [ROUTINE_QUERY_KEY, "agent", id] as const,
    settings: [ROUTINE_QUERY_KEY, "settings"] as const,
    opencode: [ROUTINE_QUERY_KEY, "opencode-options"] as const,
    runs: (agentId: string) => [ROUTINE_QUERY_KEY, "runs", agentId] as const,
    run: (runId: string) => [ROUTINE_QUERY_KEY, "run", runId] as const,
    entries: (agentId: string) => [ROUTINE_QUERY_KEY, "entries", agentId] as const,
    secrets: (agentId: string) => [ROUTINE_QUERY_KEY, "secrets", agentId] as const,
    /** Murais (OPE-255): lista do agente, detalhe (meta + layout + CSS) e dados. */
    murals: (agentId: string) => [ROUTINE_QUERY_KEY, "murals", agentId] as const,
    mural: (agentId: string, muralId: string) => [ROUTINE_QUERY_KEY, "mural", agentId, muralId] as const,
    muralData: (agentId: string, muralId: string) => [ROUTINE_QUERY_KEY, "mural-data", agentId, muralId] as const,
    /** Histórico do layout de um mural (OPE-256). */
    muralRevisions: (muralId: string) => [ROUTINE_QUERY_KEY, "mural-revisions", muralId] as const,
    /** Marca local de mural excluído (OPE-256): a aba aberta diz "foi excluído" em vez de "não está mais neste agente". */
    muralDeleted: (muralId: string) => [ROUTINE_QUERY_KEY, "mural-deleted", muralId] as const,
    /** Prévia do diálogo "Clonar" (OPE-252). */
    clonePreview: (agentId: string) => [ROUTINE_QUERY_KEY, "clone-preview", agentId] as const,
    metrics: (agentId: string, params: Record<string, string>) => [ROUTINE_QUERY_KEY, "metrics", agentId, params] as const,
    /** Métricas de todos os agentes (lista `/agentes-rotineiros`). */
    allMetrics: (params: Record<string, string>) => [ROUTINE_QUERY_KEY, "metrics-all", params] as const,
}
