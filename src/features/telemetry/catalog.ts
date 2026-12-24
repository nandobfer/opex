import { defineTelemetryCatalog } from "@nandobfer/integracoes/telemetria"

/**
 * Operações que o Opex mede. Módulo puro (servidor e navegador). Operação nova entra aqui: nomes fixos, sem ids e sem
 * nada digitado. Ver aicontext/modules/telemetry.md.
 */
export const TELEMETRY_CATALOG = defineTelemetryCatalog([
    { name: "tasks.list.open", feature: "tasks", side: "browser", label: "Abrir a lista de tarefas", description: "Da entrada na tela até a lista aparecer" },
    { name: "tasks.list.read", feature: "tasks", side: "server", label: "Ler as tarefas no servidor", description: "Consulta da lista na API" },
    { name: "tasks.list.filter", feature: "tasks", side: "browser", label: "Filtrar a lista de tarefas", description: "Da mudança do filtro até a lista atualizar", event: "task_filter_apply" },
])

export type OpexTelemetryOperation = (typeof TELEMETRY_CATALOG)["names"][number]

/** A visita à página e a carga dela dividem o mesmo sorteio da amostragem. */
export const telemetryPageScope = (pathname: string) => `page:${pathname}`
