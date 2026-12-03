"use client"

import { useState } from "react"
import { Link2 } from "lucide-react"
import { FormNotice } from "@/components/form-page/FormNotice"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useLinkEnvironmentVolumes } from "../../hooks/useEnvironments"

/**
 * Deploy parado por volumes do projeto sem dono no destino (OPE-242): o Opex não prova que são do ambiente, e o dono pode
 * vinculá-los explicitamente (ex.: legado de quando o ambiente rodava naquele servidor), com a confirmação.
 */
export function UnclaimedVolumesNotice({ environmentId, deployId, volumes, disabled }: { environmentId: string; deployId: string; volumes: string[]; disabled?: boolean }) {
    const [confirming, setConfirming] = useState(false)
    const link = useLinkEnvironmentVolumes(environmentId)
    const names = volumes.join(", ")
    return (
        <>
            <FormNotice
                tone="warning"
                icon={Link2}
                actions={
                    <Button type="button" variant="outline" size="sm" disabled={disabled || link.isPending} onClick={() => setConfirming(true)}>
                        Vincular volumes
                    </Button>
                }
            >
                O deploy parou: há volume(s) sem dono no servidor ({names}). Se são deste ambiente, vincule-os e implante de novo.
            </FormNotice>
            <AlertDialog open={confirming} onOpenChange={setConfirming}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Vincular os volumes a este ambiente?</AlertDialogTitle>
                        <AlertDialogDescription>
                            O próximo deploy monta {names} como os dados deste ambiente. Confirme só se eles são dele (por exemplo, ficaram de quando ele rodava neste servidor): se forem de
                            outro projeto, o ambiente passa a usar e alterar os dados de lá.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => link.mutate({ deployId, confirm: true })}>
                            São deste ambiente: vincular
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
