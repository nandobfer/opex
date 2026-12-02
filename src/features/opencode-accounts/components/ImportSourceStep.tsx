"use client"

import { AnimatePresence, motion } from "framer-motion"
import { FileJson, KeyRound } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { FileDropzone } from "@/components/ui/file-dropzone"
import { OptionTabs } from "@/components/ui/option-tabs"
import { Textarea } from "@/components/ui/textarea"
import type { ImportParseIssue } from "../import-logic"

export type ImportSource = "file" | "text"

const SOURCE_OPTIONS = [
    { value: "file", label: "Arquivo" },
    { value: "text", label: "Colar texto" },
] as const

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

/** Etapa 1 do Importar: o JSON do `opencode auth export` por arquivo `.json` (arrastar ou escolher) ou colado. */
export function ImportSourceStep({ source, onSourceChange, text, onTextChange, fileName, onFile, errors, empty, disabled }: ImportSourceStepProps) {
    return (
        <div className="space-y-3">
            <OptionTabs options={SOURCE_OPTIONS} value={source} onChange={onSourceChange} aria-label="Origem do JSON" disabled={disabled} />
            <AnimatePresence mode="wait" initial={false}>
                {source === "file" ? (
                    <motion.div key="file" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.15 }}>
                        <FileDropzone
                            multiple={false}
                            accept=".json,application/json"
                            inputLabel="Escolher o arquivo JSON das contas"
                            idleText="Arraste o arquivo .json ou"
                            draggingText="Solte o arquivo aqui"
                            disabled={disabled}
                            onFiles={(files) => {
                                const file = Array.from(files)[0]
                                if (file) onFile(file)
                            }}
                            hint={
                                fileName ? (
                                    <span className="inline-flex items-center gap-1 text-foreground">
                                        <FileJson className="h-3.5 w-3.5" aria-hidden />
                                        {fileName}
                                    </span>
                                ) : (
                                    "O arquivo gerado pelo Exportar ou pelo opencode auth export."
                                )
                            }
                        />
                    </motion.div>
                ) : (
                    <motion.div key="text" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.15 }}>
                        <Textarea
                            vim={false}
                            value={text}
                            rows={12}
                            disabled={disabled}
                            placeholder='[{ "id": "…", "integrationID": "anthropic", "label": "Pessoal", "active": true, "value": { "type": "key", "key": "…" } }]'
                            aria-label="JSON das contas a importar"
                            aria-invalid={errors.length > 0}
                            className="font-mono text-xs"
                            onChange={(event) => onTextChange(event.target.value)}
                        />
                    </motion.div>
                )}
            </AnimatePresence>
            <AnimatePresence initial={false}>
                {errors.length > 0 && (
                    <motion.ul key="errors" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                        {errors.map((error, index) => (
                            <li key={`${error.path}-${index}`}>
                                {error.path && <code className="mr-1 font-mono">{error.path}</code>}
                                {error.message}
                            </li>
                        ))}
                    </motion.ul>
                )}
                {empty && (
                    <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                        <EmptyState icon={KeyRound} title="Nenhuma conta no arquivo" description="O JSON é uma lista vazia: exporte de novo com as contas conectadas." />
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    )
}
