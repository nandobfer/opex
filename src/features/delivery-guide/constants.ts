import type { WorkbenchStage } from "@/features/agentic/constants"

/** Guia da entrega (OPE-282): aba "Entregue (N)" da mesa. Ver `aicontext/modules/delivery-guide.md`. */

export const DELIVERY_GUIDE_CONSUMPTION_ORIGIN = "delivery-guide"
export const DELIVERY_GUIDE_AUDIT_ENTITY = "DeliveryGuide"

export const DELIVERY_GUIDE_STATES = ["generating", "done", "empty", "failed", "interrupted", "superseded"] as const
export type DeliveryGuideState = (typeof DELIVERY_GUIDE_STATES)[number]

/** Prazo da geração inteira (preparo, leitura, resposta e correções). */
export const DELIVERY_GUIDE_TIMEOUT_MS = 10 * 60_000
/** Prazo do cálculo da versão do código no host. */
export const DELIVERY_GUIDE_REVISION_TIMEOUT_MS = 60_000
/** Prazo da leitura da versão que a prévia vai executar: ela antecede o build e não pode segurá-lo. */
export const DELIVERY_GUIDE_PREVIEW_READ_TIMEOUT_MS = 15_000
/** Conferência pedida há mais tempo que isto sem resultado: o processo dela caiu. */
export const DELIVERY_GUIDE_CHECK_STALE_MS = 2 * 60_000 + 30_000
/** Releitura da aba enquanto o guia está em andamento: um processo que caiu não publica o fim. */
export const DELIVERY_GUIDE_POLL_MS = 15_000
export const DELIVERY_GUIDE_MAX_ITEMS = 30

/** Etapas em que a mesa está preparando outra versão do código: o guia que existe é o da versão anterior. */
export const DELIVERY_GUIDE_PREVIOUS_STAGES: readonly WorkbenchStage[] = [
    "refining",
    "spec_ready",
    "planning",
    "plan_triage",
    "plan_review",
    "implementing",
    "sentinel_review",
    "sentinel_blocked",
    "adversarial_review",
    "adversarial_blocked",
    "build_queued",
]

/** Etapas a partir das quais a aba aparece mesmo sem guia. */
export const DELIVERY_GUIDE_TAB_STAGES: readonly WorkbenchStage[] = ["building", "preview", "opening_pr", "pr_open", "changes_requested", "resolving_conflicts", "fixing_ci", "merging_pr", "deleting_pr_branch", "finishing", "done"]
