import { formatCount, formatMoment } from "@/features/observability/format"
import { CONFIG_SOURCE_LABELS, ENGINE_LABELS, type ConfigSource, type PrognosticEngine } from "../constants"
import type { PrognosticLimits } from "../schemas"
import type { ConsumptionDto } from "../types"
import { InfoList } from "./InfoList"

interface EngineSummaryProps {
    engine: PrognosticEngine
    source: ConfigSource
    providerLabel: string
    modelLabel: string
    variant: string | null
    consumption: ConsumptionDto
    limits: PrognosticLimits
    readCode: boolean
}

const usd = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" })

/** Quem roda, de onde veio a escolha, quem paga e até onde pode ir. */
export function EngineSummary({ engine, source, providerLabel, modelLabel, variant, consumption, limits, readCode }: EngineSummaryProps) {
    const { quota, pricing } = consumption
    return (
        <InfoList
            items={[
                { label: "Motor", value: ENGINE_LABELS[engine] },
                { label: "Modelo", value: [providerLabel, modelLabel || "não escolhido", variant].filter(Boolean).join(" · ") },
                { label: "Configuração", value: CONFIG_SOURCE_LABELS[source] },
                { label: "Origem do consumo", value: consumption.origin },
                {
                    label: "Cota",
                    value: (
                        <>
                            {quota.message}
                            {quota.windows.map(({ label, percentUsed, resetsAt }) => (
                                <span key={label} className="block text-xs text-muted-foreground">
                                    {label}: {Math.round(percentUsed)}% usado{resetsAt && `, renova em ${formatMoment(resetsAt)}`}
                                </span>
                            ))}
                        </>
                    ),
                },
                { label: "Preço", value: pricing.message },
                { label: "Limites", value: `${limits.maxMinutes} min, ${limits.maxSteps} passos, ${formatCount(limits.maxTokens)} tokens` },
                { label: "Teto", value: limits.maxCostUsd === null ? "Sem teto em dólares" : usd.format(limits.maxCostUsd) },
                { label: "Leitura de código", value: readCode ? "Permitida" : "Desligada" },
            ]}
        />
    )
}
