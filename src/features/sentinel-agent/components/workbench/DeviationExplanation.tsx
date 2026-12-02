import { DEVIATION_EXPLANATION_LABELS, DEVIATION_EXPLANATION_PARTS } from "../../constants"
import type { DeviationExplanation as Explanation } from "../../types"

/** Classes do bloco da explicação (o skeleton da lista de desvios usa as mesmas). */
export const DEVIATION_EXPLANATION_CLASS = "rounded-lg border border-primary/30 bg-primary/5 p-3"

/** Explicação do redator em destaque no card de desvio (OPE-238, R3): três linhas rotuladas. */
export function DeviationExplanation({ explanation }: { explanation: Explanation }) {
    return (
        <section aria-label="O que mudou em relação ao plano" className={DEVIATION_EXPLANATION_CLASS}>
            <dl className="space-y-1.5 text-sm">
                {DEVIATION_EXPLANATION_PARTS.map((part) => (
                    <div key={part}>
                        <dt className="text-xs font-medium text-muted-foreground">{DEVIATION_EXPLANATION_LABELS[part]}</dt>
                        <dd className="text-foreground">{explanation[part]}</dd>
                    </div>
                ))}
            </dl>
        </section>
    )
}
