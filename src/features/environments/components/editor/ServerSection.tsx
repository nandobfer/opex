"use client"

import Link from "next/link"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { AlertTriangle, ArrowRightLeft, Pencil, ShieldAlert } from "lucide-react"
import { Controller, useWatch, type UseFormReturn } from "react-hook-form"
import { FormNotice } from "@/components/form-page/FormNotice"
import { FormSection } from "@/components/form-page/FormSection"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { FORM_GRID } from "@/components/ui/form-grid"
import { OptionTabs, type OptionTabsOption } from "@/components/ui/option-tabs"
import { sectionAnchor } from "../../editor-sections"
import { DEFAULT_CODE_DELIVERY, type CodeDelivery, type EnvironmentInput } from "../../schemas"
import { serverAddress } from "../../server-view"
import type { EnvironmentDto, EnvironmentServerDto } from "../../types"
import { ConnectionDot, ServerPicker } from "../servers/ServerPicker"

/** Modo do código na Central num servidor remoto ("image" s\u00f3 na tela, desabilitada: chega na OPE-243). */
type CodeOption = CodeDelivery | "image"
const CODE_OPTIONS: OptionTabsOption<CodeOption>[] = [
    { value: "transfer", label: "Transferir o código pelo Opex", description: "O Opex envia o código da ref para o servidor; ele não precisa de acesso ao GitHub." },
    { value: "clone", label: "Clonar no servidor", description: "O servidor clona do GitHub com a credencial do Opex, sem gravá-la lá." },
    { value: "image", label: "Buildar no Opex e transferir a imagem", description: "Disponível em breve.", disabled: true, title: "Disponível em breve" },
]

interface Props {
    form: UseFormReturn<EnvironmentInput>
    env: EnvironmentDto | null
    servers: readonly EnvironmentServerDto[]
    loading: boolean
    githubTokenConfigured: boolean
    onCreate: () => void
    onEdit: (server: EnvironmentServerDto) => void
}

/**
 * Servidor e SSH (OPE-242): onde o ambiente roda. O Servidor do Opex é o padrão; num servidor remoto, o build e a execução
 * ficam nele e a Central escolhe como o código chega lá. Um servidor sem prontidão mostra o motivo com o atalho para
 * resolver; trocar o servidor de um ambiente implantado avisa que o próximo deploy move (e pergunta sobre a origem).
 */
