"use client"

import { LayoutDashboard, SearchX } from "lucide-react"
import { Card } from "@/components/ui/card"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { AvailabilityNotice } from "@/components/feedback/AvailabilityNotice"
import { apiErrorMessage } from "@/lib/api"
import { isNotFound, useRoutineMural, useRoutineMuralData, useRoutineMurals } from "../../hooks/useRoutineMurals"
import { RunNowDialog } from "../runs/RunNowDialog"
import { MuralFrame } from "./MuralFrame"
import { MuralHeader } from "./MuralHeader"
import { RoutineMuralTabSkeleton } from "./RoutineMuralTabSkeleton"
import { MURAL_CARD } from "./mural-layout"

interface RoutineMuralTabProps {
    agentId: string
    muralId: string
    chatDisabledReason: string | null
    runDisabledReason: string | null
    onOpenChat: () => void
    onGoOverview: () => void
}

/**
 * Aba de um mural na página do agente rotineiro (OPE-255): card com o cabeçalho (nome, descrição, quem alterou) e o
 * mural isolado. Estados: skeleton com a mesma estrutura, erro com Tentar novamente, "Mural não encontrado" e o vazio
 * de quando o agente ainda não escreveu o layout.
 */
export function RoutineMuralTab({ agentId, muralId, chatDisabledReason, runDisabledReason, onOpenChat, onGoOverview }: RoutineMuralTabProps) {
    const detail = useRoutineMural(agentId, muralId)
    const data = useRoutineMuralData(agentId, muralId)
    // Cabeçalho e título pelos metadados da lista, que o tempo real relê em toda gravação (nome, descrição e quem
    // alterou por último); o detalhe só é relido quando o layout muda, para o iframe não recarregar à toa.
    const summary = useRoutineMurals(agentId).data?.find((item) => item.id === muralId)
    if (detail.isLoading || (data.isLoading && !detail.isError)) return <RoutineMuralTabSkeleton />
    if (isNotFound(detail.error) || isNotFound(data.error))
        return (
            <Card>
                <EmptyState icon={SearchX} title="Mural não encontrado" description="Ele não existe mais ou este agente não tem mais acesso a ele." actionLabel="Ver a Visão geral" onAction={onGoOverview} />
            </Card>
        )
    if (detail.isError || data.isError || !detail.data)
        return (
            <ErrorState
                title="Não foi possível carregar o mural"
                description={apiErrorMessage(detail.error ?? data.error, "Tente novamente.")}
                onRetry={() => {
                    void detail.refetch()
                    void data.refetch()
                }}
            />
        )
    const mural = detail.data
    return (
        <Card className={MURAL_CARD} data-testid="mural-card" data-mural={mural.id}>
            <MuralHeader mural={summary ?? mural} />
            {mural.layoutEmpty ? (
                <EmptyState
                    icon={LayoutDashboard}
                    title="O agente ainda não escreveu o layout deste mural"
                    description="Peça ao agente para montar o mural (o que mostrar e como): ele escreve o layout e a aba atualiza sozinha."
                    actionLabel={chatDisabledReason ? undefined : "Conversar com o agente"}
                    onAction={chatDisabledReason ? undefined : onOpenChat}
                >
                    {chatDisabledReason && <RunNowDialog agentId={agentId} disabledReason={runDisabledReason} />}
                </EmptyState>
            ) : (
                <>
                    {mural.cssWarning && (
                        <div className="border-b border-border px-4 py-2">
                            <AvailabilityNotice reason={mural.cssWarning} />
                        </div>
                    )}
                    <MuralFrame agentId={agentId} detail={mural} data={data.data} name={summary?.name ?? mural.name} />
                </>
            )}
        </Card>
    )
}
