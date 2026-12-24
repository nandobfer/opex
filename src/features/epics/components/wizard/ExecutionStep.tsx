"use client"

import { useEffect } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { epicExecutionConfigSchema, type EpicExecutionConfig } from "../../execution/schemas"
import { EpicExecutionFields, type EpicExecutionValues } from "../fields/EpicExecutionFields"

const schema = z.object({ execution: epicExecutionConfigSchema })

/** Etapa "Execução": como o épico vai conduzir as entregas depois de criado. */
export function ExecutionStep({ value, onChange }: { value: EpicExecutionConfig; onChange: (execution: EpicExecutionConfig) => void }) {
    const form = useForm<EpicExecutionValues>({ resolver: zodResolver(schema), mode: "onChange", defaultValues: { execution: value } })
    useEffect(() => form.subscribe({ formState: { values: true }, callback: ({ values }) => onChange({ ...values.execution }) }), [form, onChange])
    return (
        <div className="space-y-5">
            <EpicExecutionFields control={form.control} errors={form.formState.errors} idPrefix="epic-execution" />
        </div>
    )
}
