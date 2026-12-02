"use client"

import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Eraser, Eye, Pencil, Undo2 } from "lucide-react"
import { RevealedSecret, useSecretReveal } from "@/components/ui/revealed-secret"
import { IconAction } from "@/components/ui/icon-action"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

/** Ação sobre um valor secreto: gravar um valor novo ou limpar (ausente = manter o salvo). */
export type SecretValueAction = { action: "set"; value: string } | { action: "clear" }

interface SecretValueInputProps {
    id: string
    /** Nome do campo, usado no placeholder ("Novo valor para senha"). */
    label: string
    /** Já existe um valor salvo (que nunca volta ao navegador). */
    configured: boolean
    /** Situação exibida sem edição (ex.: "Configurado", "Não configurado"). */
    statusLabel: string
    action: SecretValueAction | undefined
    onChange: (action: SecretValueAction | undefined) => void
    disabled?: boolean
    /** Motivo que bloqueia definir/substituir (ex.: chave de criptografia ausente). */
    editBlockedReason?: string | null
    /** Oferece "Limpar" quando há valor salvo (padrão: sim). */
    allowClear?: boolean
    /** Começa já no campo de digitação (ex.: linha nova). */
    initiallyEditing?: boolean
    /** Valor de várias linhas (ex.: chave privada): textarea com os caracteres mascarados. */
    multiline?: boolean
    /**
     * "Visualizar" do valor salvo (buscado na hora e auditado pelo servidor; some no Ocultar, ao sair ou em 1 min).
     * Sem a função, o campo não oferece Visualizar.
     */
    onReveal?: () => Promise<string>
}

const swap = { initial: { opacity: 0, y: -4 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: 4 }, transition: { duration: 0.18 } }

/**
 * Campo secreto somente-escrita: o valor salvo nunca é exibido. Só dá para substituir (valor novo)
 * ou limpar; "Desfazer" volta a manter o atual. Usado nos campos privados das integrações e nos
 * headers/variáveis dos MCPs do Agente Opex.
 */
export function SecretValueInput(props: SecretValueInputProps) {
    const secret = useSecretReveal(props.onReveal)
    if (!props.onReveal) return <SecretValueField {...props} />
    const mode = props.action?.action ? props.action.action : "keep"
    return (
        <div className="space-y-2">
            <SecretValueField {...props} reveal={{ loading: secret.loading, onReveal: () => void secret.reveal() }} />
            <AnimatePresence initial={false}>{secret.value !== null && mode === "keep" ? <RevealedSecret key="revealed" value={secret.value} noun={props.label.toLowerCase()} multiline={props.multiline} onHide={secret.hide} /> : null}</AnimatePresence>
        </div>
    )
}

function SecretValueField({ id, label, configured, statusLabel, action, onChange, disabled, editBlockedReason, allowClear = true, initiallyEditing = false, multiline = false, reveal }: SecretValueInputProps & { reveal?: { loading: boolean; onReveal: () => void } }) {
    const [editing, setEditing] = useState(initiallyEditing)
    const mode = action?.action === "clear" ? "clear" : editing || action?.action === "set" ? "set" : "keep"

    const reset = () => {
        setEditing(false)
        onChange(undefined)
    }

    return (
        <AnimatePresence mode="wait" initial={false}>
            {mode === "set" ? (
                <motion.div key="set" {...swap} className="flex gap-2">
                    {multiline ? (
                        <Textarea
                            id={id}
                            vim={false}
                            autoComplete="off"
                            spellCheck={false}
                            autoFocus={!initiallyEditing}
                            rows={5}
                            className="font-mono text-xs [-webkit-text-security:disc]"
                            placeholder={`Cole ${label.toLowerCase()}`}
                            value={action?.action === "set" ? action.value : ""}
                            onChange={(event) => onChange(event.target.value ? { action: "set", value: event.target.value } : undefined)}
                            disabled={disabled}
                        />
                    ) : (
                        <Input
                            id={id}
                            type="password"
                            autoComplete="new-password"
                            autoFocus={!initiallyEditing}
                            placeholder={`Novo valor para ${label.toLowerCase()}`}
                            value={action?.action === "set" ? action.value : ""}
                            onChange={(event) => onChange(event.target.value ? { action: "set", value: event.target.value } : undefined)}
                            disabled={disabled}
                        />
                    )}
                    {!initiallyEditing && <IconAction label="Desfazer" icon={Undo2} onClick={reset} className="h-10 w-10" />}
                </motion.div>
            ) : (
                <motion.div
                    key={mode}
                    {...swap}
                    className={cn("flex h-10 items-center justify-between gap-2 rounded-md border px-3", mode === "clear" ? "border-destructive/40 bg-destructive/5" : "bg-muted/40")}
                >
                    <span className="flex items-center gap-2 text-sm">
                        {mode === "clear" ? (
                            <span className="text-destructive">Será removido ao salvar</span>
                        ) : (
                            <>
                                <span className={cn(configured ? "text-foreground" : "text-muted-foreground")}>{statusLabel}</span>
                                {configured && <span className="tracking-widest text-muted-foreground">••••••••</span>}
                            </>
                        )}
                    </span>
                    <span className="-mr-2 flex items-center">
                        {mode === "clear" ? (
                            <IconAction label="Desfazer" icon={Undo2} onClick={reset} />
                        ) : (
                            <>
                                {configured && reveal ? <IconAction label="Visualizar" icon={Eye} busy={reveal.loading} disabledReason={disabled ? "Indisponível" : null} onClick={reveal.onReveal} /> : null}
                                <IconAction
                                    label={configured ? "Substituir" : "Definir"}
                                    icon={Pencil}
                                    disabledReason={editBlockedReason ?? (disabled ? "Indisponível" : null)}
                                    onClick={() => setEditing(true)}
                                />
                                {configured && allowClear && <IconAction label="Limpar" icon={Eraser} tone="danger" disabledReason={disabled ? "Indisponível" : null} onClick={() => onChange({ action: "clear" })} />}
                            </>
                        )}
                    </span>
                </motion.div>
            )}
        </AnimatePresence>
    )
}
