"use client"

import { Slider } from "@/components/ui/slider"

const MARKS = [0, 25, 50, 75, 100].map((value) => ({ value, label: `${value}%` }))
const percent = (value: number) => `${value}%`

/**
 * Limiar de 0 a 100% em degraus de 5 (OPE-248, D6: limiar da triagem do plano e da conferência de desvios, na aba do
 * agente e no Personalizar da central), no padrão do slider do Agente
 * Mentor. O valor salvo fora do degrau (ex.: 73%) aparece como está; ao mexer, passa a andar de 5 em 5.
 */
export function SentinelThresholdSlider({ id, label, value, onChange, onBlur, error, disabled }: { id: string; label: string; value: number; onChange: (value: number) => void; onBlur?: () => void; error?: string; disabled?: boolean }) {
    return (
        <div className="space-y-1.5" data-testid={`${id}-slider`}>
            <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold">{label}</p>
                <span className="text-sm font-semibold tabular-nums text-primary" data-testid={`${id}-value`}>
                    {percent(value)}
                </span>
            </div>
            {/* Respiro lateral e inferior para as marcas das pontas (como no slider do Agente Mentor). */}
            <div className="px-3 pb-2">
                <Slider id={id} aria-label={label} min={0} max={100} step={5} value={value} onChange={onChange} onBlur={onBlur} formatValue={percent} marks={MARKS} disabled={disabled} />
            </div>
            {error && (
                <p role="alert" className="text-xs text-destructive">
                    {error}
                </p>
            )}
        </div>
    )
}
