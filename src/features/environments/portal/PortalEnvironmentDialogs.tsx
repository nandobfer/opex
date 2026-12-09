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
 * deploy com o atalho "Logs do ambiente" (a mesma regra do botão Logs) e os logs lidos pelo botão do card.
 */
export function PortalEnvironmentDialogs({ dialog, onDialog, items, logs, onCloseLogs }: { dialog: PortalDialogState; onDialog: (next: PortalDialogState) => void; items: PortalEnvironmentDto[]; logs: { name: string; output: string } | null; onCloseLogs: () => void }) {
    const [logsFor, setLogsFor] = useState<{ id: string; name: string; opening: number } | null>(null)
    const deployId = dialog?.kind === "deploy" ? dialog.deployId : null
    const canOpenLogs = useCallback((id: string) => items.some((env) => env.id === id && env.logsBlockedReason === null), [items])
    const openLogs = (id: string) => {
        const env = items.find((item) => item.id === id)
        if (env) setLogsFor({ id: env.id, name: env.name, opening: Date.now() })
    }
    // Os logs chegaram: o modal do deploy fecha e o terminal dos logs abre.
    const onLoaded = useCallback(() => {
        onDialog(null)
        return true
    }, [onDialog])
    return (
        <>
            <DeployHistoryDialog env={dialog?.kind === "history" ? dialog.env : null} onClose={() => onDialog(null)} onOpenDeploy={(id) => onDialog({ kind: "deploy", deployId: id })} />
            <DeployDialog deployId={deployId} onClose={() => onDialog(null)} onEnvironmentLogs={openLogs} canOpenEnvironmentLogs={canOpenLogs} />
            {logsFor && <EnvironmentLogsLauncher key={`${logsFor.opening}:${logsFor.id}`} environmentId={logsFor.id} name={logsFor.name} onLoaded={onLoaded} onClose={() => setLogsFor(null)} />}
            <LogsDialog title={logs?.name ?? ""} output={logs?.output ?? null} onClose={onCloseLogs} />
        </>
    )
}
