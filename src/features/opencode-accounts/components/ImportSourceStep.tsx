"use client"

import { KeyRound } from "lucide-react"
import { JsonImportSourceStep, type JsonImportSource } from "@/components/ui/json-import/JsonImportSourceStep"
import type { ImportParseIssue } from "../import-logic"

export type ImportSource = JsonImportSource

interface ImportSourceStepProps {
    source: ImportSource
    onSourceChange: (source: ImportSource) => void
    text: string
    onTextChange: (text: string) => void
    fileName: string | null
    onFile: (file: File) => void
    errors: readonly ImportParseIssue[]
    /** O arquivo é válido, mas não tem nenhuma conta. */
    empty: boolean
    disabled: boolean
}

const EMPTY_STATE = { icon: KeyRound, title: "Nenhuma conta no arquivo", description: "O JSON é uma lista vazia: exporte de novo com as contas conectadas." }

/** Etapa 1 do Importar: o JSON do `opencode auth export` por arquivo `.json` (arrastar ou escolher) ou colado. */
export function ImportSourceStep(props: ImportSourceStepProps) {
    return (
        <JsonImportSourceStep
            {...props}
            fileInputLabel="Escolher o arquivo JSON das contas"
            fileHint="O arquivo gerado pelo Exportar ou pelo opencode auth export."
            placeholder='[{ "id": "…", "integrationID": "anthropic", "label": "Pessoal", "active": true, "value": { "type": "key", "key": "…" } }]'
            textLabel="JSON das contas a importar"
            emptyState={EMPTY_STATE}
        />
    )
}
