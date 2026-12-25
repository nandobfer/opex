import type { FactMetric } from "./types"

/** Agente Prognóstico (OPE-277). Módulo puro. Ver aicontext/modules/prognostic-agent.md. */

export const PROGNOSTIC_AGENT_NAME = "Agente Prognóstico"
export const PROGNOSTIC_AGENT_PATH = "/agente-prognostico"
export const PROGNOSTIC_QUERY_KEY = "prognostic"
/** Origem gravada em `ai_consumption` e em `ai_usage_logs`. */
export const PROGNOSTIC_ORIGIN = "prognostic-agent"
export const PROGNOSTIC_AUDIT_ENTITY = "PrognosticoAnalise"
export const PROGNOSTIC_SETTINGS_AUDIT_ENTITY = "PrognosticoConfiguracao"
export const PROGNOSTIC_PROPOSAL_AUDIT_ENTITY = "PrognosticoProposta"

export const prognosticRunPath = (id: string, tab?: string) => `${PROGNOSTIC_AGENT_PATH}/analises/${id}${tab ? `?aba=${tab}` : ""}`
export const RUNS_TAB = "analises"
/** Abre a página do agente já na nova análise do épico. */
export const prognosticNewRunPath = (epicId: string) => `${PROGNOSTIC_AGENT_PATH}?aba=${RUNS_TAB}&nova=${epicId}`

/** `{ id, epicId, status, stage }` a cada mudança de uma análise. */
export const PROGNOSTIC_RUN_EVENT = "prognostic-run-updated"
/** `{ epicId }` quando a saúde das entregas de um épico muda. */
export const PROGNOSTIC_HEALTH_EVENT = "prognostic-health-updated"
/** `{ epicId }` quando a configuração muda; `null` = o padrão do agente. */
export const PROGNOSTIC_SETTINGS_EVENT = "prognostic-settings-updated"
/** `{ epicId }` quando o dono edita, descarta, reabre ou aprova uma proposta. */
export const PROGNOSTIC_PROPOSALS_EVENT = "prognostic-proposals-updated"

export const PROGNOSTIC_ENGINES = ["opex", "opencode"] as const
export type PrognosticEngine = (typeof PROGNOSTIC_ENGINES)[number]
export const ENGINE_LABELS: Record<PrognosticEngine, string> = { opex: "Opex", opencode: "OpenCode no host" }

/** De onde veio a configuração de uma análise. */
export const CONFIG_SOURCES = ["agent", "epic", "run"] as const
export type ConfigSource = (typeof CONFIG_SOURCES)[number]
export const CONFIG_SOURCE_LABELS: Record<ConfigSource, string> = { agent: "Padrão do agente", epic: "Ajuste do épico", run: "Só esta análise" }

/** O que disparou a análise: o dono ou o acompanhamento do épico (OPE-279). */
export const RUN_TRIGGERS = ["manual", "periodic", "publication"] as const
export type RunTrigger = (typeof RUN_TRIGGERS)[number]
export const RUN_TRIGGER_LABELS: Record<RunTrigger, string> = { manual: "Manual", periodic: "Periódica", publication: "Depois de uma publicação" }

export const isAutomatic = (trigger: RunTrigger) => trigger !== "manual"

/** Resultado de uma correção, calculado pelo Opex entre a linha de base do achado e o período depois da publicação dela. */
export const COMPARISON_RESULTS = ["regression", "persistent", "partial", "resolved", "inconclusive"] as const
export type ComparisonResult = (typeof COMPARISON_RESULTS)[number]
export const COMPARISON_LABELS: Record<ComparisonResult, string> = { regression: "Regressão", persistent: "Persistente", partial: "Parcialmente resolvido", resolved: "Resolvido", inconclusive: "Inconclusivo" }

export const RUN_STATUSES = ["collecting", "analyzing", "validating", "completed", "no_evidence", "failed", "cancelled", "interrupted"] as const
export type RunStatus = (typeof RUN_STATUSES)[number]
export const ACTIVE_STATUSES = ["collecting", "analyzing", "validating"] as const satisfies readonly RunStatus[]
export const isActiveStatus = (status: RunStatus) => (ACTIVE_STATUSES as readonly RunStatus[]).includes(status)
export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
    collecting: "Coletando",
    analyzing: "Analisando",
    validating: "Validando",
    completed: "Concluída",
    no_evidence: "Sem evidência suficiente",
    failed: "Falhou",
    cancelled: "Cancelada",
    interrupted: "Interrompida",
}

export const RUN_STAGES = ["collecting", "analyzing", "validating"] as const
export type RunStage = (typeof RUN_STAGES)[number]
export const STAGE_LABELS: Record<RunStage, string> = { collecting: "Coleta dos dados", analyzing: "Análise pelo agente", validating: "Validação do relatório" }

export const HEALTH_STATES = ["not_evaluated", "waiting", "stable", "could_improve", "attention", "problem", "reassessing"] as const
export type HealthState = (typeof HEALTH_STATES)[number]
/** Resultados que uma análise pode gravar; os demais são calculados na leitura. */
export type HealthResult = Extract<HealthState, "stable" | "could_improve" | "attention" | "problem">
export const HEALTH_LABELS: Record<HealthState, string> = {
    not_evaluated: "Não avaliada",
    waiting: "Aguardando dados",
    stable: "Estável",
    could_improve: "Pode melhorar",
    attention: "Atenção",
    problem: "Com problema",
    reassessing: "Em reavaliação",
}

