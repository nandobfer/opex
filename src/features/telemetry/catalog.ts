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
    { name: "epics.health.open", feature: "epics", side: "browser", label: "Abrir o modo Saúde do grafo", description: "Da troca de modo até a saúde aparecer nos cartões", event: "epic_health_open" },
    { name: "epics.health.read", feature: "epics", side: "server", label: "Ler a saúde das entregas", description: "Consulta da saúde de um épico na API" },
    { name: "prognostic.findings.open", feature: "prognostic", side: "browser", label: "Abrir os achados de uma entrega", description: "Da abertura da aba Saúde até os achados aparecerem", event: "prognostic_findings_open" },
    { name: "prognostic.proposal.convert", feature: "prognostic", side: "server", label: "Criar a tarefa de uma proposta", description: "Tarefa e issue de cada proposta aprovada; a nova tentativa conta de novo" },
    { name: "prognostic.monitor.check", feature: "prognostic", side: "server", label: "Conferir um épico acompanhado", description: "Agenda, cobrança, orçamento e dados de um épico, sem IA" },
    { name: "prognostic.cycle.compare", feature: "prognostic", side: "server", label: "Comparar as correções", description: "Leitura do período depois de cada correção, sem IA" },
])

/** Nome de cada área do catálogo, quando o cadastro do projeto não tem um próprio. */
export const TELEMETRY_FEATURE_LABELS: Readonly<Record<string, string>> = { tasks: "Tarefas", observability: "Observabilidade", epics: "Épicos", prognostic: "Agente Prognóstico" }

export type OpexTelemetryOperation = (typeof TELEMETRY_CATALOG)["names"][number]

/** A visita à página e a carga dela dividem o mesmo sorteio da amostragem. */
export const telemetryPageScope = (pathname: string) => `page:${pathname}`
