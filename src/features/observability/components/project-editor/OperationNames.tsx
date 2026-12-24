"use client"

import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Disclosure } from "@/components/ui/disclosure"
import { Input } from "@/components/ui/input"
import { UNNAMED_FEATURE, withName } from "../../project-editor"
import type { MetricGroupOutput } from "../../project-schemas"
import { Pager } from "../Pager"

const PAGE_SIZE = 20

interface OperationNamesProps {
    values: readonly { value: string; exposed: boolean }[]
    names: MetricGroupOutput["names"]
    /** Erro do nome na posição `index` da lista gravada. */
    problem: (index: number, field: "label" | "feature") => string | undefined
    onChange: (names: MetricGroupOutput["names"]) => void
}

/** Nome e funcionalidade de cada operação. São só exibição: valem para todo o histórico. */
export function OperationNames({ values, names, problem, onChange }: OperationNamesProps) {
    const [page, setPage] = useState(1)
    if (values.length === 0) return null
    const invalid = names.some((_, index) => problem(index, "label") || problem(index, "feature"))
    const unnamed = values.filter(({ value }) => !names.some((item) => item.value === value)).length
    const shown = Math.min(page, Math.ceil(values.length / PAGE_SIZE))
    return (
        <Disclosure key={invalid ? "invalid" : "ok"} defaultOpen={invalid} label={`Nomes exibidos (${values.length})${unnamed > 0 ? `, ${unnamed} sem nome próprio` : ""}`} openLabel="Ocultar os nomes exibidos">
            <p className="pb-2 text-xs text-muted-foreground">Corrigir um nome vale para todo o histórico.</p>
            <ul className="divide-y rounded-md border">
                {values.slice((shown - 1) * PAGE_SIZE, shown * PAGE_SIZE).map(({ value, exposed }) => {
                    const index = names.findIndex((item) => item.value === value)
                    const current = names[index]
                    const error = index >= 0 ? (problem(index, "label") ?? problem(index, "feature")) : undefined
                    return (
                        <li key={value} className="space-y-1.5 p-2">
                            <span className="flex flex-wrap items-center gap-2">
                                <span className="break-all font-mono text-xs text-muted-foreground">{value}</span>
                                {!exposed && <Badge variant="outline">Não aparece mais</Badge>}
                            </span>
                            <div className="grid gap-2 sm:grid-cols-2">
                                <Input aria-label={`Nome de ${value}`} placeholder="Nome" value={current?.label ?? value} aria-invalid={index >= 0 && Boolean(problem(index, "label"))} onChange={(event) => onChange(withName(names, value, { label: event.target.value }))} />
                                <Input aria-label={`Funcionalidade de ${value}`} placeholder="Funcionalidade" value={current?.feature ?? UNNAMED_FEATURE} aria-invalid={index >= 0 && Boolean(problem(index, "feature"))} onChange={(event) => onChange(withName(names, value, { feature: event.target.value }))} />
                            </div>
                            {error && (
                                <p role="alert" className="text-xs text-destructive">
                                    {error}
                                </p>
                            )}
                        </li>
                    )
                })}
            </ul>
            <Pager page={shown} pageSize={PAGE_SIZE} total={values.length} onPage={setPage} />
        </Disclosure>
    )
}
