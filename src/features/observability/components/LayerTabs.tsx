"use client"

import { OptionTabs } from "@/components/ui/option-tabs"
import { LAYER_LABELS } from "../constants"
import type { MetricLayer } from "../project-metrics"

/** Camada em exibição: a escolhida, se houver dados dela; senão, a primeira. */
export const activeLayer = <T extends { layer: MetricLayer }>(items: readonly T[], chosen: MetricLayer | "") => items.find(({ layer }) => layer === chosen) ?? items[0]

/** Troca entre ações do produto e chamadas HTTP; some quando o projeto só tem uma delas. */
export function LayerTabs({ layers, value, onChange }: { layers: readonly MetricLayer[]; value: MetricLayer; onChange: (layer: MetricLayer) => void }) {
    if (layers.length < 2) return null
    return <OptionTabs aria-label="Tipo de medição" options={layers.map((layer) => ({ value: layer, label: LAYER_LABELS[layer] }))} value={value} onChange={onChange} />
}
