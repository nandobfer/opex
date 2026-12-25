"use client"

import type { ReactNode } from "react"
import { Badge } from "@/components/ui/badge"
import { Disclosure } from "@/components/ui/disclosure"
import { CATEGORY_LABELS, FINDING_KIND_LABELS } from "../constants"
import type { FactDto, FindingDto, RunDetailDto } from "../types"
import { ConfidenceBadge, SeverityBadge } from "./badges"
import { FactItem } from "./run/FactItem"

const Block = ({ title, children }: { title: string; children: ReactNode }) => (
    <section className="space-y-1">
        <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
        <div className="break-words text-sm">{children}</div>
    </section>
)

type Expired = RunDetailDto["expiredFacts"]

export const FactList = ({ facts, codes, expired }: { facts: readonly FactDto[]; codes?: ReadonlyMap<string, string>; expired?: Expired }) => (
    <ul className="divide-y">
        {facts.map((fact) => (
            <li key={fact.id}>
                <FactItem fact={fact} code={fact.taskId ? codes?.get(fact.taskId) : undefined} expired={expired?.[fact.id]} />
            </li>
        ))}
    </ul>
)

interface FindingArticleProps {
    finding: FindingDto
    facts: ReadonlyMap<string, FactDto>
    codes?: ReadonlyMap<string, string>
    expired?: Expired
}

/** Um achado: o que os dados mostram fica separado das hipóteses e do que aponta o contrário. */
export function FindingArticle({ finding, facts, codes, expired }: FindingArticleProps) {
    const list = (ids: readonly string[]) => <FactList facts={ids.flatMap((id) => facts.get(id) ?? [])} codes={codes} expired={expired} />
    return (
        <article className="space-y-4">
            <header className="space-y-2">
                <h3 className="break-words font-semibold">{finding.title}</h3>
                <div className="flex flex-wrap gap-1.5">
                    <Badge variant="outline">{FINDING_KIND_LABELS[finding.kind]}</Badge>
                    <Badge variant="outline">{CATEGORY_LABELS[finding.category]}</Badge>
                    <Badge variant="outline">{finding.code ?? "Épico"}</Badge>
                    <SeverityBadge severity={finding.severity} />
                    <ConfidenceBadge confidence={finding.confidence} />
                </div>
            </header>
            <Block title="O que os dados mostram">
                <ul className="space-y-1">
                    {finding.statements.map((statement) => (
                        <li key={statement}>{statement}</li>
                    ))}
                </ul>
            </Block>
            <Block title="Impacto, na leitura do agente">
                <p>{finding.impact}</p>
            </Block>
            {finding.hypotheses.length > 0 && (
                <Block title="Hipóteses, ainda não comprovadas">
                    <ul className="list-disc space-y-1 pl-5">
                        {finding.hypotheses.map((hypothesis) => (
                            <li key={hypothesis}>{hypothesis}</li>
                        ))}
                    </ul>
                </Block>
            )}
            {finding.counterEvidence.length > 0 && (
                <Block title="Evidência contrária">
                    <ul className="space-y-2">
                        {finding.counterEvidence.map(({ text, facts: ids }) => (
                            <li key={text}>
                                <p>{text}</p>
                                {list(ids)}
                            </li>
                        ))}
                    </ul>
                </Block>
            )}
            <Block title="Por que esta confiança">
                <p>{finding.confidenceReason}</p>
                {finding.adjustments.map((adjustment) => (
                    <p key={adjustment} className="text-muted-foreground">
                        {adjustment}
                    </p>
                ))}
            </Block>
            <Disclosure label={`Ver evidências (${finding.facts.length})`} openLabel="Ocultar evidências">
                {list(finding.facts)}
            </Disclosure>
        </article>
    )
}
