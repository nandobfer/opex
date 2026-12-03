"use client"

import { useState, type ClipboardEvent, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { AlertCircle, Eye, FileKey2, KeyRound, Loader2, RefreshCw, Trash2, Undo2, UploadCloud } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FileDropzone } from "@/components/ui/file-dropzone"
import { RevealedSecret, useSecretReveal } from "@/components/ui/revealed-secret"
import { cn } from "@/lib/utils"
import { useSshKeyInput, type LoadedKeyMeta, type SshKeyValue } from "./useSshKeyInput"

export type { LoadedKeyMeta, SshKeyValue } from "./useSshKeyInput"

interface SshPrivateKeyFieldProps {
    id: string
    /** Chave nova carregada (o texto nunca é exibido); `null` = nenhuma nova. */
    value: SshKeyValue | null
    onChange: (value: SshKeyValue | null, meta: LoadedKeyMeta | null) => void
    /** Chave já salva (só os metadados). */
    saved?: { type: string | null; fingerprint: string | null; fileName: string | null } | null
    /** Tipo e impressão digital pelo servidor (PEM, que o navegador não deriva). */
    inspect?: (text: string) => Promise<{ type: string | null; fingerprint: string | null }>
    /** "Visualizar" da chave salva (buscada na hora e auditada). */
    onReveal?: () => Promise<string>
    /** Erro de validação do formulário. */
    error?: string
    disabled?: boolean
}

const swap = { initial: { opacity: 0, y: -4 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: 4 }, transition: { duration: 0.18 } }

/** Cartão da chave (carregada ou salva): ícone, tipo, impressão digital SHA256, nome do arquivo e as ações. */
function KeyCard({ title, meta, children }: { title: string; meta: { type: string | null; fingerprint: string | null; fileName: string | null }; children: ReactNode }) {
    return (
        <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-center">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                <KeyRound className="h-4 w-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-sm font-medium">
                    {title}
                    {meta.type ? <span className="ml-1.5 font-mono text-xs text-muted-foreground">{meta.type}</span> : null}
                </span>
                <span className="block break-all font-mono text-xs text-muted-foreground">{meta.fingerprint ?? "Impressão digital disponível depois de salvar"}</span>
                {meta.fileName ? (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <FileKey2 className="h-3.5 w-3.5" aria-hidden /> {meta.fileName}
                    </span>
                ) : null}
            </span>
            <span className="flex shrink-0 flex-wrap items-center gap-1">{children}</span>
        </div>
    )
}

/**
 * Campo da chave privada SSH (OPE-241): colar o texto (colar o bloco inteiro já carrega) ou enviar o arquivo
 * (clicar ou arrastar e soltar sobre o campo; lido no navegador, sem upload separado). Depois de carregada, a
 * chave não é exibida: o campo mostra o tipo, a impressão digital e o nome do arquivo, com Trocar e Remover.
 */
