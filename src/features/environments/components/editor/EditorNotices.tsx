"use client"

import { useState } from "react"
import { AnimatePresence } from "framer-motion"
import { AlertTriangle, CheckCircle2, Loader2, Rocket, X } from "lucide-react"
import { ChangedElsewhereActions, FormNotice } from "@/components/form-page/FormNotice"
import { Button } from "@/components/ui/button"
import { useEnvironmentAction } from "../../hooks/useEnvironments"
import type { EnvironmentActionInput } from "../../schemas"
import type { EnvironmentDto } from "../../types"
import { DeployDialog } from "../DeployDialog"
import { DeployServerChangeDialog } from "../DeployServerChangeDialog"

/** "Salvo": as mudanças valem no próximo deploy, com o atalho Fazer deploy (abre o modal do deploy na página, OPE-247). */
function SavedNotice({ env, onDismiss, onDeployStarted, deployedServerName }: { env: EnvironmentDto; onDismiss: () => void; onDeployStarted: (deployId: string) => void; deployedServerName: string | null }) {
    const [serverChange, setServerChange] = useState(false)
    const action = useEnvironmentAction(env.id, { onOriginChoiceRequired: () => setServerChange(true) })
    const open = (input: EnvironmentActionInput) => action.mutate(input, { onSuccess: (result) => result.deployId && onDeployStarted(result.deployId) })
    // Servidor trocado (OPE-242): o deploy pergunta o que fazer com os volumes e a pasta na origem.
    const deploy = () => (env.serverChangePending ? setServerChange(true) : open({ action: "deploy" }))
    return (
        <>
        <DeployServerChangeDialog
            env={serverChange ? env : null}
            fromName={deployedServerName ?? "o servidor atual"}
            pending={action.isPending}
            onClose={() => setServerChange(false)}
            onConfirm={(confirmation) => {
                setServerChange(false)
                open({ action: "deploy", ...confirmation })
            }}
        />
        <FormNotice
            tone="success"
            icon={CheckCircle2}
            actions={
                <>
                    <Button type="button" size="sm" className="gap-1.5" disabled={action.isPending || env.lastDeploy?.status === "running"} onClick={deploy}>
                        {action.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Rocket className="h-4 w-4" aria-hidden />} Fazer deploy
                    </Button>
                    <Button type="button" variant="ghost" size="icon" aria-label="Fechar o aviso" onClick={onDismiss}>
                        <X className="h-4 w-4" aria-hidden />
                    </Button>
                </>
            }
        >
            Salvo. As mudanças valem no próximo deploy.
        </FormNotice>
        </>
    )
}

/** Aviso de alteração feita em outro lugar e o de salvo, animados no topo do formulário. */
export function EditorNotices({
    env,
    changedElsewhere,
    onReload,
    onKeep,
    savedAt,
    onDismissSaved,
    deployedServerName = null,
}: {
    env: EnvironmentDto | null
    changedElsewhere: boolean
    onReload: () => void
    onKeep: () => void
    savedAt: number | null
    onDismissSaved: () => void
    /** Servidor onde o ambiente está implantado (origem de uma troca de servidor; OPE-242). */
    deployedServerName?: string | null
}) {
    // Fica aqui (e não no aviso): fechar o aviso "Salvo" não fecha o modal do deploy.
    const [deployId, setDeployId] = useState<string | null>(null)
    return (
        <>
            <AnimatePresence initial={false}>
                {env && changedElsewhere && (
                    <FormNotice key="elsewhere" tone="warning" icon={AlertTriangle} actions={<ChangedElsewhereActions onReload={onReload} onKeep={onKeep} />}>
                        Este ambiente foi alterado em outro lugar enquanto você editava.
                    </FormNotice>
                )}
                {env && savedAt !== null && !changedElsewhere && <SavedNotice key={`saved-${savedAt}`} env={env} onDismiss={onDismissSaved} onDeployStarted={setDeployId} deployedServerName={deployedServerName} />}
            </AnimatePresence>
            <DeployDialog deployId={deployId} onClose={() => setDeployId(null)} />
        </>
    )
}
