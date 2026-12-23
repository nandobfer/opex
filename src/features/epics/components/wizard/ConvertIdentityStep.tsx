"use client"

import { useEffect } from "react"
import { useForm, type Control } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { AlertTriangle } from "lucide-react"
import { Field } from "@/components/ui/field"
import { FieldTrigger } from "@/components/ui/field-trigger"
import { FORM_GRID } from "@/components/ui/form-grid"
import { OptionTabs } from "@/components/ui/option-tabs"
import { SearchPicker } from "@/components/ui/search-picker"
import { epicAppearanceSchema } from "../../schemas"
import type { ConversionPreviewDto } from "../../types"
import type { EpicDraft } from "../../wizard-draft"
import { EpicAppearanceFields, type EpicAppearanceValues } from "../fields/EpicAppearanceFields"

type Column = EpicDraft["column"]
type ColumnOption = { key: string; name: string; conflict: string | null; column: Column }

interface ConvertIdentityStepProps {
    draft: EpicDraft
    preview: ConversionPreviewDto
    onChange: (patch: Partial<Pick<EpicDraft, "identity" | "column" | "concluded">>) => void
}

/** Etapa 1 da conversão: situação, coluna e aparência. Título e descrição continuam os da tarefa. */
export function ConvertIdentityStep({ draft, preview, onChange }: ConvertIdentityStepProps) {
    const { identity, column, concluded } = draft
    const form = useForm<EpicAppearanceValues>({ resolver: zodResolver(epicAppearanceSchema) as never, mode: "onChange", defaultValues: { color: identity.color, icon: identity.icon, columnName: identity.columnName } })
    useEffect(() => form.subscribe({ formState: { values: true }, callback: ({ values }) => onChange({ identity: { ...identity, ...values } }) }), [form, onChange, identity])

    const options: ColumnOption[] = [
        { key: "new", name: "Criar uma coluna nova", conflict: null, column: { mode: "new" } },
        { key: "none", name: "Sem coluna (só histórico)", conflict: concluded ? null : "Épico ativo precisa de uma coluna", column: { mode: "none" } },
        ...preview.columns.map((item) => ({ key: `column:${item.key}`, name: item.name, conflict: item.conflict, column: { mode: "existing" as const, key: item.key } })),
    ]
    const selected = options.find((item) => item.key === (column.mode === "existing" ? `column:${column.key}` : column.mode))

    return (
        <div className="space-y-5">
            {[...preview.problems.map((text) => ({ text, blocking: true })), ...preview.warnings.map((text) => ({ text, blocking: false }))].map(({ text, blocking }) => (
                <p key={text} role={blocking ? "alert" : undefined} className={blocking ? "flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" : "flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground"}>
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> <span className="min-w-0 break-words">{text}</span>
                </p>
            ))}
            <div className={FORM_GRID}>
                <Field id="convert-status" label="Situação do épico">
                    <OptionTabs
                        id="convert-status"
                        aria-label="Situação do épico"
                        options={[
                            { value: "active", label: "Ativo" },
                            { value: "concluded", label: "Já concluído" },
                        ]}
                        value={concluded ? "concluded" : "active"}
                        onChange={(next) => onChange({ concluded: next === "concluded", ...(next === "active" && column.mode === "none" ? { column: { mode: "new" } } : {}) })}
                    />
                </Field>
                <Field id="convert-column" label="Coluna do épico">
                    <SearchPicker
                        trigger={<FieldTrigger id="convert-column" placeholder="Escolha a coluna" value={selected?.name} />}
                        items={options}
                        getKey={(item) => item.key}
                        searchKeys={["name"]}
                        renderItem={(item) => <span className="truncate">{item.name}</span>}
                        disabledReason={(item) => item.conflict ?? false}
                        onPick={(item) => {
                            if (item.column.mode === "existing") form.setValue("columnName", item.name, { shouldValidate: true })
                            onChange({ column: item.column, ...(item.column.mode === "existing" ? { identity: { ...identity, columnName: item.name } } : {}) })
                        }}
                        matchTriggerWidth
                        searchLabel="Buscar coluna"
                        listLabel="Colunas"
                        emptyText="Nenhuma coluna"
                        emptySearchText="Nenhuma coluna encontrada"
                    />
                </Field>
                <EpicAppearanceFields control={form.control as Control<EpicAppearanceValues>} errors={form.formState.errors} idPrefix="convert" />
            </div>
        </div>
    )
}
