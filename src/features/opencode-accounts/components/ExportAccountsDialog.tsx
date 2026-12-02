"use client"

import { useEffect } from "react"
import { ShieldAlert } from "lucide-react"
import { JsonExportDialog } from "@/components/ui/json-export-dialog"
import { apiErrorMessage } from "@/lib/api"
import { useExportOpencodeAccounts } from "../hooks/useOpencodeAccountsTransfer"

/**
 * Exportar (OPE-237): ao abrir, busca o JSON do `opencode auth export` (com segredos) e o mostra para copiar. Nada
 * fica em cache: fechar descarta o texto.
 */
export function ExportAccountsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const exporting = useExportOpencodeAccounts()
    const { mutate, reset } = exporting
    useEffect(() => {
        if (open) mutate()
        else reset()
    }, [open, mutate, reset])
    const data = exporting.data
    return (
        <JsonExportDialog
            open={open}
            onOpenChange={onOpenChange}
            title="Exportar contas do OpenCode"
            description={
                data
                    ? `${data.count === 1 ? "1 conta" : `${data.count} contas`} de ${data.providers.length === 1 ? "1 provider" : `${data.providers.length} providers`}, no formato do opencode auth export. Use em Importar (aqui ou em outro Opex) ou com opencode auth import.`
                    : "As contas do OpenCode no formato do opencode auth export, para levar a outra máquina."
            }
            text={data?.json ?? null}
            textLabel="JSON das contas do OpenCode"
            loading={exporting.isPending || (open && exporting.isIdle)}
            error={exporting.isError ? { title: "Não foi possível exportar as contas", description: apiErrorMessage(exporting.error, "Confira a conexão com o OpenCode e tente de novo."), onRetry: () => mutate() } : null}
            notice={
                <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    Contém chaves e tokens das contas: guarde com cuidado e não compartilhe.
                </p>
            }
        />
    )
}
