"use client"

import { useMemo, useState } from "react"
import { OptionTabs } from "@/components/ui/option-tabs"
import { sampleGraph } from "../../graph/sample"
import { EpicGraphScreen } from "./EpicGraphScreen"

const SAMPLES = {
    "24": { label: "24 tarefas, 58 dependências", count: 24, links: 58 },
    "50": { label: "50 tarefas", count: 50, links: 0 },
    "100": { label: "100 tarefas", count: 100, links: 0 },
} as const
type SampleId = keyof typeof SAMPLES
const OPTIONS = (Object.keys(SAMPLES) as SampleId[]).map((value) => ({ value, label: SAMPLES[value].label }))

/** Grafos grandes de demonstração para conferir leitura e fluidez. Nada é lido nem gravado no servidor. */
export function EpicGraphSamplePage() {
    const [sample, setSample] = useState<SampleId>("50")
    const graph = useMemo(() => sampleGraph(SAMPLES[sample].count, SAMPLES[sample].links), [sample])
    return (
        <div className="space-y-3">
            <OptionTabs<SampleId> aria-label="Tamanho da amostra" options={OPTIONS} value={sample} onChange={setSample} />
            <EpicGraphScreen key={sample} graph={graph} readOnly />
        </div>
    )
}
