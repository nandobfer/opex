/**
 * Métricas que cada projeto expõe no Prometheus e o que cada valor significa. Só o que está aqui é consultado: nenhum nome
 * de métrica vem da tela ou de um agente. As operações do SDK (`app_operation_*`) ficam fora: a fonte delas é o MongoDB, e
 * somar as duas contaria em dobro.
 */

/** `operation` = ação do produto; `request` = chamada HTTP. São medidas diferentes do mesmo uso e nunca se somam. */
export type MetricLayer = "operation" | "request"

/** `ok`, `cancelled` ou o tipo do erro. */
export type MetricOutcome = "ok" | "cancelled" | "client" | "server" | "failure"

interface CounterDef {
    metric: string
    /** Label com o resultado. Sem ela, tudo conta como `outcome`; sem os dois, o projeto não informa o resultado e não há taxa. */
    outcomeLabel?: string
    outcomes?: Readonly<Record<string, MetricOutcome>>
    outcome?: MetricOutcome
}

export interface MetricGroup {
    /** Prefixo do nome da operação no Opex (`api.tasks`). */
    id: string
    layer: MetricLayer
    /** Label com o nome da operação; ausente = o grupo tem uma operação só, `single`. */
    operationLabel?: string
    single?: string
    total: CounterDef
    /** Falhas contadas à parte e já incluídas no total. Sem a série de falhas de uma operação, o resultado dela é desconhecido. */
    failures?: CounterDef
    /** Nome-base do histograma, com `_bucket` e `_sum`. */
    histogram?: string
    /** Limites das faixas do histograma, em segundos. */
    limits?: readonly number[]
    /** Soma das durações, em segundos, quando não há histograma: só dá a média. */
    durationSum?: string
    /** Funcionalidade e nome exibido de cada operação. Uma operação nova aparece com o próprio nome. */
    operations?: Readonly<Record<string, readonly [feature: string, label: string]>>
}

const HTTP_LIMITS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const

