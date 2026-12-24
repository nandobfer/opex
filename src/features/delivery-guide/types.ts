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
    /** Nomes citados que não foram achados no código da versão. */
    unconfirmed: string[]
}

export interface DeliveryGuideDto {
    /** `none`: a mesa ainda não tem guia (nem tentativa). */
    state: Exclude<DeliveryGuideState, "superseded"> | "none"
    /** O guia é de uma versão anterior do código. */
    previous: boolean
    items: DeliveryGuideItem[]
    error: string | null
    model: string | null
    startedAt: string | null
    finishedAt: string | null
    canGenerate: boolean
}
