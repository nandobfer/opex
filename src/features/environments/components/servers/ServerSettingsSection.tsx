"use client"

import type { UseFormReturn } from "react-hook-form"
import { FormSection } from "@/components/form-page/FormSection"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import { FormNumberInput } from "@/components/ui/number-field"
import { useRegistryStatus } from "../../hooks/useEnvironments"
import { serverSectionAnchor } from "../../server-editor-sections"
import type { EnvironmentServerInput } from "../../server-schemas"

/** Pastas e registry: pasta base, porta do registry (com o estado, no Servidor do Opex), tags mantidas e o endereço dos links. */
export function ServerSettingsSection({ form, isDefault }: { form: UseFormReturn<EnvironmentServerInput>; isDefault: boolean }) {
    const errors = form.formState.errors.settings
    const registry = useRegistryStatus(isDefault)
    return (
        <FormSection id={serverSectionAnchor("pastas")} title="Pastas e registry" description="Onde os ambientes ficam no servidor, o registry local das imagens e o endereço dos links das portas.">
            <div className={FORM_GRID}>
                <Field id="server-base-dir" label="Pasta base no servidor (relativa ao $HOME)" error={errors?.baseDir?.message}>
                    <Input id="server-base-dir" className="font-mono" {...form.register("settings.baseDir")} />
                </Field>
                <Field id="server-registry-port" label="Porta do registry (127.0.0.1)" error={errors?.registryPort?.message}>
                    <FormNumberInput control={form.control} name="settings.registryPort" id="server-registry-port" min={1024} max={65535} />
                    {isDefault ? <p className="text-xs text-muted-foreground">Registry: {registry.isError ? "não foi possível conferir" : (registry.data?.detail ?? "conferindo…")}.</p> : null}
                </Field>
                <Field id="server-keep-tags" label="Tags mantidas por ambiente" error={errors?.keepTags?.message}>
                    <FormNumberInput control={form.control} name="settings.keepTags" id="server-keep-tags" min={1} max={50} />
                </Field>
                <Field id="server-port-link-host" label="Endereço dos links das portas" error={errors?.portLinkHost?.message}>
                    <Input id="server-port-link-host" className="font-mono" placeholder="192.168.0.64" aria-describedby="server-port-link-host-hint" {...form.register("settings.portLinkHost")} />
                    <p id="server-port-link-host-hint" className="text-xs text-muted-foreground">
                        Vazio = o endereço com que a tela foi aberta. Abrindo o Opex por um domínio (ex.: atrás da Cloudflare), informe o IP ou host do servidor, senão os links não abrem.
                    </p>
                </Field>
            </div>
        </FormSection>
    )
}
