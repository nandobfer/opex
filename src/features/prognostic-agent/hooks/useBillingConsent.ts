"use client"

import { useState } from "react"
import type { BillingDto } from "../monitor/types"

/** Aceite da cobrança preso à origem que estava na tela: se ela mudar antes do envio, a caixa desmarca e o dono decide de novo. */
export function useBillingConsent(billing: Pick<BillingDto, "fingerprint"> | null) {
    const [fingerprint, setFingerprint] = useState<string | null>(null)
    const accepted = billing !== null && billing.fingerprint === fingerprint ? fingerprint : null
    return { accepted, accept: (value: boolean) => setFingerprint(value && billing ? billing.fingerprint : null) }
}
