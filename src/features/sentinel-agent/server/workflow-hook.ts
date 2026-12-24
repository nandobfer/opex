/**
 * Ponto de montagem do Agente Sentinela no fluxo da mesa (`agentic/server/workflow.ts`, import dinâmico e
 * memorizado). Tudo o que o fluxo da mesa usa do Sentinela passa por aqui.
 */
export { sentinelApplies, sentinelExecutionFor, sentinelExecutionsFor, type SentinelExecutionStatus } from "./settings"
export { clearPendingDecisions, hasSavedTriage, runPlanTriage, type TriageOutcomeResult } from "./triage"
export { hasSavedDeviationReview, runDeviationReview, type DeviationOutcomeResult } from "./deviations"
export { approveDeviations, failOrphanEvaluations, humanReviewFor, implementBlockFor, prepareApply, prepareReplan, restoreForCancelledWait, restoreReview, restoreTriage, workbenchSentinelSummary } from "./decisions"
export { humanReviewPrSection } from "../prompt"
export { modelSwitchNotice } from "./model-chain"
