import { Badge } from "@/components/ui/badge"
import { EFFORT_LABELS, PROPOSAL_STATUS_LABELS, PROPOSAL_TYPE_LABELS } from "../../constants"
import { formatDay } from "../../format"
import type { ProposalDto } from "../../types"
import { InfoList, type InfoItem } from "../InfoList"

export const ProposalBadges = ({ proposal: { status, type, code, effort } }: { proposal: ProposalDto }) => (
    <div className="flex flex-wrap gap-1.5">
        <Badge variant={status === "open" ? "default" : "outline"}>{PROPOSAL_STATUS_LABELS[status]}</Badge>
        <Badge variant="outline">{PROPOSAL_TYPE_LABELS[type]}</Badge>
        <Badge variant="outline">{code ?? "Épico"}</Badge>
        <Badge variant="outline">Esforço {EFFORT_LABELS[effort].toLowerCase()}</Badge>
    </div>
)

const BRIEF = [
    { key: "experience", label: "Experiência" },
    { key: "rules", label: "Regras" },
    { key: "acceptance", label: "Critérios de aceite" },
    { key: "tests", label: "Testes" },
] as const

/** O texto vigente da proposta; `extra` = linhas próprias de quem mostra. */
export function ProposalText({ proposal, extra = [], stacked = false }: { proposal: ProposalDto; extra?: readonly InfoItem[]; stacked?: boolean }) {
    const { impact, risk, expectedResult, reassessment, brief, edited, decision, status } = proposal
    return (
        <div className="space-y-3">
            {edited && (
                <p className="text-xs text-muted-foreground">
                    Texto editado por você em {formatDay(edited.at)}.{edited.outdated && " Uma análise mais nova trouxe outro texto, que não substituiu o seu."}
                </p>
            )}
            {status === "discarded" && decision?.reason && <p className="break-words rounded-md border bg-muted/40 p-2 text-sm">Descartada em {formatDay(decision.at)}: {decision.reason}</p>}
            <InfoList className={stacked ? "sm:grid-cols-1" : undefined} items={[{ label: "Impacto", value: impact }, { label: "Risco", value: risk }, { label: "Resultado esperado", value: expectedResult }, { label: "Como reavaliar", value: reassessment }, ...extra]} />
            {brief ? (
                BRIEF.map(
                    ({ key, label }) =>
                        brief[key].length > 0 && (
                            <section key={key} className="space-y-1">
                                <h4 className="text-xs text-muted-foreground">{label}</h4>
                                <ul className="list-disc space-y-1 break-words pl-5 text-sm">
                                    {brief[key].map((item) => (
                                        <li key={item}>{item}</li>
                                    ))}
                                </ul>
                            </section>
                        ),
                )
            ) : (
                <p className="text-sm text-(--chart-negative-3)">Faltam a experiência, os critérios de aceite e os testes. Edite a proposta para poder aprovar.</p>
            )}
        </div>
    )
}
