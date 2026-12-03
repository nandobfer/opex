"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useServerEditor } from "../../hooks/useServerEditor"
import type { EnvironmentServerDto } from "../../types"
import { ServerEditorBody } from "./ServerEditorBody"

const FORM_ID = "server-editor-dialog"

/** O formulário do diálogo (montado só com ele aberto: cada abertura começa do zero ou da versão atual do servidor). */
function DialogBody({ server, onCreated, onSaved, onDirtyChange }: { server: EnvironmentServerDto | null; onCreated: (server: EnvironmentServerDto) => void; onSaved: () => void; onDirtyChange: (dirty: boolean) => void }) {
    const editor = useServerEditor(server, { onCreated })
    const dirty = Object.keys(editor.form.formState.dirtyFields).length > 0
    useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])
    // Editar/Resolver: salvo, o diálogo fecha (o editor do ambiente já relê o servidor pelo tempo real).
    useEffect(() => {
        if (server && editor.savedAt !== null) onSaved()
    }, [server, editor.savedAt, onSaved])
    const saving = editor.save.isPending
    return (
        <>
            <div className="-mx-1 max-h-[65dvh] overflow-y-auto px-1">
                <ServerEditorBody editor={editor} server={server} formId={FORM_ID} />
            </div>
            <DialogFooter>
                <Button type="submit" form={FORM_ID} disabled={saving}>
                    {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}
                    {server ? "Salvar servidor" : "Criar servidor"}
                </Button>
            </DialogFooter>
        </>
    )
}

/**
 * "Novo servidor" (e "Editar servidor"/"Resolver") sem sair do editor de ambiente (OPE-242): diálogo largo com o mesmo
 * miolo do formulário da página do servidor (gavetas laterais saíram do app na OPE-208). Fica FORA do `<form>` do
 * ambiente. Criado, o diálogo fecha e o editor escolhe o servidor; fechar com alterações pede confirmação.
 */
export function ServerFormDialog({ open, server, onClose, onCreated }: { open: boolean; server: EnvironmentServerDto | null; onClose: () => void; onCreated?: (server: EnvironmentServerDto) => void }) {
    const [dirty, setDirty] = useState(false)
    const [confirming, setConfirming] = useState(false)
    const close = () => {
        setDirty(false)
        onClose()
    }
    const requestClose = () => (dirty ? setConfirming(true) : close())
    const created = (result: EnvironmentServerDto) => {
        toast.success(`Servidor ${result.name} escolhido para o ambiente`)
        onCreated?.(result)
        close()
    }
    return (
        <>
            <Dialog open={open} onOpenChange={(next) => (!next ? requestClose() : undefined)}>
                <DialogContent className="max-w-3xl">
                    <DialogHeader>
                        <DialogTitle>{server ? `Editar ${server.name}` : "Novo servidor"}</DialogTitle>
                        <DialogDescription>{server ? "Ajuste o acesso SSH e teste a conexão." : "Cadastre o acesso SSH e teste a conexão."} O que você digitou no ambiente continua lá.</DialogDescription>
                    </DialogHeader>
                    {open ? <DialogBody key={server?.id ?? "novo"} server={server} onCreated={created} onSaved={close} onDirtyChange={setDirty} /> : null}
                </DialogContent>
            </Dialog>
            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={server ? "Descartar as alterações do servidor?" : "Descartar o novo servidor?"}
                description="O que foi digitado aqui se perde. O ambiente continua como está."
                confirmLabel="Descartar"
                cancelLabel="Continuar editando"
                variant="destructive"
                onConfirm={() => {
                    setConfirming(false)
                    close()
                }}
            />
        </>
    )
}
