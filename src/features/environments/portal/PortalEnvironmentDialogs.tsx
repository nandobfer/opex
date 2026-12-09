"use client"

import { useCallback, useState } from "react"
import { DeployDialog } from "../components/DeployDialog"
import { DeployHistoryDialog } from "../components/DeployHistoryDialog"
import { EnvironmentLogsLauncher } from "../components/EnvironmentLogsLauncher"
import { LogsDialog } from "../components/LogsDialog"
import type { PortalEnvironmentDto } from "../types"

/** Diálogo aberto na página de ambientes do portal (OPE-265). */
export type PortalDialogState = { kind: "history"; env: Pick<PortalEnvironmentDto, "id" | "name"> } | { kind: "deploy"; deployId: string } | null

/**
 * Diálogos dos ambientes no portal (OPE-265, dentro do `EnvironmentDeploysApiProvider` do portal): histórico, o modal do
 * deploy com o atalho "Logs do ambiente" (a mesma regra do botão Logs) e os logs lidos pelo botão do card. Como no dono,
 * os logs pedidos pelo modal ficam presos à abertura que os pediu (`opening`, que a página avança a cada troca de
 * diálogo): fechar ou trocar o modal descarta o pedido, e uma resposta antiga nunca fecha um modal aberto depois.
 */
export function PortalEnvironmentDialogs({ dialog, opening, onDialog, items, logs, onCloseLogs }: { dialog: PortalDialogState; opening: number; onDialog: (next: PortalDialogState) => void; items: PortalEnvironmentDto[]; logs: { name: string; output: string } | null; onCloseLogs: () => void }) {
    const [logsFor, setLogsFor] = useState<{ id: string; name: string; opening: number } | null>(null)
    const deployId = dialog?.kind === "deploy" ? dialog.deployId : null
    const canOpenLogs = useCallback((id: string) => items.some((env) => env.id === id && env.logsBlockedReason === null), [items])
    const openLogs = (id: string) => {
        const env = items.find((item) => item.id === id)
        if (env && deployId && canOpenLogs(id)) setLogsFor({ id: env.id, name: env.name, opening })
    }
    // Os logs chegaram: só valem se o modal que os pediu ainda está aberto (aí ele fecha e o terminal dos logs abre).
    const onLoaded = () => {
        if (!logsFor || logsFor.opening !== opening || deployId === null) return false
        onDialog(null)
        return true
    }
    return (
        <>
            <DeployHistoryDialog env={dialog?.kind === "history" ? dialog.env : null} onClose={() => onDialog(null)} onOpenDeploy={(id) => onDialog({ kind: "deploy", deployId: id })} />
            <DeployDialog deployId={deployId} onClose={() => onDialog(null)} onEnvironmentLogs={openLogs} canOpenEnvironmentLogs={canOpenLogs} />
            {logsFor && <EnvironmentLogsLauncher key={`${logsFor.opening}:${logsFor.id}`} environmentId={logsFor.id} name={logsFor.name} onLoaded={onLoaded} onClose={() => setLogsFor(null)} />}
            <LogsDialog title={logs?.name ?? ""} output={logs?.output ?? null} onClose={onCloseLogs} />
        </>
    )
}
