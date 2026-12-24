"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Check, FlaskConical, Loader2 } from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { ProviderModelCard } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard"
import { TemperatureInput } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/TemperatureInput"
import type { AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { REDATOR_SOURCE_PROVIDERS } from "../../../../ai-source"
import { AI_SOURCE_HELP } from "../../../../help/ai-source"
import { redatorSourceSchema, temperatureSchema } from "../../../../schemas/ai-source"
import type { AiSourceSectionDto } from "../../../../types"
import { InfoField } from "../../../shared/InfoField"
import { SourceStatus } from "./SourceStatus"
import { TestResult } from "./TestResult"
import { useSourceActions } from "./useSourceActions"

/** Campos na forma do `ProviderModelCard`; as regras continuam as do `redatorSourceSchema`. */
const redatorFormSchema = z
    .object({
        provider: z.string().nullable(),
        model: z.string().nullable(),
        variant: z.string().nullable(),
        fallbacks: z.array(z.object({ model: z.string(), variant: z.string().nullable() })),
        temperature: temperatureSchema.unwrap(),
    })
    .superRefine((value, ctx) => {
        for (const issue of redatorSourceSchema.safeParse(toSource(value)).error?.issues ?? []) {
            const [field, ...rest] = issue.path as (string | number)[]
            ctx.addIssue({ code: "custom", path: [field === "fallbackModels" ? "fallbacks" : field!, ...rest], message: issue.message })
        }
    })
type RedatorValues = z.output<typeof redatorFormSchema>

function toSource({ provider, model, variant, fallbacks, temperature }: { provider: string | null; model: string | null; variant: string | null; fallbacks: { model: string }[]; temperature: number | null }) {
    return { provider, model: model ?? "", variant, fallbackModels: fallbacks.map((item) => item.model), temperature }
}

/** Valor inicial: o último aplicado (snapshot) ou, sem ele, a configuração em uso quando bate com um provedor do Opex. */
export function redatorDefaults(state: AiSourceSectionDto): RedatorValues {
    const source = state.provider ? state : state.currentOpexProvider ? { ...state.current, provider: state.currentOpexProvider, fallbackModels: [] } : null
    return {
        provider: source?.provider ?? null,
        model: source?.model ?? null,
        variant: source?.variant ?? null,
        fallbacks: (source?.fallbackModels ?? []).map((model) => ({ model, variant: null })),
        temperature: source?.temperature ?? null,
    }
}

/** Redator: provedor, modelo, raciocínio e reservas no seletor da central; testar e aplicar. */
export function RedatorSourceSection({ state, providers, disabled }: { state: AiSourceSectionDto; providers: AiProviderStatusDto[]; disabled?: boolean }) {
    const form = useForm<RedatorValues>({ resolver: zodResolver(redatorFormSchema), mode: "onChange", defaultValues: redatorDefaults(state) })
    const temperature = useWatch({ control: form.control, name: "temperature" }) ?? null
    const actions = useSourceActions("redator")
    const errors = form.formState.errors
    // Lido sempre (fora de curto-circuito): o react-hook-form só acompanha `isValid` se ele for lido em toda renderização.
    const isValid = form.formState.isValid
    const options = { shouldDirty: true, shouldValidate: true }

    const submit = form.handleSubmit(async (values) => {
        if (await actions.runApply(redatorSourceSchema.parse(toSource(values)))) form.reset(values)
    })
    const runTest = form.handleSubmit((values) => actions.runTest(redatorSourceSchema.parse(toSource(values))))

    return (
        <div className="space-y-4" data-testid="redator-source">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">Redator</h3>
                <SourceStatus state={state} onResend={actions.resend} resending={actions.resending} />
            </div>
            <ProviderModelCard
                form={form}
                providers={REDATOR_SOURCE_PROVIDERS.flatMap((id) => providers.find((item) => item.id === id) ?? [])}
                onProviderChange={(next) => {
                    if (next === form.getValues("provider")) return
                    form.setValue("provider", next, options)
                    form.setValue("model", null, options)
                    form.setValue("variant", null, options)
                    form.setValue("fallbacks", [], options)
                    actions.clearOutcome()
                }}
                hideAgent
                idPrefix="redator-source"
                description={AI_SOURCE_HELP.redatorProvider}
                fallbacksName="fallbacks"
                fallbacksForAnyProvider
                fallbackVariants={false}
                fallbacksDescription={AI_SOURCE_HELP.fallbacks}
                disabled={disabled}
            >
                <InfoField id="redator-source-temperature" label="Temperatura" info={AI_SOURCE_HELP.temperature} error={errors.temperature?.message}>
                    <TemperatureInput id="redator-source-temperature" value={temperature} disabled={disabled} aria-invalid={Boolean(errors.temperature)} onChange={(next) => form.setValue("temperature", next, options)} />
                </InfoField>
            </ProviderModelCard>
            <TestResult outcome={actions.outcome} />
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" title={AI_SOURCE_HELP.test} disabled={disabled || !isValid || actions.testing} onClick={() => void runTest()}>
                    {actions.testing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <FlaskConical className="mr-2 h-4 w-4" aria-hidden />} Testar com esta chave
                </Button>
                <Button type="button" disabled={disabled || !isValid || actions.applying} onClick={() => void submit()}>
                    {actions.applying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Check className="mr-2 h-4 w-4" aria-hidden />} Aplicar no Redator
                </Button>
            </div>
        </div>
    )
}
