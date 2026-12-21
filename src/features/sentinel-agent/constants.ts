/**
 * Vocabulário do Agente Sentinela (OPE-232, módulo puro: tela e servidor). O Sentinela dá a cada item do
 * plano e a cada trecho do diff uma nota de 0 a 100% de "quanto isto precisa do dono": antes da
 * implementação vira **decisão do dono** (revisão do plano) e, depois, **desvio** (o plano aprovado não
 * previa). Ver `aicontext/modules/sentinel-agent.md`.
 *
 * Colisão de nome (conferida em 01/12/2026): existe um agente ROTINEIRO chamado "Sentinela" (slug
 * `sentinela`, página `/agentes-rotineiros/<id>`, identidade `opex/rotineiro-sentinela`, origem `routine-agent`).
 * Nenhum identificador abaixo coincide com os dele.
 */

export const SENTINEL_FEATURE = "sentinel-agent"
export const SENTINEL_AGENT_NAME = "Agente Sentinela"
export const SENTINEL_AI_TAB = "agente-sentinela" as const
export const SENTINEL_PAGE_PATH = "/agente-sentinela"
export const SENTINEL_AUDIT_ENTITY = "AgenteSentinela"

/**
 * As duas execuções do Sentinela (OPE-248): a triagem do plano (pós planejamento) e a conferência de desvios (pós
 * implementação), cada uma com modelos, ativação, limiar, tempo e instruções próprios.
 */
export const SENTINEL_EXECUTIONS = ["triage", "review"] as const
export type SentinelExecution = (typeof SENTINEL_EXECUTIONS)[number]
export const SENTINEL_EXECUTION_LABELS: Record<SentinelExecution, string> = { triage: "Triagem do plano", review: "Conferência de desvios" }

/**
 * Origens de consumo (`ai_consumption_logs`): redator e nota por modelo de texto, uma por execução (OPE-248, D4), e a
 * calibração. `sentinel-agent` é o histórico de antes da separação (as duas execuções juntas).
 */
export const SENTINEL_CONSUMPTION_ORIGIN = "sentinel-agent"
export const SENTINEL_EXECUTION_CONSUMPTION_ORIGINS: Record<SentinelExecution, string> = { triage: "sentinel-agent-triage", review: "sentinel-agent-review" }
export const SENTINEL_CALIBRATION_CONSUMPTION_ORIGIN = "sentinel-agent-calibration"
/**
 * Feature do consumo quando um modelo de decisão dá a nota (OPE-268: o JEV em `ai_usage_logs`, os demais no consumo do
 * provedor, como `origin`). Os valores são os de antes (`sentinel-agent-score` = histórico de antes da OPE-248).
 */
export const SENTINEL_SCORE_DECISION_FEATURE = "sentinel-agent-score"
export const SENTINEL_EXECUTION_DECISION_FEATURES: Record<SentinelExecution, string> = { triage: "sentinel-agent-triage-score", review: "sentinel-agent-review-score" }
export const SENTINEL_CALIBRATION_DECISION_FEATURE = "sentinel-agent-calibration"

/** Eventos em `private-app` (payload só com ids). */
export const SENTINEL_UPDATED_EVENT = "sentinel-updated"
export const SENTINEL_CALIBRATION_UPDATED_EVENT = "sentinel-calibration-updated"

/** Limiar padrão (%) das decisões e dos desvios; provisório até a calibração (ver a documentação do módulo). */
export const DEFAULT_THRESHOLD = 70

/** Limites da avaliação (custo e tempo previsíveis). */
export const PLAN_ITEMS_MAX = 40
export const DIFF_HUNKS_MAX = 120
export const DIFF_BYTES_MAX = 400_000
export const HUNK_TEXT_MAX = 4_000
export const SCORE_CONCURRENCY = 4
/** Explicação dos desvios pelo redator (OPE-238): desvios por chamada e corte do trecho do diff enviado. */
export const EXPLAIN_BATCH = 8
export const EXPLAIN_HUNK_MAX = 3_000
/** Tamanho máximo de cada parte da explicação gravada. */
export const EXPLANATION_PART_MAX = 600

export const SENTINEL_TIMEOUT_DEFAULT = 120
export const SENTINEL_TIMEOUT_MIN = 20
export const SENTINEL_TIMEOUT_MAX = 900

