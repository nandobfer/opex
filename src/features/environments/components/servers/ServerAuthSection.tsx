"use client"

import { useState } from "react"
import { Controller, useWatch, type UseFormReturn } from "react-hook-form"
import { AnimatePresence, motion } from "framer-motion"
import { LockKeyhole } from "lucide-react"
import { FormSection } from "@/components/form-page/FormSection"
import { Field } from "@/components/ui/field"
import { OptionTabs } from "@/components/ui/option-tabs"
import { SecretValueInput } from "@/components/ui/secret-value-input"
import { SshPrivateKeyField, type LoadedKeyMeta } from "@/components/ui/ssh-key-field/SshPrivateKeyField"
import { useInspectPrivateKey, useRevealServerSecret } from "../../hooks/useEnvironmentServers"
import { serverSectionAnchor } from "../../server-editor-sections"
import { SERVER_AUTH_KINDS, SERVER_AUTH_LABELS, type EnvironmentServerInput } from "../../server-schemas"
import type { EnvironmentServerDto } from "../../types"

const AUTH_OPTIONS = SERVER_AUTH_KINDS.map((value) => ({ value, label: SERVER_AUTH_LABELS[value] }))
const swap = { initial: { opacity: 0, y: -4 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: 4 }, transition: { duration: 0.18 } }

/**
 * Autenticação: chave privada (enviada por arquivo ou colada; o Opex não gera chaves) com a passphrase em destaque
 * quando a chave é protegida por senha, ou senha. Os valores salvos nunca voltam à tela, só pelo Visualizar
 * (auditado); deixar o campo vazio mantém o salvo.
 */
export function ServerAuthSection({ form, server }: { form: UseFormReturn<EnvironmentServerInput>; server: EnvironmentServerDto | null }) {
    const errors = form.formState.errors
    const authKind = useWatch({ control: form.control, name: "authKind" }) ?? "key"
    const privateKey = useWatch({ control: form.control, name: "privateKey" })
    const fileName = useWatch({ control: form.control, name: "privateKeyFileName" }) ?? null
    const [loaded, setLoaded] = useState<LoadedKeyMeta | null>(null)
    const inspect = useInspectPrivateKey()
    const reveal = useRevealServerSecret(server?.id ?? null)
    const savedKind = server?.authKind ?? null
    const savedKey = savedKind === "key" && server?.hasPrivateKey ? server.keyInfo : null
    const newKey = privateKey ? { text: privateKey, fileName } : null
    // Senha da chave: a carregada agora ou, sem chave nova, a salva.
    const encrypted = newKey ? Boolean(loaded?.encrypted) : Boolean(savedKey?.encrypted)
    const passphraseSaved = Boolean(server?.hasPassphrase && savedKind === "key" && !newKey)

    return (
        <FormSection id={serverSectionAnchor("autenticacao")} title="Autenticação" description="O Opex não gera chaves: envie a chave privada do usuário (a pública fica no ~/.ssh/authorized_keys do servidor) ou use a senha.">
            <Controller
                control={form.control}
                name="authKind"
                render={({ field }) => <OptionTabs aria-label="Tipo de autenticação" options={AUTH_OPTIONS} value={field.value} onChange={field.onChange} />}
            />
            <AnimatePresence mode="wait" initial={false}>
                {authKind === "key" ? (
                    <motion.div key="key" {...swap} className="space-y-4">
                        <Field id="server-private-key" label="Chave privada" error={undefined}>
                            <SshPrivateKeyField
                                id="server-private-key"
                                value={newKey}
                                saved={savedKey ? { type: savedKey.type, fingerprint: savedKey.fingerprint, fileName: savedKey.fileName } : null}
                                error={errors.privateKey?.message}
                                inspect={async (text) => inspect.mutateAsync({ privateKey: text })}
                                onReveal={savedKey && server ? () => reveal("privateKey") : undefined}
                                onChange={(value, meta) => {
                                    setLoaded(meta)
                                    form.setValue("privateKey", value?.text ?? "", { shouldDirty: true, shouldValidate: true })
                                    form.setValue("privateKeyFileName", value?.fileName ?? null, { shouldDirty: true })
                                    if (!value) form.setValue("passphrase", "", { shouldDirty: true })
                                }}
                            />
                        </Field>
                        <AnimatePresence initial={false}>
                            {encrypted ? (
                                <motion.div key="passphrase" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                                    <div className="space-y-2 rounded-lg border border-warning/50 bg-warning/5 p-3" data-testid="passphrase-highlight">
                                        <p className="flex items-center gap-1.5 text-sm font-medium">
                                            <LockKeyhole className="h-4 w-4 text-warning" aria-hidden /> Esta chave é protegida por senha
                                        </p>
                                        <Field id="server-passphrase" label="Passphrase da chave" error={errors.passphrase?.message}>
                                            <Controller
                                                control={form.control}
                                                name="passphrase"
                                                render={({ field }) => (
                                                    <SecretValueInput
                                                        id="server-passphrase"
                                                        label="Passphrase"
                                                        configured={passphraseSaved}
                                                        statusLabel={passphraseSaved ? "Passphrase salva" : "Sem passphrase"}
                                                        action={field.value ? { action: "set", value: field.value } : undefined}
                                                        onChange={(action) => field.onChange(action?.action === "set" ? action.value : "")}
                                                        allowClear={false}
                                                        initiallyEditing={!passphraseSaved}
                                                        onReveal={passphraseSaved && server ? () => reveal("passphrase") : undefined}
                                                    />
                                                )}
                                            />
                                        </Field>
                                    </div>
                                </motion.div>
                            ) : null}
                        </AnimatePresence>
                    </motion.div>
                ) : (
                    <motion.div key="password" {...swap}>
                        <Field id="server-password" label="Senha SSH" error={errors.password?.message}>
                            <Controller
                                control={form.control}
                                name="password"
                                render={({ field }) => {
                                    const saved = Boolean(server?.hasPassword && savedKind === "password")
                                    return (
                                        <SecretValueInput
                                            id="server-password"
                                            label="Senha"
                                            configured={saved}
                                            statusLabel={saved ? "Senha salva" : "Sem senha"}
                                            action={field.value ? { action: "set", value: field.value } : undefined}
                                            onChange={(action) => field.onChange(action?.action === "set" ? action.value : "")}
                                            allowClear={false}
                                            initiallyEditing={!saved}
                                            onReveal={saved && server ? () => reveal("password") : undefined}
                                        />
                                    )
                                }}
                            />
                        </Field>
                    </motion.div>
                )}
            </AnimatePresence>
            {savedKind && savedKind !== authKind ? (
                <p className="text-xs text-muted-foreground">Ao salvar, a {savedKind === "key" ? "chave privada salva é apagada" : "senha salva é apagada"} e passa a valer a {SERVER_AUTH_LABELS[authKind].toLowerCase()}.</p>
            ) : null}
        </FormSection>
    )
}
