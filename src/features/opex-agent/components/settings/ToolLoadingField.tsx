"use client"

import { Lock } from "lucide-react"
import { Field } from "@/components/ui/field"
import { OptionTabs } from "@/components/ui/option-tabs"
import { OPEX_META_TOOL_INFO, OPEX_META_TOOL_LOCKED_REASON, OPEX_TOOL_LOADING_LABELS, OPEX_TOOL_LOADING_MODES, type OpexToolLoading } from "../../dynamic-tools"

const OPTIONS = OPEX_TOOL_LOADING_MODES.map((value) => ({ value, label: OPEX_TOOL_LOADING_LABELS[value].label, description: OPEX_TOOL_LOADING_LABELS[value].description }))

/**
 * "Entrega das ferramentas" (OPE-267): sob demanda (padrão) ou todas em toda etapa. Usado no Agente Opex e no motor Opex
 * dos agentes rotineiros.
 */
export function ToolLoadingField({ id, value, onChange }: { id: string; value: OpexToolLoading; onChange: (value: OpexToolLoading) => void }) {
    return (
        <Field id={id} label="Entrega das ferramentas">
            <div className="space-y-2">
                <OptionTabs<OpexToolLoading> id={id} aria-label="Entrega das ferramentas" className="w-full" options={OPTIONS} value={value} onChange={onChange} />
                <p className="text-xs text-muted-foreground">{OPEX_TOOL_LOADING_LABELS[value].description}</p>
            </div>
        </Field>
    )
}

/** Bloco fixo das meta-ferramentas: sempre ligadas e sem confirmação própria (o interruptor fica travado). */
export function AlwaysOnMetaTools() {
    return (
        <div className="space-y-2 rounded-md border border-border p-3" data-testid="opex-meta-tools">
            <p className="text-sm font-medium">Sempre ligadas</p>
            <ul className="space-y-1.5">
                {OPEX_META_TOOL_INFO.map((tool) => (
                    <li key={tool.name} className="flex items-start gap-2 text-sm">
                        <Lock className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        <span>
                            <span className="font-medium">{tool.label}</span> <span className="text-xs text-muted-foreground">({tool.name})</span>
                            <span className="block text-xs text-muted-foreground">{tool.description}</span>
                        </span>
                        <span className="ml-auto shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">Sem confirmação</span>
                    </li>
                ))}
            </ul>
            <p className="text-xs text-muted-foreground">{OPEX_META_TOOL_LOCKED_REASON}</p>
        </div>
    )
}
