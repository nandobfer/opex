"use client"

import { useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { OptionTabs, type OptionTabsOption } from "@/components/ui/option-tabs"
import { useEnvironmentAction } from "../hooks/useEnvironments"
import { useEnvironmentServers } from "../hooks/useEnvironmentServers"
import { DEFAULT_CODE_DELIVERY, REMOTE_PLACEMENT_PROBLEM, type CodeDelivery, type Machine } from "../schemas"
import type { EnvironmentDto, EnvironmentServerDto } from "../types"
import { machineOptions, moveWarning } from "../view"
import { OriginCleanupChoice, originConfirmLabel, useOriginChoice } from "./OriginCleanupChoice"
import { ServerPicker } from "./servers/ServerPicker"

/** Mover: troca a máquina de build e/ou de execução e, desde a OPE-242, o servidor; implanta de novo. */
interface MoveDialogProps {
    env: EnvironmentDto | null
    pcAvailable: boolean
    pcReason: string | null
    onClose: () => void
    /** Mudança iniciada: quem usa abre o modal do deploy (OPE-247). */
    onStarted: (deployId: string) => void
}

const CODE_OPTIONS: OptionTabsOption<CodeDelivery>[] = [
    { value: "transfer", label: "Transferir o código pelo Opex", description: "O Opex envia o código da ref." },
    { value: "clone", label: "Clonar no servidor", description: "O servidor clona do GitHub com a credencial do Opex." },
]

export function MoveDialog(props: MoveDialogProps) {
    // Remonta por ambiente: as escolhas começam no build/execução/servidor salvos.
    return <MoveDialogContent key={props.env?.id ?? "none"} {...props} />
}

/** Id do servidor (`null` = o do Opex) para comparar: o padrão vira o id do Servidor do Opex. */
const resolvedId = (id: string | null | undefined, servers: readonly EnvironmentServerDto[]) => id ?? servers.find((server) => server.isDefault)?.id ?? null

function MoveDialogContent({ env, pcAvailable, pcReason, onClose, onStarted }: MoveDialogProps) {
    const reduced = useReducedMotion()
    const servers = useEnvironmentServers()
    const items = servers.data ?? []
    const [buildOn, setBuildOn] = useState<Machine>(env?.buildOn ?? "server")
    const [runOn, setRunOn] = useState<Machine>(env?.runOn ?? "server")
    const [serverId, setServerId] = useState<string | null>(env?.serverId ?? null)
    const [delivery, setDelivery] = useState<CodeDelivery>(env?.codeDelivery ?? DEFAULT_CODE_DELIVERY)
    const action = useEnvironmentAction(env?.id ?? "")
    const target = resolvedId(serverId, items)
    const selected = items.find((server) => server.id === target) ?? null
    const remote = Boolean(selected && !selected.isDefault)
    const options = machineOptions(pcAvailable, pcReason, { remote })
    const deployedId = env?.deployedOn ? resolvedId(env.deployedOn.serverId, items) : null
    // A origem que o deploy retira (a mesma regra do servidor): a pendente de um mover que falhou ou onde está implantado.
    const pendingId = env?.pendingOriginServerId ?? null
    const originId = pendingId && pendingId !== target ? pendingId : deployedId && deployedId !== target ? deployedId : null
    const from = items.find((server) => server.id === originId) ?? null
    const serverChange = Boolean(originId && target)
    const [originCleanup, setOriginCleanup] = useOriginChoice(originId, target)
    // Com uma origem pendente, só o servidor onde está ou a própria origem (F2; o servidor também recusa).
    const pendingBlocked = Boolean(pendingId && deployedId && target && target !== pendingId && target !== deployedId)
    const pendingName = items.find((server) => server.id === pendingId)?.name
    const deployedName = items.find((server) => server.id === deployedId)?.name
    const adopted = env?.source.kind === "adopted"
    // Entre servidores, o aviso dos volumes fica na pergunta da origem (uma vez só).
    const warning = env ? moveWarning(env, runOn, { change: serverChange, from: from?.name, to: selected?.name, omitVolumes: serverChange }) : null
    const savedServer = resolvedId(env?.serverId, items)
    const unchanged = env ? env.buildOn === buildOn && env.runOn === runOn && (env.deployedOn?.runOn ?? runOn) === runOn && savedServer === target && !serverChange && (env.codeDelivery ?? DEFAULT_CODE_DELIVERY) === delivery : true
    const placementInvalid = remote && (buildOn !== "server" || runOn !== "server")
    const missingChoice = serverChange && !originCleanup
    const fade = reduced ? {} : { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0 }, transition: { duration: 0.2 } }

    const pickServer = (server: EnvironmentServerDto) => {
        setServerId(server.isDefault ? null : server.id)
        // Num servidor remoto, o build e a execução ficam nele (OPE-242).
        if (!server.isDefault) {
            setBuildOn("server")
            setRunOn("server")
        }
    }
    const submit = () => {
        if (!env) return
        action.mutate(
            {
                action: "move",
                buildOn,
                runOn,
                serverId: serverId ?? null,
                ...(env.source.kind === "central" && remote ? { codeDelivery: delivery } : {}),
                // A escolha vale para a origem e o destino mostrados: o servidor confere antes de aceitar (F3).
                ...(serverChange && originCleanup ? { originCleanup, expectedOriginServerId: originId, expectedServerId: target } : {}),
            },
            {
                onSuccess: (result) => {
                    if (result.deployId) onStarted(result.deployId)
                    onClose()
                },
            },
        )
    }
    return (
        <Dialog open={env !== null} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-w-xl">
                <DialogHeader>
                    <DialogTitle>Mover {env?.name}</DialogTitle>
                    <DialogDescription>Escolha o servidor, onde fazer o build e onde executar. Máquinas diferentes passam as imagens pelo registry do servidor.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <div className="space-y-1.5">
                        <Label htmlFor="move-server">Servidor</Label>
                        <ServerPicker id="move-server" servers={items} value={serverId} onChange={pickServer} loading={servers.isLoading} disabled={adopted} />
                        {adopted ? <p className="text-xs text-muted-foreground">Projeto adotado: os arquivos estão no servidor onde ele foi adotado, então ele não troca de servidor.</p> : null}
                    </div>
                    <div className="space-y-1.5">
                        <Label>Build em</Label>
                        <OptionTabs<Machine> aria-label="Build em" options={options} value={buildOn} onChange={setBuildOn} className="w-full" />
                    </div>
                    <div className="space-y-1.5">
                        <Label>Executar em</Label>
                        <OptionTabs<Machine> aria-label="Executar em" options={options} value={runOn} onChange={setRunOn} className="w-full" />
                        {remote ? <p className="text-xs text-muted-foreground">{REMOTE_PLACEMENT_PROBLEM}</p> : null}
                    </div>
                    <AnimatePresence initial={false}>
                        {env?.source.kind === "central" && remote ? (
                            <motion.div key="code" {...fade} className="space-y-1.5 overflow-hidden">
                                <Label>Como o código chega ao servidor</Label>
                                <OptionTabs<CodeDelivery> aria-label="Como o código chega ao servidor" options={CODE_OPTIONS} value={delivery} onChange={setDelivery} className="w-full" />
                            </motion.div>
                        ) : null}
                        {warning && !serverChange ? (
                            <motion.p key="warning" {...fade} className="flex gap-2 overflow-hidden text-sm text-warning">
                                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {warning}
                            </motion.p>
                        ) : null}
                        {pendingBlocked ? (
                            <motion.p key="pending" {...fade} role="alert" className="flex gap-2 overflow-hidden text-sm text-warning">
                                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> O ambiente ainda roda em {pendingName ?? "outro servidor"} (um mover anterior não o derrubou lá) e em {deployedName ?? "outro servidor"}. Antes de ir para outro servidor, implante em {deployedName ?? "onde está"} ou volte para {pendingName ?? "a origem"}.
                            </motion.p>
                        ) : serverChange && from && selected ? (
                            <motion.div key="origin" {...fade} className="space-y-2 overflow-hidden">
                                {warning ? (
                                    <p className="flex gap-2 text-sm text-warning">
                                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {warning}
                                    </p>
                                ) : null}
                                <OriginCleanupChoice id="move-origin-cleanup" from={from.name} to={selected.name} value={originCleanup} onChange={setOriginCleanup} />
                            </motion.div>
                        ) : null}
                    </AnimatePresence>
                </div>
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button type="button" variant={originCleanup === "delete" && serverChange ? "destructive" : "default"} disabled={!env || unchanged || placementInvalid || pendingBlocked || missingChoice || action.isPending} onClick={submit}>
                        {originConfirmLabel(serverChange ? originCleanup : null, "Mover e implantar")}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
