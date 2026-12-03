import { SENTINEL_EXECUTION_LABELS, type SentinelExecution } from "../../constants"
import { effectiveModels, type ModelsUsed } from "../../metrics"

type EvaluationModels = { writer?: string | null; scorer: string | null; modelsUsed?: ModelsUsed; threshold: number }

/**
 * "Triagem do plano · redator X · nota Y · limiar N%" (OPE-248). Os modelos são os que de fato responderam (F6):
 * "Y (configurado X)" no fallback, "X (sem chamada)" sem chamada; avaliação antiga sem o registro mostra o configurado
 * (e sem `writer`, só a nota).
 */
export function evaluationMetaText(execution: SentinelExecution, evaluation: EvaluationModels): string {
    const models = effectiveModels(evaluation)
    return [SENTINEL_EXECUTION_LABELS[execution], models.writer ? `redator ${models.writer}` : null, models.scorer ? `nota ${models.scorer}` : null, `limiar ${evaluation.threshold}%`].filter(Boolean).join(" · ")
}

/** Linha com a execução, os modelos que rodaram e o limiar com que a avaliação foi julgada (aba Sentinela da mesa). */
export function EvaluationMeta({ execution, evaluation }: { execution: SentinelExecution; evaluation: EvaluationModels }) {
    return (
        <p className="break-words text-xs text-muted-foreground" data-testid="sentinel-evaluation-meta">
            {evaluationMetaText(execution, evaluation)}
        </p>
    )
}
