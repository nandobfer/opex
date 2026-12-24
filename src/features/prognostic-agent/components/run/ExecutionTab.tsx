"use client"

import { useRef } from "react"
import { VirtualStack } from "@/components/list/VirtualStack"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatMetricValue } from "@/components/metrics/format"
import { formatCount, formatPreciseMoment } from "@/features/observability/format"
import { cn } from "@/lib/utils"
import { STAGE_LABELS } from "../../constants"
import { formatRunCost } from "../../format"
import type { RunDetailDto, RunStepDto } from "../../types"
import { EngineSummary } from "../EngineSummary"
import { InfoList } from "../InfoList"
import { RunStages } from "./RunStages"

const TONE: Partial<Record<RunStepDto["kind"], string>> = { warning: "text-(--chart-negative-3)", error: "text-(--chart-negative-1)" }

/** Etapas, passos, consumo e a configuração congelada no disparo. */
export function ExecutionTab({ run }: { run: RunDetailDto }) {
    const scrollRef = useRef<HTMLDivElement>(null)
    const { config, usage, cost, steps } = run
    return (
        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Etapas e passos</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <RunStages stages={run.stages} />
                    {steps.length > 0 && (
                        <div ref={scrollRef} className="max-h-96 overflow-y-auto border-t pt-3">
                            <VirtualStack
                                count={steps.length}
                                scrollRef={scrollRef}
                                estimateSize={48}
                                getKey={(index) => String(index)}
                                renderItem={(index) => {
                                    const { at, stage, kind, label } = steps[index]!
                                    return (
                                        <div className="py-1.5 text-sm">
                                            <p className={cn("break-words", TONE[kind])}>{label}</p>
                                            <p className="text-xs tabular-nums text-muted-foreground">
                                                {formatPreciseMoment(at)} · {STAGE_LABELS[stage]}
                                            </p>
                                        </div>
                                    )
                                }}
                            />
                        </div>
                    )}
                </CardContent>
            </Card>
            <div className="space-y-4">
                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Consumo</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <InfoList
                            items={[
                                { label: "Tokens", value: formatCount(usage.totalTokens) },
                                { label: "Passos", value: formatCount(usage.steps) },
                                { label: "Entrada", value: `${formatCount(usage.inputTokens)}, ${formatCount(usage.cachedTokens)} em cache` },
                                { label: "Saída", value: `${formatCount(usage.outputTokens)}, ${formatCount(usage.reasoningTokens)} de raciocínio` },
                                { label: "Custo", value: formatRunCost(cost) },
                                { label: "Preço de tabela", value: cost.tableUsd === null ? "Desconhecido" : formatMetricValue(cost.tableUsd, "usd") },
                            ]}
                        />
                        {cost.note && <p className="text-xs text-muted-foreground">{cost.note}</p>}
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Configuração usada</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <EngineSummary
                            engine={config.settings.engine}
                            source={config.source}
                            providerLabel={config.providerLabel}
                            modelLabel={config.modelLabel}
                            variant={config.variant}
                            consumption={run.consumption}
                            limits={config.settings.limits}
                            readCode={config.settings.readCode}
                        />
                        <InfoList
                            items={[
                                { label: "Iniciada por", value: run.author },
                                { label: "Versão do Opex", value: run.appVersion },
                                ...(config.settings.instructions ? [{ label: "Instruções adicionais", value: <span className="whitespace-pre-line">{config.settings.instructions}</span> }] : []),
                            ]}
                        />
                    </CardContent>
                </Card>
            </div>
        </div>
    )
}