export function SshPrivateKeyField({ id, value, onChange, saved = null, inspect, onReveal, error, disabled }: SshPrivateKeyFieldProps) {
    const input = useSshKeyInput({ onChange, inspect })
    const reveal = useSecretReveal(onReveal)
    const [replacing, setReplacing] = useState(false)
    const [draft, setDraft] = useState("")
    const shownError = input.error ?? error ?? null
    const state = value && input.meta ? "loaded" : saved && !replacing ? "saved" : "empty"

    const tryText = (text: string) => {
        setDraft(text)
        if (/-----END [A-Z ]*PRIVATE KEY-----/.test(text) || /^(ssh-|ecdsa-|sk-)\S+\s+AAAA/.test(text.trim())) void input.load(text, null).then((ok) => ok && setDraft(""))
        else input.setError(null)
    }
    const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
        const text = event.clipboardData.getData("text")
        if (!text) return
        event.preventDefault()
        setDraft(text)
        void input.load(text, null).then((ok) => ok && setDraft(""))
    }
    const startReplace = () => {
        reveal.hide()
        input.clear()
        setDraft("")
        setReplacing(true)
    }

    return (
        <div className="space-y-2">
            <AnimatePresence mode="wait" initial={false}>
                {state === "loaded" && input.meta ? (
                    <motion.div key="loaded" {...swap} data-state="loaded">
                        <KeyCard title="Chave carregada" meta={input.meta}>
                            <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={disabled} onClick={startReplace}>
                                <RefreshCw className="h-4 w-4" aria-hidden /> Trocar
                            </Button>
                            <Button type="button" variant="ghost" size="sm" className="gap-1.5 text-destructive hover:text-destructive" disabled={disabled} onClick={() => (input.clear(), setReplacing(false))}>
                                <Trash2 className="h-4 w-4" aria-hidden /> Remover
                            </Button>
                        </KeyCard>
                    </motion.div>
                ) : state === "saved" && saved ? (
                    <motion.div key="saved" {...swap} data-state="saved">
                        <KeyCard title="Chave salva" meta={saved}>
                            {onReveal ? (
                                <Button type="button" variant="ghost" size="sm" className="gap-1.5" disabled={disabled || reveal.loading} onClick={() => void reveal.reveal()}>
                                    {reveal.loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />} Visualizar
                                </Button>
                            ) : null}
                            <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={disabled} onClick={startReplace}>
                                <RefreshCw className="h-4 w-4" aria-hidden /> Trocar
                            </Button>
                        </KeyCard>
                    </motion.div>
                ) : (
                    <motion.div key="empty" {...swap} data-state="empty">
                        <FileDropzone
                            onFiles={(files) => {
                                const file = files[0]
                                if (file) void input.loadFile(file)
                            }}
                            multiple={false}
                            disabled={disabled}
                            inputLabel="Enviar o arquivo da chave privada"
                            className={cn(shownError && "border-destructive/60")}
                            wrap={({ dragging, open }) => (
                                <div className="relative" data-dragging={dragging ? "true" : undefined}>
                                    <textarea
                                        id={id}
                                        aria-invalid={shownError ? true : undefined}
                                        aria-describedby={shownError ? `${id}-error` : undefined}
                                        spellCheck={false}
                                        autoComplete="off"
                                        rows={4}
                                        disabled={disabled}
                                        value={draft}
                                        onPaste={onPaste}
                                        onChange={(event) => tryText(event.target.value)}
                                        onBlur={() => draft.trim() && void input.load(draft, null).then((ok) => ok && setDraft(""))}
                                        placeholder="Cole a chave privada aqui (-----BEGIN OPENSSH PRIVATE KEY-----…)"
                                        className="block w-full resize-none rounded-lg bg-transparent px-3 pb-10 pt-3 font-mono text-xs [-webkit-text-security:disc] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                                    />
                                    <div className="pointer-events-none absolute inset-x-3 bottom-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                        <span className="pointer-events-auto flex items-center gap-1.5">
                                            <UploadCloud className={cn("h-3.5 w-3.5", dragging && "text-primary")} aria-hidden />
                                            {dragging ? (
                                                <span className="text-primary">Solte o arquivo da chave aqui</span>
                                            ) : (
                                                <>
                                                    ou arraste o arquivo, ou
                                                    <button type="button" disabled={disabled} onClick={open} className="font-medium text-primary underline underline-offset-2 hover:text-primary/80">
                                                        envie o arquivo
                                                    </button>
                                                    (id_ed25519, .pem, .key)
                                                </>
                                            )}
                                        </span>
                                        <span className="pointer-events-auto flex items-center gap-1">
                                            {input.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Lendo a chave" /> : null}
                                            {replacing && saved ? (
                                                <button type="button" className="flex items-center gap-1 hover:text-foreground" onClick={() => (input.clear(), setDraft(""), setReplacing(false))}>
                                                    <Undo2 className="h-3.5 w-3.5" aria-hidden /> Manter a salva
                                                </button>
                                            ) : null}
                                        </span>
                                    </div>
                                </div>
                            )}
                        />
                    </motion.div>
                )}
            </AnimatePresence>
            <AnimatePresence initial={false}>
                {shownError && state === "empty" ? (
                    <motion.p key="error" id={`${id}-error`} {...swap} role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {shownError}
                    </motion.p>
                ) : null}
                {reveal.value !== null && state === "saved" ? <RevealedSecret key="revealed" value={reveal.value} noun="chave privada" multiline onHide={reveal.hide} /> : null}
            </AnimatePresence>
        </div>
    )
}