/**
 * "A mudança decorre do plano aprovado ou de uma decisão do dono?" (OPE-248) — acima: coberta; abaixo: não decidida;
 * entre: incerta.
 */
export const IN_PLAN_YES = 0.7
export const IN_PLAN_NO = 0.3

/** Níveis da nota (pergunta `score`), descritos como situações, sem julgamento. Valem 0, 25, 50, 75 e 100%. */
export const SCORE_LEVELS = [
    "Sem julgamento: texto, formatação ou registro que não muda o comportamento",
    "Mecânico: a mudança segue sozinha do pedido, sem escolha a fazer",
    "Mudança local que segue um padrão já existente no projeto",
    "Decisão: há mais de um caminho razoável e a escolha muda o comportamento ou o produto",
    "Decisão cara de errar: difícil de desfazer, afeta dados, contrato, acesso, cobrança ou outras áreas",
] as const

/**
 * Níveis da nota na CONFERÊNCIA DE DESVIOS (OPE-248, dono em 03/12/2026): o trecho é julgado contra o que o dono
 * decidiu (plano aprovado + respostas da triagem); não estar escrito no plano não eleva a nota. A triagem continua
 * com `SCORE_LEVELS`.
 */
export const REVIEW_SCORE_LEVELS = [
    "Sem julgamento: texto, formatação ou registro que não muda o comportamento",
    "Decorre do que foi aprovado: detalhe de implementação para cumprir o plano ou uma decisão do dono (nomes, código auxiliar, testes do pedido, ajustes de tela, validações, mensagens)",
    "Mudança local não descrita que segue um padrão já existente no projeto e não muda o que foi aprovado",
    "Decisão nova: muda o comportamento aprovado de um jeito que o dono não decidiu",
    "Decisão nova cara de errar: muda regra de negócio, contrato público, permissão, cobrança, modelo de dados ou enfraquece testes, sem decisão do dono",
] as const

/** Categorias atômicas (perguntas `noul`) que explicam a nota. */
export const SENTINEL_CATEGORIES = ["permission", "dataModel", "publicContract", "weakenedTest", "billing", "newDependency", "businessRule"] as const
export type SentinelCategory = (typeof SENTINEL_CATEGORIES)[number]
/**
 * Categorias sensíveis (D5 da OPE-248): com cobertura incerta, só elas fazem o trecho parar a mesa como desvio. Hoje
 * são todas as categorias (regra de negócio, contrato público, permissão, cobrança, modelo de dados, teste
 * enfraquecido e dependência nova).
 */
export const SENSITIVE_CATEGORIES: readonly SentinelCategory[] = SENTINEL_CATEGORIES

export const SENTINEL_CATEGORY_LABELS: Record<SentinelCategory, string> = {
    permission: "Permissão/autenticação",
    dataModel: "Modelo de dados",
    publicContract: "Contrato público",
    weakenedTest: "Teste enfraquecido",
    billing: "Cobrança",
    newDependency: "Dependência nova",
    businessRule: "Regra de negócio",
}

export const SENTINEL_CATEGORY_QUESTIONS: Record<SentinelCategory, string> = {
    permission: "Mexe em permissão, autenticação, sessão, token ou em quem pode fazer o quê?",
    dataModel: "Muda o modelo de dados (coleção, campo, índice, migração ou formato gravado)?",
    publicContract: "Muda um contrato público (rota de API, payload, evento, ferramenta de agente ou integração externa)?",
    weakenedTest: "Remove, pula ou afrouxa um teste ou uma verificação existente?",
    billing: "Mexe em cobrança, preço, custo, cota ou valores financeiros?",
    newDependency: "Adiciona uma dependência nova (biblioteca, serviço externo ou integração)?",
    businessRule: "Define ou muda uma regra de negócio que o pedido não deixou explícita?",
}

/** Modos do gate de desvios. */
export const DEVIATION_MODES = ["pause", "flag"] as const
export type DeviationMode = (typeof DEVIATION_MODES)[number]
export const DEVIATION_MODE_LABELS: Record<DeviationMode, { label: string; description: string }> = {
    pause: { label: "Pausar", description: "Com desvio, a mesa para antes do Adversário (ou da prévia/PR) até você decidir." },
    flag: { label: "Só sinalizar", description: "Os desvios ficam registrados e na Revisão humana, e a mesa segue." },
}

