import { defineTelemetryCatalog } from "@nandobfer/integracoes/telemetria"

/**
 * Operações que o Opex mede. Módulo puro (servidor e navegador). Operação nova entra aqui: nomes fixos, sem ids e sem
 * nada digitado. Ver aicontext/modules/telemetry.md.
 */
export const TELEMETRY_CATALOG = defineTelemetryCatalog([
    { name: "tasks.list.open", feature: "tasks", side: "browser", label: "Abrir a lista de tarefas", description: "Da entrada na tela até a lista aparecer" },
    { name: "tasks.list.read", feature: "tasks", side: "server", label: "Ler as tarefas no servidor", description: "Consulta da lista na API" },
    { name: "tasks.list.filter", feature: "tasks", side: "browser", label: "Filtrar a lista de tarefas", description: "Da mudança do filtro até a lista atualizar", event: "task_filter_apply" },
    // Uma por tipo de consulta (`OBSERVABILITY_QUERIES`): custos muito diferentes não cabem num número só.
    { name: "observability.projects.read", feature: "observability", side: "server", label: "Consultar os projetos", description: "Situação das fontes, pelo painel ou por um agente" },
    { name: "observability.overview.read", feature: "observability", side: "server", label: "Consultar a visão geral", description: "Totais e versões, pelo painel ou por um agente" },
    { name: "observability.series.read", feature: "observability", side: "server", label: "Consultar a evolução", description: "Pontos no tempo, pelo painel ou por um agente" },
    { name: "observability.operations.read", feature: "observability", side: "server", label: "Consultar as operações", description: "Totais por operação, pelo painel ou por um agente" },
    { name: "observability.compare.read", feature: "observability", side: "server", label: "Consultar uma comparação", description: "Dois períodos ou versões, pelo painel ou por um agente" },
    { name: "observability.evidence.read", feature: "observability", side: "server", label: "Consultar as ocorrências", description: "Erros e lentidão, pelo painel ou por um agente" },
    { name: "observability.associations.read", feature: "observability", side: "server", label: "Consultar as associações", description: "Vínculos com tarefas, pelo painel ou por um agente" },
    { name: "observability.project.save", feature: "observability", side: "server", label: "Salvar um projeto", description: "Cadastro, edição, arquivamento e restauração, pela tela ou por um agente" },
    { name: "observability.project.check", feature: "observability", side: "server", label: "Conferir um projeto", description: "Leitura das fontes antes de salvar, pela tela ou por um agente" },
    { name: "observability.detail.open", feature: "observability", side: "browser", label: "Abrir o detalhe de uma operação", description: "Do clique na operação até o detalhe aparecer" },
])

export type OpexTelemetryOperation = (typeof TELEMETRY_CATALOG)["names"][number]

/** A visita à página e a carga dela dividem o mesmo sorteio da amostragem. */
export const telemetryPageScope = (pathname: string) => `page:${pathname}`
