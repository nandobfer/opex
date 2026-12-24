"use client"

import type { ReactNode } from "react"
import { motion } from "framer-motion"
import { SearchCheck } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { listContainer, listItem } from "@/components/motion/presets"
import { Badge } from "@/components/ui/badge"
import { Disclosure } from "@/components/ui/disclosure"
import { CATEGORY_LABELS, FINDING_KIND_LABELS } from "../../constants"
import type { FactDto, FindingDto, RunDetailDto } from "../../types"
import { ConfidenceBadge, SeverityBadge } from "../badges"
import { FactItem } from "./FactItem"

const Block = ({ title, children }: { title: string; children: ReactNode }) => (
    <section className="space-y-1">
        <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
        <div className="break-words text-sm">{children}</div>
    </section>
)

/** Achados, com o que os dados mostram separado das hipóteses e do que aponta o contrário. */
export function FindingsTab({ run }: { run: RunDetailDto }) {
    const findings = run.report?.findings ?? []
    if (findings.length === 0)
        return <EmptyState icon={SearchCheck} title={run.report ? "Nenhum achado" : "Sem relatório"} description={run.report ? "Os dados do período não sustentaram problemas nem oportunidades." : (run.message ?? "Os achados aparecem quando a análise termina.")} />
    const facts = new Map(run.facts.map((fact) => [fact.id, fact]))
    const codes = new Map(run.scope.deliveries.map(({ taskId, code }) => [taskId, code]))
    return (
        <motion.ul variants={listContainer} initial="hidden" animate="visible" className="space-y-4">
            {findings.map((finding) => (
                <motion.li key={finding.id} variants={listItem} className="rounded-xl border bg-card p-4 sm:p-5">
                    <Finding finding={finding} facts={facts} codes={codes} expired={run.expiredFacts} />
                </motion.li>
            ))}
        </motion.ul>
    )
}

interface FindingProps {
    finding: FindingDto
    facts: ReadonlyMap<string, FactDto>
    codes: ReadonlyMap<string, string>
    expired: RunDetailDto["expiredFacts"]
}

function Finding({ finding, facts, codes, expired }: FindingProps) {
    const list = (ids: readonly string[]) => (
        <ul className="divide-y">
            {ids.map((id) => {
                const fact = facts.get(id)
                return (
                    fact && (
                        <li key={id}>
                            <FactItem fact={fact} code={fact.taskId ? codes.get(fact.taskId) : undefined} expired={expired[id]} />
                        </li>
                    )
                )
            })}
        </ul>
    )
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
