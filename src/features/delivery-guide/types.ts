import type { DeliveryGuideState } from "./constants"

/** Uma mudança do guia, já conferida no servidor. */
export interface DeliveryGuideItem {
    title: string
    where: string
    requirements: string[]
    steps: string[]
    expected: string
    /** Rota interna confirmada no código da versão; `null` = sem botão "Abrir na prévia". */
    previewPath: string | null
}

export interface DeliveryGuideDto {
    /** `none`: a mesa ainda não tem guia (nem tentativa). */
    state: Exclude<DeliveryGuideState, "superseded"> | "none"
    /** Número da mesa (`guideTicket`) quando esta resposta foi montada; comparado com o da prévia exibida. */
    ticket: number
    /** O guia é de uma versão anterior do código, ou ainda não se sabe se vale para a atual. */
    previous: boolean
    /** A prévia publicada executa a mesma versão do código que este guia descreve. */
    onPreview: boolean
    /** A versão publicada está sendo conferida agora. */
    checking: boolean
    items: DeliveryGuideItem[]
    /** Mudanças fora da lista por citarem nomes que não existem no código (guia incompleto). */
    omitted: number
    error: string | null
    model: string | null
    startedAt: string | null
    finishedAt: string | null
    canGenerate: boolean
}
