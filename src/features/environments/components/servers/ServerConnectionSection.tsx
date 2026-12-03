"use client"

import type { UseFormReturn } from "react-hook-form"
import { FormSection } from "@/components/form-page/FormSection"
import { Field } from "@/components/ui/field"
import { FORM_GRID_3 } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import { FormNumberInput } from "@/components/ui/number-field"
import { serverSectionAnchor } from "../../server-editor-sections"
import type { EnvironmentServerInput } from "../../server-schemas"
import type { EnvironmentServerDto } from "../../types"
import { ConnectionTestPanel } from "./ConnectionTestPanel"

/** Conexão: host, porta e usuário, mais o Testar conexão (identidade do host, SSH, Docker e a pasta base). */
export function ServerConnectionSection({ form, server, testSignal = 0 }: { form: UseFormReturn<EnvironmentServerInput>; server: EnvironmentServerDto | null; testSignal?: number }) {
    const errors = form.formState.errors
    return (
        <FormSection id={serverSectionAnchor("conexao")} title="Conexão" description="Endereço do SSH do servidor. Toda conexão confere a impressão digital do host confiada aqui.">
            <div className={FORM_GRID_3}>
                <Field id="server-host" label="Host" error={errors.host?.message}>
                    <Input id="server-host" className="font-mono" aria-invalid={errors.host ? true : undefined} placeholder="192.168.0.64" autoComplete="off" {...form.register("host")} />
                </Field>
                <Field id="server-port" label="Porta SSH" error={errors.port?.message}>
                    <FormNumberInput control={form.control} name="port" id="server-port" min={1} max={65535} />
                </Field>
                <Field id="server-username" label="Usuário" error={errors.username?.message}>
                    <Input id="server-username" className="font-mono" aria-invalid={errors.username ? true : undefined} placeholder="deploy" autoComplete="off" {...form.register("username")} />
                </Field>
            </div>
            <ConnectionTestPanel form={form} server={server} runSignal={testSignal} />
        </FormSection>
    )
}
