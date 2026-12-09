"use client"

import { HardDrive, History, Play, Rocket, RotateCcw, Square } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { PortalEnvironmentAction } from "../constants"
import type { PortalEnvironmentDto } from "../types"
import { runningText, versionLabel } from "../view"
import { ContainerList } from "../components/card/ContainerList"
import { EnvironmentActionsMenu, type EnvironmentMenuAction } from "../components/card/EnvironmentActionsMenu"
import { EnvironmentCardFrame } from "../components/card/EnvironmentCardFrame"
import { EnvironmentDeployProgress, listDeployMeta } from "../components/card/EnvironmentDeployProgress"
import { EnvironmentLogsButton } from "../components/card/EnvironmentLogsButton"
import { EnvironmentStateDot } from "../components/card/EnvironmentStateDot"
import { EnvironmentUsageSummary } from "../components/card/EnvironmentUsageSummary"
import { LastDeployButton } from "../components/card/LastDeployButton"
import { EnvironmentVersionBadge } from "../components/EnvironmentStatus"

/** O que o card pede à página: uma ação do admin, os logs, o histórico ou o modal de um deploy (OPE-265). */
export type PortalCardIntent = { kind: "action"; action: PortalEnvironmentAction } | { kind: "logs" } | { kind: "history" } | { kind: "open-deploy"; deployId: string }

/**
 * Card de um ambiente no portal (OPE-211/OPE-265): estado, uso dos containers e do ambiente, portas, Logs e o deploy
 * (barra "Implantando", último deploy e histórico) para todos os usuários; implantar, levantar, derrubar e reiniciar só o admin.
 */
export function PortalEnvironmentCard({ env, isAdmin, pending, logsPending = false, linkHost, onIntent }: { env: PortalEnvironmentDto; isAdmin: boolean; pending: boolean; logsPending?: boolean; linkHost: string; onIntent: (intent: PortalCardIntent) => void }) {
    const busy = pending || env.deploying
    const neverDeployed = env.health === "never"
    const blocked = env.blockedReason ?? null
    const reason = busy ? "Há uma ação em andamento" : (blocked ?? (neverDeployed ? "O ambiente ainda não foi implantado" : null))
    const running = runningText(env.services)
    const progress = env.deploying && env.deployProgress ? env.deployProgress : null
    const openDeploy = (deployId: string) => onIntent({ kind: "open-deploy", deployId })
    const action = (next: PortalEnvironmentAction) => onIntent({ kind: "action", action: next })
    const menu: EnvironmentMenuAction[] = [
        ...(isAdmin
            ? [
                  { key: "up", label: "Levantar", icon: Play, onSelect: () => action("up"), disabled: Boolean(reason), reason },
                  { key: "down", label: "Derrubar", icon: Square, onSelect: () => action("down"), disabled: Boolean(reason), reason },
                  { key: "restart", label: "Reiniciar", icon: RotateCcw, onSelect: () => action("restart"), disabled: Boolean(reason), reason },
              ]
            : []),
        { key: "history", label: "Histórico de deploys", icon: History, group: isAdmin, onSelect: () => onIntent({ kind: "history" }) },
    ]
    return (
        <EnvironmentCardFrame
            title={
                <div className="min-w-0 space-y-1.5">
                    <EnvironmentStateDot health={env.health} deploying={env.deploying} />
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span className="truncate text-base font-semibold">{env.name}</span>
                        <span className="font-mono text-xs text-muted-foreground">{env.slug}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {/* Sem ref (adotado ou compose gerenciado, OPE-264): sem o selo. */}
                        {env.ref ? (
                            <Badge variant="outline" className="font-mono">
                                ref {env.ref}
                            </Badge>
                        ) : null}
                        {env.serverName ? (
                            <Badge variant="outline" className="gap-1" title="Servidor onde o ambiente roda">
                                <HardDrive className="h-3 w-3" aria-hidden /> {env.serverName}
                            </Badge>
                        ) : null}
                        <EnvironmentVersionBadge version={versionLabel(env)} />
                    </div>
                </div>
            }
            actions={
                <>
                    {isAdmin ? (
                        <Button type="button" size="sm" className="gap-1.5" disabled={busy || Boolean(blocked)} title={blocked ?? (env.ref ? `Implantar a ref ${env.ref}` : "Implantar")} onClick={() => action("deploy")}>
                            <Rocket className="h-4 w-4" aria-hidden /> Implantar
                        </Button>
                    ) : null}
                    <EnvironmentLogsButton reason={env.logsBlockedReason ?? null} busy={logsPending} onClick={() => onIntent({ kind: "logs" })} />
                    <EnvironmentActionsMenu name={env.name} actions={menu} />
                </>
            }
            progress={progress ? <EnvironmentDeployProgress meta={listDeployMeta(progress, progress.startedAt, 0)} onOpen={() => openDeploy(progress.deployId)} /> : null}
            containers={
                <>
                    <EnvironmentUsageSummary services={env.services} context={env.usageContext} />
                    <ContainerList items={env.services} host={linkHost} usage={env.usageContext} emptyText={neverDeployed ? "Nunca implantado." : "Nenhum container encontrado."} />
                </>
            }
            footer={
                <>
                    <LastDeployButton deploy={env.lastDeploy} onOpen={openDeploy} />
                    {running ? <span>{running}</span> : null}
                </>
            }
        />
    )
}
