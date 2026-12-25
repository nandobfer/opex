"use client"

import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { BILLING_KIND_LABELS } from "../../monitor/logic/billing"
import type { MonitorDto } from "../../monitor/types"

interface BillingFieldProps {
    monitor: Pick<MonitorDto, "billing" | "authorized" | "engine">
    accepted: boolean
    onAccept: (accepted: boolean) => void
    disabled?: boolean
}

/** Quem paga as análises automáticas. Uma origem nova só vale depois que o dono a autoriza. */
export function BillingField({ monitor: { billing, authorized, engine }, accepted, onAccept, disabled }: BillingFieldProps) {
    return (
        <div className="space-y-2 rounded-xl border bg-muted/40 p-3 text-sm">
            <p className="break-words font-medium">
                {engine.providerLabel} · {engine.modelLabel}
            </p>
            {billing ? (
                <>
                    <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label="Chaves ou contas em uso">
                        <li>{BILLING_KIND_LABELS[billing.kind]}</li>
                        {billing.accounts.map(({ name, plan }) => (
                            <li key={`${name}:${plan}`} className="break-words">
                                {name}
                                {plan && ` · ${plan}`}
                            </li>
                        ))}
                    </ul>
                    {billing.warning && <p className="text-xs text-(--chart-negative-3)">{billing.warning}</p>}
                    {authorized ? (
                        <p className="text-xs text-muted-foreground">Cobrança autorizada.</p>
                    ) : (
                        <div className="flex items-start gap-2 border-t pt-3">
                            <Checkbox id="monitor-billing" checked={accepted} disabled={disabled} onCheckedChange={(value) => onAccept(value === true)} />
                            <Label htmlFor="monitor-billing" className="text-sm leading-5">
                                Autorizo análises automáticas pagas por esta origem
                            </Label>
                        </div>
                    )}
                </>
            ) : (
                <p role="alert" className="text-destructive">
                    {engine.reason ?? "Não foi possível identificar a origem da cobrança."}
                </p>
            )}
        </div>
    )
}
