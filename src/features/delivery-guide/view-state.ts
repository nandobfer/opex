import type { WorkbenchStage } from "@/features/agentic/constants"
import { DELIVERY_GUIDE_POLL_MS, DELIVERY_GUIDE_PREVIOUS_STAGES, DELIVERY_GUIDE_TAB_STAGES } from "./constants"
import { previewLink } from "./preview-link"
import type { DeliveryGuideDto, DeliveryGuideItem } from "./types"

/** Regras puras da aba "Entregue" (cliente e servidor). */

/** Referência gravada na mesa: o guia atual e a última conferência da versão do código. */
export interface GuidePointer {
    id: string | null
    /** Conferência que gravou a referência (`guideTicket` da mesa). */
    ticket: number
    checkedAt: Date | string
    /** A última conferência falhou: não se sabe se o guia ainda é o da versão da mesa. */
    error: string | null
}

export function isPreviousGuide(input: { stage: WorkbenchStage; turnStartedAt: Date | string | null | undefined; pointer: GuidePointer; ticket: number }): boolean {
    const { stage, turnStartedAt, pointer, ticket } = input
    // Versão publicada depois da última conferência: até o resultado, o guia não é dado como o dela.
    if (pointer.error || pointer.ticket !== ticket || DELIVERY_GUIDE_PREVIOUS_STAGES.includes(stage)) return true
    // Build ou PR recém-iniciado: até a versão ser conferida, o guia ainda é o anterior.
    return (stage === "building" || stage === "opening_pr") && Boolean(turnStartedAt) && new Date(pointer.checkedAt).getTime() < new Date(turnStartedAt!).getTime()
}

/** Intervalo de releitura da aba: só enquanto há geração ou conferência em andamento. */
export const guidePollInterval = (guide: DeliveryGuideDto | undefined): number | false => (guide && (guide.state === "generating" || guide.checking) ? DELIVERY_GUIDE_POLL_MS : false)

export const deliveryGuideTabVisible = (stage: WorkbenchStage, guide: DeliveryGuideDto | undefined): boolean => DELIVERY_GUIDE_TAB_STAGES.includes(stage) || Boolean(guide && guide.state !== "none")

/** "Entregue (N)" com o guia pronto; "Entregue" nos demais estados. */
export const deliveryGuideTabLabel = (guide: DeliveryGuideDto | undefined): string => (guide?.state === "done" ? `Entregue (${guide.items.length})` : "Entregue")

export interface GuidePreviewContext {
    stage: WorkbenchStage
    kind: "repo" | "plugin"
    previewUrl: string | null
    previewHealthy: boolean | null
}

/** Endereço do botão "Abrir na prévia" do item, ou `null` (sem botão). */
export function guideItemLink(item: Pick<DeliveryGuideItem, "previewPath">, guide: Pick<DeliveryGuideDto, "state" | "previous">, preview: GuidePreviewContext): string | null {
    if (guide.state !== "done" || guide.previous || !preview.previewUrl || preview.previewHealthy !== true) return null
    if (preview.stage === "building" || preview.stage === "finishing" || preview.stage === "done") return null
    // Plugin: a prévia é a própria tela dele dentro do Opex (caminho interno gravado pelo servidor).
    if (preview.kind === "plugin") return preview.previewUrl.startsWith("/") && !preview.previewUrl.startsWith("//") ? preview.previewUrl : null
    return previewLink(preview.previewUrl, item.previewPath)
}
