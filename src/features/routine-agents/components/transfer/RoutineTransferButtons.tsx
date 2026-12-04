"use client"

import { useState } from "react"
import { Download, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CLONE_NAME_PENDING_REASON } from "../../clone"
import type { RoutineImportResultDto } from "../../transfer"
import type { RoutineAgentDto } from "../../types"
import { RoutineExportDialog } from "./RoutineExportDialog"
import { RoutineImportDialog } from "./RoutineImportDialog"

/**
 * Abre um diálogo e troca a `key` a cada abertura: cada abertura começa do zero (escolha, texto lido). O diálogo só
 * monta depois da primeira abertura (`session > 0`): as consultas dele não rodam com a tela só aberta.
 */
function useDialogSession() {
    const [open, setOpen] = useState(false)
    const [session, setSession] = useState(0)
    return {
        open,
        session,
        show: () => {
            setSession((value) => value + 1)
            setOpen(true)
        },
        setOpen,
    }
}

/**
 * Importar e Exportar da aba Rotineiros (OPE-257), na barra da lista ao lado de "Novo agente rotineiro". Desativados
 * com a lista carregando ou em erro, como na aba Contas do OpenCode.
 */
export function RoutineTransferButtons({ disabled, onImported, onOpen }: { disabled: boolean; onImported?: (result: RoutineImportResultDto) => void; onOpen?: (id: string) => void }) {
    const exporting = useDialogSession()
    const importing = useDialogSession()
    return (
        <>
            <Button type="button" variant="outline" size="sm" onClick={importing.show} disabled={disabled}>
                <Upload className="mr-2 h-4 w-4" aria-hidden /> Importar
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={exporting.show} disabled={disabled}>
                <Download className="mr-2 h-4 w-4" aria-hidden /> Exportar
            </Button>
            {exporting.session > 0 ? <RoutineExportDialog key={`export-${exporting.session}`} open={exporting.open} onOpenChange={exporting.setOpen} /> : null}
            {importing.session > 0 ? <RoutineImportDialog open={importing.open} onOpenChange={importing.setOpen} onImported={onImported} onOpen={onOpen} /> : null}
        </>
    )
}

/** "Exportar" do cabeçalho de `/agentes-rotineiros/[id]` (OPE-257): o mesmo diálogo, com este agente já marcado. */
export function RoutineExportButton({ agent }: { agent: Pick<RoutineAgentDto, "id" | "name"> }) {
    const exporting = useDialogSession()
    const disabledReason = agent.name.trim() ? null : CLONE_NAME_PENDING_REASON
    return (
        <>
            <Button type="button" variant="outline" className="gap-1.5" disabled={Boolean(disabledReason)} title={disabledReason ?? undefined} onClick={exporting.show}>
                <Download className="h-4 w-4" aria-hidden /> Exportar
            </Button>
            {exporting.session > 0 ? <RoutineExportDialog key={`export-${exporting.session}`} open={exporting.open} onOpenChange={exporting.setOpen} initialIds={[agent.id]} /> : null}
        </>
    )
}
