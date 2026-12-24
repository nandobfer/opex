"use client"

import { useForm, useWatch } from "react-hook-form"
import { Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ProviderModelCard } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/components/shared/ProviderModelCard"
import { useAiProviderStatuses } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { statusesFor } from "@/features/ai/provider-choices"
import { curatorRunSchema } from "../../../schemas/migration"
import { useMigrationCurator } from "../../../hooks/useMemoryMigration"
import type { MemoryMigrationDto } from "../../../types"
import { Section } from "../../shared/Section"
import { BudgetWarnings } from "./BudgetWarnings"
import { CuratorReport } from "./CuratorReport"
import { StepStatus } from "./StepStatus"

/** Etapa 2: o curador classifica cada memória com o provedor e o modelo escolhidos aqui. */
export function CuratorStep({ state }: { state: MemoryMigrationDto }) {
    const statuses = useAiProviderStatuses()
    const form = useForm<{ provider: string | null; model: string | null; variant: string | null }>({
        defaultValues: { provider: state.curator?.provider ?? null, model: state.curator?.model ?? null, variant: state.curator?.variant ?? null },
    })
    const [provider, model, variant] = useWatch({ control: form.control, name: ["provider", "model", "variant"] })
    const run = useMigrationCurator()
    const busy = Object.values(state.steps).some((step) => step.status === "running")
    const input = { provider, model, variant }
    const valid = curatorRunSchema.safeParse(input).success
    const start = () => {
        const parsed = curatorRunSchema.safeParse(input)
        if (parsed.success) run.mutate(parsed.data)
    }
    return (
        <Section title="2. Triagem pelo curador" info="O curador lê cada lista inteira e decide, por memória: migrar, migrar reescrevendo, descartar ou revisar (dono). Memória escrita pelo dono nunca é descartada automaticamente.">
            {!state.backup ? (
                <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">Gere o backup antes de rodar o curador.</p>
            ) : (
                <>
                    <ProviderModelCard
                        form={form}
                        providers={statusesFor("apiText", statuses.providers)}
                        onProviderChange={(next) => {
                            if (next !== provider) form.reset({ provider: next, model: null, variant: null })
                        }}
                        hideAgent
                        idPrefix="curator"
                        disabled={busy}
                    />
                    <div className="flex justify-end">
                        <Button type="button" disabled={!valid || busy || run.isPending} onClick={start}>
                            {run.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="mr-2 h-4 w-4" aria-hidden />} {state.curator ? "Rodar o curador de novo" : "Rodar o curador"}
                        </Button>
                    </div>
                    <StepStatus step={state.steps.triage} onRetry={start} retrying={run.isPending} />
                    <StepStatus step={state.steps.compact} />
                    {state.report && <CuratorReport report={state.report} />}
                    <BudgetWarnings state={state} />
                </>
            )}
        </Section>
    )
}
