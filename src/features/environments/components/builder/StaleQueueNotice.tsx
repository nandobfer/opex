"use client"

import { useState } from "react"
import { Lock } from "lucide-react"
import { FormNotice } from "@/components/form-page/FormNotice"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useReleaseBuildQueue } from "../../hooks/useEnvironmentsBuilder"
import type { EnvironmentsBuilderDto } from "../../types"

type StaleQueue = NonNullable<EnvironmentsBuilderDto["staleQueue"]>

/**
 * Fila do build presa a um job anterior que o Opex não consegue conferir (OPE-242): o aviso diz com qual conta conferir no
 * servidor e "Liberar a fila" pede a confirmação explícita de que o job terminou.
 */
export function StaleQueueNotice({ serverId, stale }: { serverId: string; stale: StaleQueue }) {
    const [confirming, setConfirming] = useState(false)
    const release = useReleaseBuildQueue(serverId)
    const account = stale.account ? `, com a conta SSH ${stale.account}` : ""
    return (
        <>
            <FormNotice
                tone="warning"
                icon={Lock}
                actions={
                    <Button type="button" variant="outline" size="sm" disabled={release.isPending} onClick={() => setConfirming(true)}>
                        Liberar a fila
                    </Button>
                }
            >
                A fila do build tem uma reserva vencida do job {stale.jobId}. Se a conta SSH do servidor mudou, o Opex não consegue conferir se ele terminou e os
                próximos builds ficam parados: confira no servidor{account} e libere a fila.
            </FormNotice>
            <AlertDialog open={confirming} onOpenChange={setConfirming}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Liberar a fila do build?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Confirme antes, no servidor{account}, que o job {stale.jobId} terminou: a pasta ~/.cache/opex/jobs/{stale.jobId} não existe ou tem o arquivo exit. Com ele
                            ainda rodando, o próximo build roda ao mesmo tempo no mesmo servidor.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => release.mutate({ jobId: stale.jobId, confirm: true })}>
                            O job terminou: liberar
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
