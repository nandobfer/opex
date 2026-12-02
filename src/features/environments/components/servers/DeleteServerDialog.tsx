"use client"

import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import type { EnvironmentServerDto } from "../../types"

/** Confirmação de Remover um servidor (o cadastro e os segredos saem; nada é apagado no servidor). */
export function DeleteServerDialog({ server, onClose, onConfirm }: { server: EnvironmentServerDto | null; onClose: () => void; onConfirm: (server: EnvironmentServerDto) => void }) {
    return (
        <ConfirmDialog
            open={server !== null}
            onOpenChange={(open) => !open && onClose()}
            title={server ? `Remover ${server.name}?` : "Remover servidor?"}
            description="O cadastro, a chave ou a senha e a identidade confiada saem do Opex. Nada é apagado no servidor. Um servidor com ambientes não pode ser removido."
            items={server?.environments.length ? server.environments.map((env) => env.name) : undefined}
            confirmLabel="Remover servidor"
            variant="destructive"
            onConfirm={() => {
                if (server) onConfirm(server)
                onClose()
            }}
        />
    )
}
