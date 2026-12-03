"use client"

import { useState } from "react"
import { ArrowRightLeft } from "lucide-react"
import { FormNotice } from "@/components/form-page/FormNotice"
import { Label } from "@/components/ui/label"
import { OptionTabs, type OptionTabsOption } from "@/components/ui/option-tabs"
import type { OriginCleanup } from "../schemas"

/**
 * A escolha sobre a origem presa ao par origem → destino mostrado quando ela foi feita (OPE-242, F3): se qualquer ponta
 * mudar (outra aba, tempo real), a escolha some e a confirmação volta a ficar desabilitada até escolher de novo.
 */
export function useOriginChoice(origin: string | null | undefined, destination: string | null | undefined): [OriginCleanup | null, (choice: OriginCleanup) => void] {
    const pair = `${origin ?? "opex"}→${destination ?? "opex"}`
    const [state, setState] = useState<{ pair: string; choice: OriginCleanup } | null>(null)
    if (state && state.pair !== pair) setState(null)
    return [state && state.pair === pair ? state.choice : null, (choice) => setState({ pair, choice })]
}

/** Texto do botão que confirma um mover entre servidores, pela escolha sobre a origem (OPE-242, D5). */
export const originConfirmLabel = (choice: OriginCleanup | null, base: string) => (choice === "delete" ? "Mover e apagar a origem" : base)

/**
 * Pergunta obrigatória de todo mover entre servidores (OPE-242, D5): os volumes e a pasta do ambiente ficam no servidor
 * de origem ou são apagados lá depois de o deploy no destino concluir. Sem opção marcada: quem usa deixa o botão de
 * confirmar desabilitado até a escolha (e troca para a variante destrutiva com "Apagar").
 */
export function OriginCleanupChoice({ from, to, value, onChange, id = "origin-cleanup" }: { from: string; to: string; value: OriginCleanup | null; onChange: (choice: OriginCleanup) => void; id?: string }) {
    const options: OptionTabsOption<OriginCleanup>[] = [
        { value: "keep", label: `Manter em ${from}`, description: "Os volumes e a pasta continuam lá; nada é apagado." },
        { value: "delete", label: `Apagar em ${from}`, description: "Os volumes do projeto e a pasta do ambiente, só depois de o deploy no destino concluir." },
    ]
    return (
        <div className="space-y-3" data-testid="origin-cleanup">
            <FormNotice tone="warning" icon={ArrowRightLeft}>
                O ambiente sai de {from} e vai para {to}. Os volumes não migram: os dados em {from} não vão para {to}.
            </FormNotice>
            <div className="space-y-1.5">
                <Label id={`${id}-label`}>O que fazer em {from}?</Label>
                <OptionTabs<OriginCleanup> id={id} aria-labelledby={`${id}-label`} options={options} value={value} onChange={onChange} className="w-full" />
            </div>
        </div>
    )
}