export const FINDING_CATEGORIES = ["reliability", "performance", "usage", "experience", "instrumentation"] as const
export type FindingCategory = (typeof FINDING_CATEGORIES)[number]
export const CATEGORY_LABELS: Record<FindingCategory, string> = { reliability: "Confiabilidade", performance: "Desempenho", usage: "Uso", experience: "Experiência", instrumentation: "Coleta e medição" }

/** Medições que sustentam cada categoria; ausente = qualquer uma. */
export const CATEGORY_METRICS: Partial<Record<FindingCategory, readonly FactMetric[]>> = { reliability: ["error_rate", "occurrences"], performance: ["average", "p50", "p95", "occurrences"], usage: ["usage", "pageviews", "event"] }

/** O que um achado afirma sobre um fato: só o valor, ou que ele subiu ou desceu em relação à referência. */
export const FACT_READINGS = ["value", "up", "down"] as const
export type FactReading = (typeof FACT_READINGS)[number]

export const FINDING_KINDS = ["problem", "opportunity"] as const
export type FindingKind = (typeof FINDING_KINDS)[number]
export const FINDING_KIND_LABELS: Record<FindingKind, string> = { problem: "Problema", opportunity: "Oportunidade" }

export const SEVERITIES = ["low", "medium", "high", "critical"] as const
export type Severity = (typeof SEVERITIES)[number]
export const SEVERITY_LABELS: Record<Severity, string> = { low: "Baixa", medium: "Média", high: "Alta", critical: "Crítica" }

export const CONFIDENCES = ["low", "medium", "high"] as const
export type Confidence = (typeof CONFIDENCES)[number]
export const CONFIDENCE_LABELS: Record<Confidence, string> = { low: "Baixa", medium: "Média", high: "Alta" }

export const PROPOSAL_TYPES = ["fix", "optimization", "improvement", "expansion"] as const
export type ProposalType = (typeof PROPOSAL_TYPES)[number]
export const PROPOSAL_TYPE_LABELS: Record<ProposalType, string> = { fix: "Correção", optimization: "Otimização", improvement: "Melhoria", expansion: "Expansão" }

/** `converting` = reservada por uma aprovação em andamento ou que parou no meio (OPE-278). */
export const PROPOSAL_STATUSES = ["open", "converting", "accepted", "discarded"] as const
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number]
export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = { open: "Aguardando decisão", converting: "Criando tarefa", accepted: "Aprovada", discarded: "Descartada" }
/** Propostas aprovadas de uma vez. */
export const MAX_APPROVALS = 20

export const EFFORTS = ["small", "medium", "large"] as const
export type Effort = (typeof EFFORTS)[number]
export const EFFORT_LABELS: Record<Effort, string> = { small: "Pequeno", medium: "Médio", large: "Grande" }

export const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS

export const WINDOW_PERIODS = ["7d", "14d", "30d", "90d"] as const
export type WindowPeriod = (typeof WINDOW_PERIODS)[number]
export const WINDOW_PERIOD_LABELS: Record<WindowPeriod, string> = { "7d": "7 dias", "14d": "14 dias", "30d": "30 dias", "90d": "90 dias" }
export const WINDOW_PERIOD_DAYS: Record<WindowPeriod, number> = { "7d": 7, "14d": 14, "30d": 30, "90d": 90 }
export const DEFAULT_PERIOD: WindowPeriod = "7d"
export const MIN_WINDOW_HOURS = 24
export const MAX_WINDOW_DAYS = 90

/** Uma entrega precisa deste tempo no ar para ser avaliada. */
export const MIN_HOURS_ON_AIR = 24
/** Estável exige prova: a taxa de erro não pode ter subido mais que isto (limite do intervalo de 95%) nem o tempo médio mais que o fator. */
export const STABLE_ERROR_MARGIN = 0.02
export const STABLE_DURATION_FACTOR = 1.1

/** Dois períodos só são comparados quando o menor tempo no ar é ao menos esta fração do maior. */
export const MIN_EXPOSURE_RATIO = 0.9

/** Amostragens mais distantes que isto não são comparáveis. */
export const MAX_SAMPLING_GAP = 0.05

/** "Estável" vale por este tempo depois do fim do período analisado; depois disso a entrega volta a aguardar dados (OPE-278). */
export const STABLE_VALID_DAYS = 30

/** Análises em andamento ao mesmo tempo, somando todos os épicos. */
export const MAX_ACTIVE_RUNS = 2

export const HEARTBEAT_MS = 15_000
export const HEARTBEAT_STALE_MS = 90_000

/** Limites de volume por análise. */
export const MAX_FACTS = 400
export const MAX_FACTS_PER_READ = 60
export const MAX_READS = 40
export const MAX_TOOL_RESULT_CHARS = 24_000
export const MAX_DOSSIER_CHARS = 60_000
export const MAX_TEXT_CHARS = 60_000
export const MAX_FINDINGS = 20
export const MAX_PROPOSALS = 20
export const MAX_STEPS_LOG = 200
export const MAX_CODE_LINES = 400
export const MAX_CODE_READS = 12
/** Resposta de um passo no motor Opex: limita o pior caso do teto financeiro. */
export const MAX_OUTPUT_TOKENS = 16_000
/** Maior resposta, com raciocínio, dos modelos conhecidos da Anthropic: usada no pior caso do teto financeiro. */
export const MAX_REASONING_OUTPUT_TOKENS = 128_000

export const READ_DELIVERY_TOOL = "read_delivery"
export const READ_CODE_TOOL = "read_release_code"

export const PROGNOSTIC_MCP_PATH = "/api/prognostic-agent/mcp"
/** Prefixo do nome do MCP temporário no OpenCode do host; o resto é o id da análise. */
export const PROGNOSTIC_MCP_PREFIX = "opex_prognostico_"
