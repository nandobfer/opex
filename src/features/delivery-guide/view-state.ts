import type { WorkbenchStage } from "@/features/agentic/constants"
import { DELIVERY_GUIDE_POLL_MS, DELIVERY_GUIDE_PREVIOUS_STAGES, DELIVERY_GUIDE_TAB_STAGES } from "./constants"
import { previewLink } from "./preview-link"
import type { DeliveryGuideDto, DeliveryGuideItem } from "./types"

/** Regras puras da aba "Entregue" (cliente e servidor). */

/** Referência gravada na mesa: o último guia gerado e a última conferência da versão do código. */
export interface GuidePointer {
    id: string | null
    /** Conferência que gravou a referência (`guideTicket` da mesa). */
    ticket: number
    checkedAt: Date | string
    /** A última conferência falhou: não se sabe se o guia ainda é o da versão da mesa. */
    error: string | null
    /** Versão do código na última conferência; ausente em referência anterior à OPE-285. */
    version?: { fingerprint: string } | null
}

/** O código conferido por último não é o que o guia descreve. */
export const isOutdatedGuide = (pointer: GuidePointer, fingerprint: string): boolean => Boolean(pointer.version && pointer.version.fingerprint !== fingerprint)

export function isPreviousGuide(input: { stage: WorkbenchStage; turnStartedAt: Date | string | null | undefined; pointer: GuidePointer; ticket: number; fingerprint: string }): boolean {
    const { stage, turnStartedAt, pointer, ticket, fingerprint } = input
    // Versão publicada depois da última conferência: até o resultado, o guia não é dado como o dela.
    if (pointer.error || pointer.ticket !== ticket || DELIVERY_GUIDE_PREVIOUS_STAGES.includes(stage) || isOutdatedGuide(pointer, fingerprint)) return true
    // Build ou PR recém-iniciado: até a versão ser conferida, o guia ainda é o anterior.
    return (stage === "building" || stage === "opening_pr") && Boolean(turnStartedAt) && new Date(pointer.checkedAt).getTime() < new Date(turnStartedAt!).getTime()
}

/** Intervalo de releitura da aba: só enquanto há geração ou conferência em andamento, ou a resposta é anterior à mesa exibida. */
export const guidePollInterval = (guide: DeliveryGuideDto | undefined, workbenchTicket: number): number | false =>
    guide && (guide.state === "generating" || guide.checking || guide.ticket < workbenchTicket) ? DELIVERY_GUIDE_POLL_MS : false

/**
 * A mesa e o guia vêm de consultas separadas. Se a mesa já traz uma versão publicada depois desta resposta do guia, ele
 * vale como o da versão anterior (em conferência) até a releitura chegar.
 */
export function guideForWorkbench(guide: DeliveryGuideDto, workbenchTicket: number): DeliveryGuideDto {
    if (guide.ticket >= workbenchTicket) return guide
    return { ...guide, previous: true, checking: true, canGenerate: false }
}

/** Por que o guia (ou o "nenhuma mudança") exibido não vale para a versão atual. */
export function previousGuideText(guide: Pick<DeliveryGuideDto, "checking" | "error">, stage: WorkbenchStage): string {
    if (guide.checking) return "A versão publicada está sendo conferida. Se o código não mudou, este guia continua valendo."
    if (guide.error) return `Não foi possível conferir a versão atual: ${guide.error}`
    if (DELIVERY_GUIDE_PREVIOUS_STAGES.includes(stage)) return "O código está mudando. Quando a prévia ou o Pull Request começar, você poderá gerar o guia de novo."
    return "O código mudou depois deste guia. Ele não é refeito sozinho."
}

export const deliveryGuideTabVisible = (stage: WorkbenchStage, guide: DeliveryGuideDto | undefined): boolean => DELIVERY_GUIDE_TAB_STAGES.includes(stage) || Boolean(guide && guide.state !== "none")

/** "Entregue (N)" com o guia pronto; "Entregue" nos demais estados. */
export const deliveryGuideTabLabel = (guide: DeliveryGuideDto | undefined): string => (guide?.state === "done" ? `Entregue (${guide.items.length})` : "Entregue")

export interface GuidePreviewContext {
    stage: WorkbenchStage
    kind: "repo" | "plugin"
    previewUrl: string | null
    previewHealthy: boolean | null
    guideTicket: number
}

/** Endereço do botão "Abrir na prévia" do item, ou `null` (sem botão). */
export function guideItemLink(item: Pick<DeliveryGuideItem, "previewPath">, guide: Pick<DeliveryGuideDto, "state" | "previous" | "onPreview" | "ticket">, preview: GuidePreviewContext): string | null {
    if (guide.state !== "done" || guide.previous || !preview.previewUrl || preview.previewHealthy !== true) return null
    // O guia pode ser de uma versão mais nova que a prévia (código corrigido na abertura do PR): a rota pode não existir nela.
    if (!guide.onPreview) return null
    // Números diferentes: uma das duas consultas está atrasada e a prévia pode não ser a versão do guia.
    if (guide.ticket !== preview.guideTicket) return null
    if (preview.stage === "building" || preview.stage === "finishing" || preview.stage === "done") return null
    // Plugin: a prévia é a própria tela dele dentro do Opex (caminho interno gravado pelo servidor).
    if (preview.kind === "plugin") return preview.previewUrl.startsWith("/") && !preview.previewUrl.startsWith("//") ? preview.previewUrl : null
    return previewLink(preview.previewUrl, item.previewPath)
}
