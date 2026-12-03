import { SENTINEL_EXECUTION_LABELS, type SentinelExecution } from "../../constants"

/** "Triagem do plano · redator X · nota Y · limiar N%" (OPE-248); avaliação antiga sem `writer` mostra só a nota. */
export function evaluationMetaText(execution: SentinelExecution, evaluation: { writer?: string | null; scorer: string | null; threshold: number }): string {
    return [SENTINEL_EXECUTION_LABELS[execution], evaluation.writer ? `redator ${evaluation.writer}` : null, evaluation.scorer ? `nota ${evaluation.scorer}` : null, `limiar ${evaluation.threshold}%`].filter(Boolean).join(" · ")
}

/** Linha com a execução, os modelos que rodaram e o limiar com que a avaliação foi julgada (aba Sentinela da mesa). */
export function EvaluationMeta({ execution, evaluation }: { execution: SentinelExecution; evaluation: { writer?: string | null; scorer: string | null; threshold: number } }) {
    return (
        <p className="break-words text-xs text-muted-foreground" data-testid="sentinel-evaluation-meta">
            {evaluationMetaText(execution, evaluation)}
        </p>
    )
}
