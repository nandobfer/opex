"use client"

import type { UseFormReturn } from "react-hook-form"
import { FormSection } from "@/components/form-page/FormSection"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import { serverSectionAnchor } from "../../server-editor-sections"
import type { EnvironmentServerInput } from "../../server-schemas"

/** Identificação: o nome do servidor (como ele aparece em Servidores e nos ambientes). */
export function ServerIdentitySection({ form, isDefault }: { form: UseFormReturn<EnvironmentServerInput>; isDefault: boolean }) {
    const errors = form.formState.errors
    return (
        <FormSection id={serverSectionAnchor("identificacao")} title="Identificação" description={isDefault ? "O servidor onde o Opex roda: vem criado e não pode ser removido." : "Como o servidor aparece na lista de Servidores."}>
            <div className={FORM_GRID}>
                <Field id="server-name" label="Nome" error={errors.name?.message}>
                    <Input id="server-name" aria-invalid={errors.name ? true : undefined} placeholder="VPS de homologação" {...form.register("name")} />
                </Field>
            </div>
        </FormSection>
    )
}