export const PROJECT_METRICS: Readonly<Record<string, readonly MetricGroup[]>> = {
    opex: [
        {
            id: "api",
            layer: "request",
            operationLabel: "operation",
            total: { metric: "opex_api_requests_total", outcomeLabel: "result", outcomes: { ok: "ok", client_error: "client", server_error: "server" } },
            histogram: "opex_api_request_duration_seconds",
            limits: [...HTTP_LIMITS, 30],
            operations: {
                tasks: ["tasks", "API de tarefas"],
                task_create: ["tasks", "Criar tarefa"],
                task_move: ["tasks", "Mover tarefa"],
                workbenches: ["workbenches", "API das mesas"],
                workbench_start: ["workbenches", "Abrir mesa"],
                workbench_refine: ["workbenches", "Refinar tarefa"],
                workbench_implement: ["workbenches", "Implementar plano"],
                workbench_approve: ["workbenches", "Aprovar prévia"],
                other: ["other", "Demais rotas da API"],
            },
        },
    ],
    zaturno: [
        {
            id: "op",
            layer: "request",
            operationLabel: "operation",
            total: { metric: "zaturno_operations_total", outcomeLabel: "outcome", outcomes: { success: "ok", redirect: "ok", rejected: "client", error: "server", aborted: "cancelled" } },
            histogram: "zaturno_operation_duration_seconds",
            limits: [0.025, ...HTTP_LIMITS, 30],
            operations: {
                api_read: ["api", "Leituras da API"],
                api_write: ["api", "Gravações da API"],
                auth: ["auth", "Autenticação"],
                webhook: ["webhooks", "Webhooks"],
                mcp: ["mcp", "Servidor MCP"],
                whatsapp_meta: ["whatsapp", "Envio pelo WhatsApp (Meta)"],
                whatsapp_web: ["whatsapp", "Envio pelo WhatsApp Web"],
            },
        },
    ],
    grimfight: [{ id: "http", layer: "request", single: "all", total: { metric: "grimfight_nginx_http_requests_total" }, operations: { all: ["site", "Requisições ao servidor (sem resultado)"] } }],
    monnalisa: [
        {
            id: "http",
            layer: "request",
            operationLabel: "operation",
            total: { metric: "monnalisa_http_requests_total", outcome: "ok" },
            failures: { metric: "monnalisa_http_failures_total", outcomeLabel: "kind", outcomes: { client: "client", server: "server", aborted: "cancelled" } },
            histogram: "monnalisa_http_request_duration_seconds",
            limits: HTTP_LIMITS,
            operations: {
                api: ["api", "API"],
                assets: ["site", "Arquivos do site"],
                auth: ["auth", "Autenticação"],
                health: ["health", "Verificação de saúde"],
                integrations: ["integrations", "Integrações"],
                landing: ["landing", "Página de apresentação"],
                landing_editor: ["landing", "Editor da página"],
                legal: ["legal", "Termos e privacidade"],
                mcp: ["mcp", "Servidor MCP"],
                page: ["site", "Páginas"],
            },
        },
    ],
    fomia: [
        {
            id: "op",
            layer: "operation",
            operationLabel: "operation",
            total: { metric: "fomia_operations_total", outcome: "ok" },
            failures: { metric: "fomia_operation_failures_total", outcome: "failure" },
            durationSum: "fomia_operation_duration_seconds_total",
            operations: {
                pantry_read: ["pantry", "Ler a despensa"],
                pantry_save: ["pantry", "Salvar a despensa"],
                receipt_save: ["receipts", "Salvar nota de compra"],
                recipe_adjust: ["recipes", "Ajustar receita"],
                recipe_cook: ["recipes", "Preparar receita"],
                recipe_create: ["recipes", "Criar receita"],
            },
        },
    ],
    dndicas: [
        {
            id: "http",
            layer: "request",
            operationLabel: "operation",
            total: { metric: "dndicas_http_requests_total", outcomeLabel: "result", outcomes: { success: "ok", client_error: "client", server_error: "server", aborted: "cancelled" } },
            histogram: "dndicas_http_request_duration_seconds",
            limits: [0.01, ...HTTP_LIMITS, 30],
            operations: {
                auth: ["auth", "Autenticação"],
                campaign_read: ["campaigns", "Ler campanha"],
                campaign_write: ["campaigns", "Gravar campanha"],
                dice: ["table", "Rolar dados"],
                maddox: ["maddox", "Agente Maddox"],
                next_assets: ["site", "Arquivos do site"],
                other_api: ["api", "Demais rotas da API"],
                scene_publish: ["table", "Publicar cena"],
                table_combat: ["table", "Combate"],
                table_read: ["table", "Ler a mesa"],
                table_rolls: ["table", "Rolagens da mesa"],
                table_write: ["table", "Gravar a mesa"],
                web: ["site", "Páginas"],
            },
        },
    ],
    portfolio: [
        {
            id: "http",
            layer: "request",
            operationLabel: "route",
            total: { metric: "portfolio_http_requests_total", outcomeLabel: "status", outcomes: { "1xx": "ok", "2xx": "ok", "3xx": "ok", "4xx": "client", "5xx": "server" } },
            histogram: "portfolio_http_request_duration_seconds",
            limits: [0.005, 0.01, 0.025, ...HTTP_LIMITS],
            operations: { home: ["site", "Página inicial"], asset: ["site", "Arquivos do site"], other: ["site", "Demais endereços"] },
        },
        {
            id: "contact",
            layer: "operation",
            single: "send",
            total: { metric: "portfolio_contact_total", outcomeLabel: "result", outcomes: { sent: "ok", bot: "cancelled", invalid: "client", limited: "client", failed: "server", unconfigured: "server" } },
            operations: { send: ["contact", "Enviar contato"] },
        },
    ],
    engramind: [
        {
            id: "op",
            layer: "operation",
            operationLabel: "operation",
            total: { metric: "engramind_operations_total", outcome: "ok" },
            failures: { metric: "engramind_operation_failures_total", outcome: "failure" },
            durationSum: "engramind_operation_duration_seconds_sum",
            operations: {
                get_context: ["context", "Montar contexto"],
                get_hints: ["context", "Buscar dicas"],
                get_memory: ["memories", "Ler memória"],
                create_memory: ["memories", "Criar memória"],
                update_memory: ["memories", "Alterar memória"],
                list_memories: ["memories", "Listar memórias"],
                search_memories: ["memories", "Buscar memórias"],
                list_channels: ["channels", "Listar canais"],
                get_channel: ["channels", "Ler canal"],
                subscribe: ["channels", "Assinar canal"],
                list_jobs: ["system", "Listar tarefas internas"],
                get_status: ["system", "Ler situação"],
                whoami: ["system", "Identificar acesso"],
            },
        },
    ],
}

export const FEATURE_LABELS: Readonly<Record<string, string>> = {
    api: "API",
    auth: "Autenticação",
    campaigns: "Campanhas",
    channels: "Canais",
    contact: "Contato",
    context: "Contexto",
    health: "Saúde",
    integrations: "Integrações",
    landing: "Página de apresentação",
    legal: "Termos",
    maddox: "Agente Maddox",
    mcp: "Servidor MCP",
    memories: "Memórias",
    other: "Outros",
    pantry: "Despensa",
    receipts: "Notas de compra",
    recipes: "Receitas",
    site: "Site",
    system: "Sistema",
    table: "Mesa de jogo",
    tasks: "Tarefas",
    webhooks: "Webhooks",
    whatsapp: "WhatsApp",
    workbenches: "Mesas",
}

export const featureLabel = (feature: string) => FEATURE_LABELS[feature] ?? feature

export const OUTCOME_LABELS: Readonly<Record<string, string>> = {
    client: "Pedido recusado (4xx)",
    server: "Falha no servidor (5xx)",
    failure: "Falha",
    validation: "Dados inválidos",
    unauthorized: "Sem acesso",
    not_found: "Não encontrado",
    conflict: "Conflito",
    rate_limited: "Limite de uso",
    timeout: "Tempo esgotado",
    network: "Falha de rede",
    unknown: "Não identificado",
}

export const errorTypeLabel = (type: string) => OUTCOME_LABELS[type] ?? type

/** Nome, funcionalidade e texto de uma operação do Prometheus a partir do valor da label. */
export function operationIdentity(group: MetricGroup, value: string): { name: string; feature: string; label: string } {
    const [feature, label] = group.operations?.[value] ?? ["other", value]
    return { name: `${group.id}.${value}`, feature, label }
}
