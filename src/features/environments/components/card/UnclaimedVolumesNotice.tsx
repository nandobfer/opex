"use client"

import { useState } from "react"
import { Link2 } from "lucide-react"
import { FormNotice } from "@/components/form-page/FormNotice"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useLinkEnvironmentVolumes } from "../../hooks/useEnvironments"

/** Pendência de volumes sem dono de um deploy: o deploy, o servidor e os volumes. */
export interface UnclaimedVolumesTarget {
    deployId: string
    /** Id da pendência (o conjunto inteiro de volumes). */
    id: string
    serverId: string | null
    serverName: string
    volumes: string[]
}

const sameTarget = (a: UnclaimedVolumesTarget, b: UnclaimedVolumesTarget) =>
    a.deployId === b.deployId && a.id === b.id && a.serverId === b.serverId && a.volumes.length === b.volumes.length && a.volumes.every((name, index) => name === b.volumes[index])

/**
 * Deploy parado por volumes do projeto sem dono no destino (OPE-242): o Opex não prova que são do ambiente, e o dono pode
 * vinculá-los explicitamente (ex.: legado de quando o ambiente rodava naquele servidor), com a confirmação. A confirmação
 * fica presa ao deploy, ao servidor e aos volumes mostrados ao abrir: se a pendência mudar, ela fecha sem vincular.
 */
export function UnclaimedVolumesNotice({ environmentId, target, disabled }: { environmentId: string; target: UnclaimedVolumesTarget; disabled?: boolean }) {
    const [confirming, setConfirming] = useState<UnclaimedVolumesTarget | null>(null)
    const link = useLinkEnvironmentVolumes(environmentId)
    // A pendência mudou com a confirmação aberta (outro deploy, servidor ou volumes): a confirmação deixa de valer.
    const open = confirming !== null && sameTarget(confirming, target)
    const shown = confirming ?? target
    const names = shown.volumes.join(", ")
    return (
        <>
            <FormNotice
                tone="warning"
                icon={Link2}
                actions={
                    <Button type="button" variant="outline" size="sm" disabled={disabled || link.isPending} onClick={() => setConfirming(target)}>
                        Vincular volumes
                    </Button>
                }
            >
                O deploy parou: há volume(s) sem dono em {target.serverName} ({target.volumes.join(", ")}). Se são deste ambiente, vincule-os e implante de novo.
            </FormNotice>
            <AlertDialog open={open} onOpenChange={(next) => !next && setConfirming(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Vincular os volumes em {shown.serverName} a este ambiente?</AlertDialogTitle>
                        <AlertDialogDescription>
                            O próximo deploy em {shown.serverName} monta {names} como os dados deste ambiente. Confirme só se eles são dele (por exemplo, ficaram de quando ele
                            rodava neste servidor): se forem de outro projeto, o ambiente passa a usar e alterar os dados de lá.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={() => {
                                if (open) link.mutate({ deployId: shown.deployId, serverId: shown.serverId, pendingId: shown.id, confirm: true })
                                setConfirming(null)
                            }}
                        >
                            São deste ambiente: vincular
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
