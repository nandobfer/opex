import type { MetricCounter, MetricGroup } from "@/features/observability/metric-types"
import type { IObservabilityProject } from "@/lib/db/models/Observability"

/**
 * Cadastro que ficava no código até a OPE-283: `TELEMETRY_PROJECTS` e `PROJECT_METRICS`. Cópia congelada, usada só pela migração
 * `seed-observability-projects`. Uma mudança aqui não chega a quem já migrou: o cadastro é editado em `/observabilidade`.
 */

type Outcome = "ok" | "cancelled" | "client" | "server" | "failure"

export interface SeedCounter {
    metric: string
    outcomeLabel?: string
    outcomes?: Readonly<Record<string, Outcome>>
    outcome?: Outcome
}

export interface SeedGroup {
    /** Preservado: as operações gravadas são `grupo.valor`. */
    id: string
    layer: "operation" | "request"
    operationLabel?: string
    single?: string
    total: SeedCounter
    failures?: SeedCounter
    histogram?: string
    limits?: readonly number[]
    durationSum?: string
    operations: Readonly<Record<string, readonly [feature: string, label: string]>>
}

export interface SeedProject {
    id: string
    name: string
    domain: string
    /** Slug do ambiente no Opex. */
    environment: string
    repository: string
}

export const SEED_PROJECTS: readonly SeedProject[] = [
    { id: "opex", name: "Opex", domain: "opex.nandoburgos.dev", environment: "opex-prod-7000", repository: "nandobfer/opex" },
    { id: "zaturno", name: "Zaturno", domain: "zaturno.com.br", environment: "zaturno", repository: "nandobfer/zaturno-crm" },
    { id: "grimfight", name: "Grimfight", domain: "grimfight.com.br", environment: "grimfight", repository: "nandobfer/grimfight" },
    // O código tinha `monnalisa.nandoburgos.dev`; o site do Umami é este.
    { id: "monnalisa", name: "Monnalisa", domain: "monnalisa.com.br", environment: "monnalisa", repository: "nandobfer/monnalisa" },
    { id: "fomia", name: "Fomia", domain: "fomia.nandoburgos.dev", environment: "fomia", repository: "nandobfer/fomia" },
    { id: "dndicas", name: "Dndicas", domain: "dndicas.com.br", environment: "dndicas-prod", repository: "nandobfer/dndicas" },
    { id: "portfolio", name: "Portfólio", domain: "nandoburgos.dev", environment: "nandoburgos-dev", repository: "nandobfer/portfolio-astro" },
    { id: "engramind", name: "Engramind", domain: "engramind.nandoburgos.dev", environment: "engramind-8000", repository: "nandobfer/engramind" },
]

const HTTP_LIMITS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const

export const SEED_METRICS: Readonly<Record<string, readonly SeedGroup[]>> = {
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

export const SEED_FEATURES: Readonly<Record<string, string>> = {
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

const counter = ({ metric, outcomeLabel, outcomes, outcome }: SeedCounter): MetricCounter => ({
    metric,
    outcomeLabel: outcomeLabel ?? null,
    outcomes: Object.entries(outcomes ?? {}).map(([value, meaning]) => ({ value, outcome: meaning })),
    outcome: outcome ?? null,
})

const group = (seed: SeedGroup): MetricGroup => ({
    id: seed.id,
    layer: seed.layer,
    operationLabel: seed.operationLabel ?? null,
    single: seed.single ?? null,
    total: counter(seed.total),
    failures: seed.failures ? counter(seed.failures) : null,
    histogram: seed.histogram ?? null,
    limits: seed.limits ? [...seed.limits] : null,
    durationSum: seed.durationSum ?? null,
})

/** Documento de um projeto como a migração o cria. */
export function seedProjectOf(seed: SeedProject, environmentId: string | null, websiteId: string | null, now: Date): Omit<IObservabilityProject, "_id"> {
    const groups = SEED_METRICS[seed.id] ?? []
    const operations = groups.flatMap((item) => Object.entries(item.operations).map(([value, [feature, label]]) => ({ operation: `${item.id}.${value}`, feature, label })))
    return {
        name: seed.name,
        website: websiteId ? { id: websiteId, name: seed.name, domain: seed.domain } : null,
        websiteHint: websiteId ? null : seed.domain,
        environmentId,
        environmentSince: null,
        repository: seed.repository,
        mappings: [{ effectiveFrom: null, groups: groups.map(group), at: now, by: "migration" }],
        operations,
        features: [...new Set([...operations.map(({ feature }) => feature), "other"])].map((id) => ({ id, label: SEED_FEATURES[id] ?? id })),
        sdk: null,
        pastRepositories: [],
        historyAt: null,
        pauses: [],
        archivedAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
        updatedBy: { id: "migration", name: "Migração", via: "migration" },
    }
}
