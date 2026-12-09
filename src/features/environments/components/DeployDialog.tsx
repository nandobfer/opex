"use client"

import { useCallback } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { AnimatePresence, motion } from "framer-motion"
import { CheckCircle2, FileText, SearchX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { apiErrorCode, apiErrorMessage } from "@/lib/api"
import { deployDescription, deployResultText, deployTitle, isDeployId } from "../deploy-view"
import { useEnvironmentDeploy } from "../hooks/useEnvironments"
import { useEnvironmentDeploysApi } from "./deploys-api"
import { DeployLog } from "./DeployLog"

/** Caixa do status, da barra e do terminal: altura fixa responsiva (o terminal mede o contêiner). */
export const DEPLOY_DIALOG_LOG_CLASS = "flex h-[min(32rem,65vh)] min-h-0 flex-col"

interface DeployDialogProps {
    /** Deploy aberto (`null` = fechado). */
    deployId: string | null
    onClose: () => void
    /** Atalho "Logs do ambiente" (só em `/ambientes`); recebe o id do ambiente do deploy. */
    onEnvironmentLogs?: (environmentId: string) => void
    /** O ambiente ainda existe e pode ler os logs (sem isto, o atalho aparece sempre que houver `onEnvironmentLogs`). */
    canOpenEnvironmentLogs?: (environmentId: string) => boolean
}

/**
 * Modal do deploy (OPE-247, no lugar da página `/ambientes/deploys/[id]`): quem é, onde, ref @ commit, o status com a
 * barra de progresso e o log ao vivo. Fechar só para de ler o stream (o deploy segue no servidor); reabrir lê de novo
 * o log inteiro, sem iniciar nada.
 */
export function DeployDialog(props: DeployDialogProps) {
    // Fechado, nada é montado: nenhuma leitura do resumo nem do log.
    return (
        <Dialog open={props.deployId !== null} onOpenChange={(open) => !open && props.onClose()}>
            {props.deployId !== null && <DeployDialogBody {...props} deployId={props.deployId} />}
        </Dialog>
    )
}

function DeployDialogBody({ deployId, onClose, onEnvironmentLogs, canOpenEnvironmentLogs }: DeployDialogProps & { deployId: string }) {
    const queryClient = useQueryClient()
    const { deployKey } = useEnvironmentDeploysApi()
    // Id que não é de deploy (ex.: um link adulterado): nenhuma leitura, nem do resumo nem do log.
    const validId = isDeployId(deployId)
    const query = useEnvironmentDeploy(validId ? deployId : null)
    const info = query.data
    const notFound = !validId || (query.isError && apiErrorCode(query.error) === "DEPLOY_NOT_FOUND")
    // Fim do deploy: relê o resumo (versão, commit e o status final) sem esperar o tempo real.
    const onFinished = useCallback(() => void queryClient.invalidateQueries({ queryKey: deployKey(deployId) }), [queryClient, deployKey, deployId])
    const result = info ? deployResultText(info.deploy) : null
    const canOpenLogs = Boolean(onEnvironmentLogs && info && info.deploy.kind !== "delete" && (canOpenEnvironmentLogs?.(info.environmentId) ?? true))

    return (
        <DialogContent className="max-w-4xl">
            <DialogHeader>
                <DialogTitle>{info ? deployTitle(info.deploy.kind, info.environmentName) : "Deploy"}</DialogTitle>
                {info ? (
                    <DialogDescription>{deployDescription(info.deploy)}</DialogDescription>
                ) : (
                    <DialogDescription asChild>
                        <div>{validId && query.isLoading ? <Skeleton className="h-4 w-72 max-w-full" aria-label="Carregando o deploy" /> : "Log do deploy"}</div>
                    </DialogDescription>
                )}
            </DialogHeader>
            {notFound ? (
                <EmptyState icon={SearchX} title="Deploy não encontrado" description="O deploy não existe mais (os deploys ficam guardados por 90 dias)." actionLabel="Fechar" onAction={onClose} />
            ) : (
                <>
                    {query.isError && <ErrorState title="Não foi possível carregar o deploy" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />}
                    <AnimatePresence initial={false}>
                        {result && (
                            <motion.p key="result" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="flex items-center gap-1.5 overflow-hidden text-sm font-medium text-success" data-testid="deploy-result">
                                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> {result}
                            </motion.p>
                        )}
                    </AnimatePresence>
                    <div className={DEPLOY_DIALOG_LOG_CLASS}>
                        <DeployLog key={deployId} deployId={deployId} className="flex-1" onFinished={onFinished} />
                    </div>
                </>
            )}
            <DialogFooter>
                {canOpenLogs && info && (
                    <Button type="button" variant="outline" className="gap-1.5" onClick={() => onEnvironmentLogs?.(info.environmentId)}>
                        <FileText className="h-4 w-4" aria-hidden /> Logs do ambiente
                    </Button>
                )}
                <Button type="button" onClick={onClose}>
                    Fechar
                </Button>
            </DialogFooter>
        </DialogContent>
    )
}
