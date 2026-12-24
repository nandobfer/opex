"use client"

import type { UseFormReturn } from "react-hook-form"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { FormToggleCard } from "@/components/ui/toggle-card"
import type { PrognosticSettings } from "../../schemas"
import { EngineFields } from "./EngineFields"
import { LimitFields } from "./LimitFields"

/** Os mesmos campos valem no padrão do agente, no ajuste do épico e na análise. */
export function SettingsFields({ form, idPrefix }: { form: UseFormReturn<PrognosticSettings>; idPrefix: string }) {
    return (
        <div className="space-y-6">
            <EngineFields form={form} idPrefix={idPrefix} />
            <LimitFields form={form} idPrefix={idPrefix} />
            <FormToggleCard<PrognosticSettings>
                control={form.control}
                name="readCode"
                id={`${idPrefix}-read-code`}
                label="Ler o código da versão publicada"
                description="O agente pode consultar trechos dos arquivos alterados pelos PRs das entregas escolhidas. Arquivos de ambiente e segredos ficam de fora."
            />
            <Field id={`${idPrefix}-instructions`} label="Instruções adicionais" error={form.formState.errors.instructions?.message}>
                <Textarea id={`${idPrefix}-instructions`} rows={5} placeholder="Ex.: priorize o tempo de resposta das telas de tarefas." {...form.register("instructions")} />
            </Field>
        </div>
    )
}
