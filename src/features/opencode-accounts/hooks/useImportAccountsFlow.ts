"use client"

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { apiErrorMessage } from "@/lib/api"
import { parseExportJson, summarizeImport, type ImportParseIssue } from "../import-logic"
import type { ExportedCredential, OpencodeImportItemDto, OpencodeImportResultDto } from "../types"
import type { ImportSource } from "../components/ImportSourceStep"
import { importFailureResult, useImportOpencodeAccounts, usePreviewOpencodeImport } from "./useOpencodeAccountsTransfer"

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** Toast do sucesso: quantas contas foram gravadas, com novas e atualizadas. */
export function importSuccessMessage(result: OpencodeImportResultDto): { title: string; description: string | undefined } {
    const saved = result.created + result.updated
    if (saved === 0) return { title: "Nenhuma conta mudou no OpenCode", description: "As contas do arquivo já estavam iguais." }
    const parts = [result.created ? plural(result.created, "nova", "novas") : null, result.updated ? plural(result.updated, "atualizada", "atualizadas") : null].filter(Boolean)
    return { title: `${plural(saved, "conta gravada", "contas gravadas")} no OpenCode`, description: parts.join(" · ") }
}

/**
 * Estado do Importar (OPE-237): origem (arquivo ou texto), leitura e validação do JSON, pré-visualização no servidor,
 * contas removidas da importação, confirmação e gravação. O JSON só vive neste estado: fechar limpa tudo.
 */
export function useImportAccountsFlow(onClose: () => void) {
    const preview = usePreviewOpencodeImport()
    const importing = useImportOpencodeAccounts()
    const [source, setSource] = useState<ImportSource>("file")
    const [text, setText] = useState("")
    const [fileName, setFileName] = useState<string | null>(null)
    const [errors, setErrors] = useState<ImportParseIssue[]>([])
    const [empty, setEmpty] = useState(false)
    const [entries, setEntries] = useState<ExportedCredential[]>([])
    const [items, setItems] = useState<OpencodeImportItemDto[] | null>(null)
    const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set())
    const [confirmed, setConfirmed] = useState(false)
    const [failure, setFailure] = useState<{ message: string; byId: Map<string, string> } | null>(null)

    const summary = useMemo(() => summarizeImport(items ?? [], removed), [items, removed])

    const resetAll = () => {
        setSource("file")
        setText("")
        setFileName(null)
        setErrors([])
        setEmpty(false)
        setEntries([])
        setItems(null)
        setRemoved(new Set())
        setConfirmed(false)
        setFailure(null)
        preview.reset()
        importing.reset()
    }

    const read = (raw: string) => {
        setEmpty(false)
        const parsed = parseExportJson(raw)
        if (!parsed.ok) return setErrors(parsed.errors)
        setErrors([])
        if (parsed.entries.length === 0) return setEmpty(true)
        preview.mutate(parsed.entries, {
            onSuccess: (result) => {
                setEntries(parsed.entries)
                setItems(result)
                setRemoved(new Set())
                setConfirmed(false)
                setFailure(null)
            },
            onError: (error) => setErrors([{ path: "", message: apiErrorMessage(error, "Não foi possível comparar as contas com o OpenCode") }]),
        })
    }

    const readFile = async (file: File) => {
        setFileName(file.name)
        if (!/\.json$/i.test(file.name) && file.type !== "application/json") return setErrors([{ path: "", message: "Envie um arquivo .json, como o gerado pelo Exportar" }])
        let content: string
        try {
            content = await file.text()
        } catch {
            return setErrors([{ path: "", message: "Não foi possível ler o arquivo" }])
        }
        setText(content)
        read(content)
    }

    const toggle = (key: number) =>
        setRemoved((current) => {
            const next = new Set(current)
            if (next.has(key)) next.delete(key)
            else next.add(key)
            return next
        })

    const submit = () => {
        const selected = entries.filter((_, index) => !removed.has(index))
        importing.mutate(selected, {
            onSuccess: (result) => {
                const message = importSuccessMessage(result)
                toast.success(message.title, { description: message.description })
                resetAll()
                onClose()
            },
            onError: (error) => {
                const partial = importFailureResult(error)
                setFailure({ message: apiErrorMessage(error, "Não foi possível importar as contas"), byId: new Map((partial?.failed ?? []).map((item) => [item.id, item.message])) })
            },
        })
    }

    return {
        step: items ? ("review" as const) : ("source" as const),
        source,
        setSource: (next: ImportSource) => {
            setSource(next)
            setErrors([])
            setEmpty(false)
        },
        text,
        setText: (next: string) => {
            setText(next)
            setErrors([])
            setEmpty(false)
        },
        fileName,
        errors,
        empty,
        items: items ?? [],
        removed,
        summary,
        confirmed,
        setConfirmed,
        failure,
        previewing: preview.isPending,
        importing: importing.isPending,
        read: () => read(text),
        readFile: (file: File) => void readFile(file),
        toggle,
        back: () => {
            setItems(null)
            setFailure(null)
            setConfirmed(false)
        },
        submit,
        reset: resetAll,
    }
}
