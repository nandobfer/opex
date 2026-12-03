"use client"

import { useState } from "react"
import { Rocket } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { OptionTabs } from "@/components/ui/option-tabs"
import { refSchema, type OriginCleanup } from "../schemas"
import type { EnvironmentDto } from "../types"
import { OriginCleanupChoice, originConfirmLabel, useOriginChoice } from "./OriginCleanupChoice"

type RefChoice = "latest" | "ref"

interface Props {
    env: EnvironmentDto | null
    /** Nome do servidor onde o ambiente está hoje (a origem). */
    fromName: string
    pending?: boolean
    onClose: () => void
    /** A escolha leva a origem e o destino mostrados, que o servidor confere antes de aceitar (OPE-242, F3). */
    onConfirm: (input: { ref: string; originCleanup: OriginCleanup; expectedOriginServerId: string | null; expectedServerId: string | null }) => void
}

/**
 * Deploy que conclui uma troca de servidor salva no Editar (OPE-242, D4/D5): "Implantar em Y" com a ref (Central) e a
 * pergunta obrigatória sobre os volumes e a pasta na origem. Aberto pelo Deploy da lista e do editor e quando a API
 * responde `ENVIRONMENT_ORIGIN_CHOICE_REQUIRED`.
 */
export function DeployServerChangeDialog(props: Props) {
    return <DialogInner key={props.env?.id ?? "none"} {...props} />
}

function DialogInner({ env, fromName, pending = false, onClose, onConfirm }: Props) {
    // A escolha vale só para a origem e o destino mostrados quando foi feita (F3): mudou uma ponta, escolhe de novo.
    const originId = env ? (env.originServerId ?? env.deployedOn?.serverId ?? null) : null
    const [choice, setChoice] = useOriginChoice(originId, env?.serverId ?? null)
    const [refChoice, setRefChoice] = useState<RefChoice>("latest")
    const [ref, setRef] = useState("")
    const central = env?.source.kind === "central" ? env.source : null
    const invalidRef = refChoice === "ref" && !refSchema.safeParse(ref).success
    const to = env?.serverName ?? ""
    return (
        <Dialog open={env !== null} onOpenChange={(open) => !open && !pending && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Implantar em {to}</DialogTitle>
                    <DialogDescription>O servidor do ambiente foi trocado: este deploy sobe em {to} e derruba em {fromName}.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    {central ? (
                        <div className="space-y-2">
                            <OptionTabs<RefChoice> aria-label="Ref do deploy" options={[{ value: "latest", label: `Última de ${central.ref}` }, { value: "ref", label: "Outra ref" }]} value={refChoice} onChange={setRefChoice} className="w-full" />
                            {refChoice === "ref" ? (
                                <div className="space-y-1">
                                    <Label htmlFor={`server-change-ref-${env?.id}`}>Branch, tag ou commit</Label>
                                    <Input id={`server-change-ref-${env?.id}`} className="font-mono" value={ref} onChange={(event) => setRef(event.target.value)} placeholder="feat/minha-branch" />
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                    <OriginCleanupChoice id={`origin-cleanup-deploy-${env?.id ?? ""}`} from={fromName} to={to} value={choice} onChange={setChoice} />
                </div>
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button
                        type="button"
                        variant={choice === "delete" ? "destructive" : "default"}
                        className="gap-1.5"
                        disabled={!choice || invalidRef || pending}
                        onClick={() => choice && env && onConfirm({ ref: refChoice === "ref" ? ref.trim() : "", originCleanup: choice, expectedOriginServerId: originId, expectedServerId: env.serverId })}
                    >
                        <Rocket className="h-4 w-4" aria-hidden /> {originConfirmLabel(choice, `Implantar em ${to}`)}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