export function ServerSection({ form, env, servers, loading, githubTokenConfigured, onCreate, onEdit }: Props) {
    const reduced = useReducedMotion()
    const serverId = useWatch({ control: form.control, name: "serverId" }) ?? null
    const sourceKind = useWatch({ control: form.control, name: "source.kind" })
    const delivery = useWatch({ control: form.control, name: "codeDelivery" }) ?? DEFAULT_CODE_DELIVERY
    const opex = servers.find((server) => server.isDefault) ?? null
    const selected = serverId ? (servers.find((server) => server.id === serverId) ?? null) : opex
    const remote = Boolean(selected && !selected.isDefault)
    const adopted = sourceKind === "adopted"
    const deployedId = env?.deployedOn ? (env.deployedOn.serverId ?? opex?.id ?? null) : null
    const deployedServer = deployedId ? (servers.find((server) => server.id === deployedId) ?? null) : null
    const changed = Boolean(env?.deployedOn && selected && deployedId && selected.id !== deployedId)
    const motionProps = reduced ? {} : { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0 }, transition: { duration: 0.2 } }

    const pick = (server: EnvironmentServerDto) => {
        form.setValue("serverId", server.isDefault ? null : server.id, { shouldDirty: true, shouldValidate: true })
        // Num servidor remoto, o build e a execução ficam nele (o PC com outros servidores chega na OPE-243).
        if (!server.isDefault) {
            if (form.getValues("buildOn") !== "server") form.setValue("buildOn", "server", { shouldDirty: true, shouldValidate: true })
            if (form.getValues("runOn") !== "server") form.setValue("runOn", "server", { shouldDirty: true, shouldValidate: true })
        }
    }

    return (
        <FormSection id={sectionAnchor("servidor")} title="Servidor e SSH" description="Onde o ambiente roda. Os comandos vão por SSH direto, com as credenciais guardadas no Opex.">
            <div className={FORM_GRID}>
                <Field id="environment-server" label="Servidor" error={form.formState.errors.serverId?.message} className="space-y-1.5 sm:col-span-2">
                    <Controller
                        control={form.control}
                        name="serverId"
                        render={() => <ServerPicker id="environment-server" servers={servers} value={serverId} onChange={pick} loading={loading} disabled={adopted && Boolean(env)} onCreate={adopted ? undefined : onCreate} />}
                    />
                    {adopted && env ? <p className="text-xs text-muted-foreground">Projeto adotado: os arquivos estão no servidor onde ele foi adotado, então ele não troca de servidor.</p> : null}
                </Field>
                {selected ? (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm sm:col-span-2" data-testid="server-summary">
                        <ConnectionDot server={selected} />
                        <span className="font-medium">{selected.name}</span>
                        <span className="font-mono text-xs text-muted-foreground">{serverAddress(selected)}</span>
                        <Button type="button" variant="ghost" size="sm" className="ml-auto gap-1.5" onClick={() => onEdit(selected)}>
                            <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar servidor
                        </Button>
                    </div>
                ) : null}
            </div>
            <AnimatePresence initial={false}>
                {selected && selected.readiness !== "ready" ? (
                    <motion.div key={`ready-${selected.id}`} {...motionProps} className="mt-4 overflow-hidden">
                        <FormNotice
                            tone={selected.readiness === "host-key-mismatch" ? "destructive" : "warning"}
                            icon={selected.readiness === "host-key-mismatch" ? ShieldAlert : AlertTriangle}
                            actions={
                                <Button type="button" variant="outline" size="sm" onClick={() => onEdit(selected)}>
                                    Resolver em {selected.name}
                                </Button>
                            }
                        >
                            {selected.reason}. O deploy e as ações deste ambiente ficam parados até lá.
                        </FormNotice>
                    </motion.div>
                ) : null}
                {sourceKind === "central" && remote ? (
                    <motion.div key="code" {...motionProps} className="mt-4 space-y-2 overflow-hidden">
                        <Field id="environment-code-delivery" label="Como o código chega ao servidor">
                            <OptionTabs<CodeOption>
                                id="environment-code-delivery"
                                aria-label="Como o código chega ao servidor"
                                options={CODE_OPTIONS}
                                value={delivery}
                                onChange={(value) => value !== "image" && form.setValue("codeDelivery", value, { shouldDirty: true })}
                                className="w-full"
                            />
                        </Field>
                        {delivery === "clone" && !githubTokenConfigured ? (
                            <FormNotice
                                tone="warning"
                                icon={AlertTriangle}
                                actions={
                                    <Button asChild variant="outline" size="sm">
                                        <Link href="/integracoes/github">Ir para Integrações › GitHub</Link>
                                    </Button>
                                }
                            >
                                Clonar no servidor precisa de um token em Integrações › GitHub. Sem ele, o deploy falha: cadastre o token ou use Transferir o código pelo Opex.
                            </FormNotice>
                        ) : null}
                    </motion.div>
                ) : null}
                {changed && selected ? (
                    <motion.div key="moved" {...motionProps} className="mt-4 overflow-hidden">
                        <FormNotice tone="warning" icon={ArrowRightLeft}>
                            Está no ar em {deployedServer?.name ?? "outro servidor"}. O próximo deploy sobe em {selected.name} e derruba em {deployedServer?.name ?? "outro servidor"}; no deploy você escolhe se os volumes e a pasta ficam em {deployedServer?.name ?? "lá"} ou são apagados.
                        </FormNotice>
                    </motion.div>
                ) : null}
            </AnimatePresence>
        </FormSection>
    )
}
