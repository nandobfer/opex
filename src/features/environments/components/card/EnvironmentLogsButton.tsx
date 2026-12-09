"use client"

import { FileText } from "lucide-react"
import { Button } from "@/components/ui/button"

/** Botão "Logs" do card (dono e portal, OPE-265): desabilitado com o motivo no `title` ou enquanto há uma ação. */
export function EnvironmentLogsButton({ reason, busy, onClick }: { reason: string | null; busy: boolean; onClick: () => void }) {
    return (
        <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={busy || Boolean(reason)} title={reason ?? "Últimas linhas dos logs"} onClick={onClick}>
            <FileText className="h-4 w-4" aria-hidden /> Logs
        </Button>
    )
}
