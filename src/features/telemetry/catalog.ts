import { defineTelemetryCatalog } from "@nandobfer/integracoes/telemetria"

/**
 * Operações que o Opex mede. Módulo puro (servidor e navegador). Operação nova entra aqui: nomes fixos, sem ids e sem
 * nada digitado. Ver aicontext/modules/telemetry.md.
 */
export const TELEMETRY_CATALOG = defineTelemetryCatalog([
    { name: "tasks.list.open", feature: "tasks", side: "browser", label: "Abrir a lista de tarefas", description: "Da entrada na tela até a lista aparecer" },
    { name: "tasks.list.read", feature: "tasks", side: "server", label: "Ler as tarefas no servidor", description: "Consulta da lista na API" },
    { name: "tasks.list.filter", feature: "tasks", side: "browser", label: "Filtrar a lista de tarefas", description: "Da mudança do filtro até a lista atualizar", event: "task_filter_apply" },
    { name: "observability.read", feature: "observability", side: "server", label: "Consultar a observabilidade", description: "Consulta do painel ou de um agente" },
    { name: "observability.detail.open", feature: "observability", side: "browser", label: "Abrir o detalhe de uma operação", description: "Do clique na operação até o detalhe aparecer" },
])

export type OpexTelemetryOperation = (typeof TELEMETRY_CATALOG)["names"][number]

/** A visita à página e a carga dela dividem o mesmo sorteio da amostragem. */
export const telemetryPageScope = (pathname: string) => `page:${pathname}`
