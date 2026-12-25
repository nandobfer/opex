"use client"

import { useState } from "react"
import { keepPreviousData, useQueries } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ReasonButton } from "@/components/ui/reason-button"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { MAX_APPROVALS, PROGNOSTIC_QUERY_KEY } from "../../constants"
import { proposalQuery, useApproveProposals } from "../../hooks/useProposals"
import { ApprovalProgress } from "./ApprovalProgress"
import { ApprovalReview } from "./ApprovalReview"

interface ApproveProposalsDialogProps {
    epicId: string
    ids: readonly string[]
    /** Aprovação já em andamento ou parada: abre direto no andamento. */
    operationKey?: string | null
    onStarted?: () => void
    onClose: () => void
}

/** Conferência e criação das tarefas de uma ou mais propostas. */
export function ApproveProposalsDialog({ epicId, ids, operationKey = null, onStarted, onClose }: ApproveProposalsDialogProps) {
    const [running, setRunning] = useState(operationKey)
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden">
                <DialogHeader>
                    <DialogTitle>{ids.length === 1 ? "Aprovar proposta" : `Aprovar ${ids.length} propostas`}</DialogTitle>
                    <DialogDescription>Cada proposta vira uma tarefa deste épico, com issue. Ela nasce aguardando a sua liberação: nada começa sozinho.</DialogDescription>
                </DialogHeader>
                {running ? (
                    <div className="-mx-6 min-h-0 overflow-y-auto px-6">
                        <ApprovalProgress operationKey={running} onClose={onClose} />
                    </div>
                ) : (
                    <ApprovalForm
                        epicId={epicId}
                        ids={ids}
                        onStarted={(key) => {
                            setRunning(key)
                            onStarted?.()
                        }}
                        onClose={onClose}
                    />
                )}
            </DialogContent>
        </Dialog>
    )
}

function ApprovalForm({ epicId, ids: initialIds, onStarted, onClose }: { epicId: string; ids: readonly string[]; onStarted: (key: string) => void; onClose: () => void }) {
    /** Quem abriu pode mudar a seleção: vale a de quando o diálogo abriu. */
    const [ids] = useState(initialIds)
    /** A mesma chave em todos os cliques deste diálogo: nunca saem duas tarefas. */
    const [key, setKey] = useState(randomId)
    const [dependencies, setDependencies] = useState<Record<string, string[]>>({})
    // Chave própria: um aviso do servidor não troca o texto que a pessoa está conferindo; a versão vista vai no pedido.
    const queries = useQueries({
        queries: ids.map((id) => {
            const { queryKey, queryFn } = proposalQuery(id, dependencies[id])
            return { queryKey: [PROGNOSTIC_QUERY_KEY, "approval", key, ...queryKey], queryFn, staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, placeholderData: keepPreviousData }
        }),
    })
    const approve = useApproveProposals(epicId)
    const failed = queries.find(({ isError, data }) => isError && !data)
    const loaded = queries.flatMap(({ data }) => data ?? [])
    const reason =
        ids.length > MAX_APPROVALS
            ? `Aprove no máximo ${MAX_APPROVALS} por vez`
            : loaded.length < ids.length || queries.some(({ isPlaceholderData }) => isPlaceholderData)
              ? "Aguarde a descrição"
              : loaded.some(({ incomplete }) => incomplete)
                ? "Complete as propostas marcadas antes de aprovar"
                : null

    /** Recusada: nada foi criado. Uma chave nova relê os textos e permite tentar de novo. */
    const review = () => {
        approve.reset()
        setKey(randomId())
    }
    const submit = () => approve.mutate({ key, items: loaded.map(({ id, version }) => ({ id, version, dependencies: dependencies[id] ?? [] })) }, { onSuccess: (operation) => onStarted(operation.key) })

    return (
        <>
            <div className="-mx-6 min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-1">
                {failed ? (
                    <ErrorState title="Não foi possível carregar a proposta" description={apiErrorMessage(failed.error)} onRetry={() => queries.forEach((query) => query.isError && void query.refetch())} />
                ) : (
                    ids.map((id, index) => {
                        const { data, isPlaceholderData } = queries[index]!
                        return data ? (
                            <ApprovalReview key={id} proposal={data} single={ids.length === 1} dependencies={dependencies[id] ?? []} updating={isPlaceholderData} onDependencies={(next) => setDependencies((current) => ({ ...current, [id]: next }))} />
                        ) : (
                            <Skeleton key={id} className="h-40 w-full" />
                        )
                    })
                )}
                {approve.isError && (
                    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
                        <p className="min-w-0 flex-1 break-words">{apiErrorMessage(approve.error, "Não foi possível aprovar")}</p>
                        <Button type="button" size="sm" variant="outline" onClick={review}>
                            Conferir de novo
                        </Button>
                    </div>
                )}
            </div>
            <DialogFooter>
                <Button type="button" variant="outline" disabled={approve.isPending} onClick={onClose}>
                    Cancelar
                </Button>
                <ReasonButton disabledReason={reason} disabled={approve.isPending || approve.isError} onClick={submit}>
                    {approve.isPending && <Loader2 className="animate-spin" aria-hidden />} {ids.length === 1 ? "Criar tarefa" : `Criar ${ids.length} tarefas`}
                </ReasonButton>
            </DialogFooter>
        </>
    )
}