/** Tipos de resposta de uma decisão do plano. */
export const DECISION_KINDS = ["single", "multiple", "free"] as const
export type DecisionKind = (typeof DECISION_KINDS)[number]

/** Respostas de um desvio (D10: "Manter" aprova; as outras voltam ao planejador). */
export const DEVIATION_ANSWERS = ["keep", "revert", "other"] as const
export type DeviationAnswerKind = (typeof DEVIATION_ANSWERS)[number]
export const DEVIATION_ANSWER_LABELS: Record<DeviationAnswerKind, { label: string; description: string }> = {
    keep: { label: "Manter a mudança", description: "A mudança fica; o desvio é aprovado e não volta a parar a mesa." },
    revert: { label: "Reverter ao plano", description: "A mudança volta a seguir o plano aprovado." },
    other: { label: "Outra resposta", description: "Descreva o que fazer com esta mudança." },
}

/** Rótulos das três partes da explicação de um desvio (OPE-238, R3), no card e no que vai ao planejador. */
export const DEVIATION_EXPLANATION_LABELS = { planned: "O plano previa", changed: "A implementação fez", effect: "Efeito" } as const
export const DEVIATION_EXPLANATION_PARTS = ["planned", "changed", "effect"] as const

/** Estado de uma avaliação (triagem ou conferência de desvios). */
export const EVALUATION_STATES = ["running", "done", "failed"] as const
export type EvaluationState = (typeof EVALUATION_STATES)[number]
export const EVALUATION_STATE_LABELS: Record<EvaluationState, string> = { running: "Avaliando", done: "Concluída", failed: "Falhou" }

/** Desfecho da triagem do plano. */
export const TRIAGE_OUTCOMES = ["review", "auto-approved", "no-decisions", "applied", "failed"] as const
export type TriageOutcome = (typeof TRIAGE_OUTCOMES)[number]
export const TRIAGE_OUTCOME_LABELS: Record<TriageOutcome, string> = {
    review: "Pede decisão do dono",
    "auto-approved": "Aprovado automaticamente",
    "no-decisions": "Nada a decidir",
    applied: "Decisões enviadas ao planejador",
    failed: "Falhou",
}

/** Desfecho da conferência de desvios. */
export const REVIEW_OUTCOMES = ["clear", "flagged", "blocked", "approved", "replanned", "failed"] as const
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number]
export const REVIEW_OUTCOME_LABELS: Record<ReviewOutcome, string> = {
    clear: "Sem desvios",
    flagged: "Desvios sinalizados",
    blocked: "Aguardando decisão",
    approved: "Desvios aprovados",
    replanned: "Decisões enviadas ao planejador",
    failed: "Falhou",
}

/** Classificação de um trecho do diff (tabela de `decide.ts`). */
export const HUNK_CLASSES = ["ok", "flag", "deviation", "carried"] as const
export type HunkClass = (typeof HUNK_CLASSES)[number]

/** Calibração (backtest). */
export const CALIBRATION_STATES = ["queued", "running", "done", "failed", "cancelled"] as const
export type CalibrationState = (typeof CALIBRATION_STATES)[number]
export const CALIBRATION_STATE_LABELS: Record<CalibrationState, string> = { queued: "Na fila", running: "Rodando", done: "Concluída", failed: "Falhou", cancelled: "Cancelada" }
export const CALIBRATION_THRESHOLDS = [50, 55, 60, 65, 70, 75, 80, 85, 90] as const
export const CALIBRATION_SAMPLE_DEFAULT = 30
export const CALIBRATION_SAMPLE_MAX = 200

/** Paginação da aba Avaliações. */
export const EVALUATIONS_PAGE_LIMIT = 20
export const EVALUATIONS_PAGE_LIMIT_MAX = 100
export const EVALUATION_KINDS = ["triage", "review"] as const
export type EvaluationKind = (typeof EVALUATION_KINDS)[number]
export const EVALUATION_KIND_LABELS: Record<EvaluationKind, string> = { triage: "Triagem do plano", review: "Conferência de desvios" }

/** Arquivos que nunca são avaliados no diff (gerados ou de travamento). */
export const DIFF_EXCLUDED_PATTERNS = ["**/pnpm-lock.yaml", "**/package-lock.json", "**/yarn.lock", "**/bun.lockb", "**/dist/**", "**/.next/**", "**/*.min.js", "**/*.map", "**/*.snap"] as const
