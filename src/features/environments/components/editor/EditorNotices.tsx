"use client"

import { useRouter } from "next/navigation"
import { AnimatePresence } from "framer-motion"
import { AlertTriangle, CheckCircle2, Loader2, Rocket, X } from "lucide-react"
import { ChangedElsewhereActions, FormNotice } from "@/components/form-page/FormNotice"
import { Button } from "@/components/ui/button"
import { deployPath } from "../../constants"
import { useEnvironmentAction } from "../../hooks/useEnvironments"
import type { EnvironmentDto } from "../../types"

/** "Salvo": as mudanças valem no próximo deploy, com o atalho Fazer deploy (abre a página do log). */
function SavedNotice({ env, onDismiss }: { env: EnvironmentDto; onDismiss: () => void }) {
    const router = useRouter()
    const action = useEnvironmentAction(env.id)
    const deploy = () => action.mutate({ action: "deploy" }, { onSuccess: (result) => result.deployId && router.push(deployPath(result.deployId)) })
    return (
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
}: {
    env: EnvironmentDto | null
    changedElsewhere: boolean
    onReload: () => void
    onKeep: () => void
    savedAt: number | null
    onDismissSaved: () => void
}) {
    return (
        <AnimatePresence initial={false}>
            {env && changedElsewhere && (
                <FormNotice key="elsewhere" tone="warning" icon={AlertTriangle} actions={<ChangedElsewhereActions onReload={onReload} onKeep={onKeep} />}>
                    Este ambiente foi alterado em outro lugar enquanto você editava.
                </FormNotice>
            )}
            {env && savedAt !== null && !changedElsewhere && <SavedNotice key={`saved-${savedAt}`} env={env} onDismiss={onDismissSaved} />}
        </AnimatePresence>
    )
}
