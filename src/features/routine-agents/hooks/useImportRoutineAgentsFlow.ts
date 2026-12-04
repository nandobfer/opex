"use client"

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { apiErrorMessage } from "@/lib/api"
import { useJsonImportSource } from "@/components/ui/json-import/useJsonImportSource"
import { parseRoutineAgentsJson, summarizeRoutineImport, type RoutineAgentsFile, type RoutineImportItemDto, type RoutineImportResultDto } from "../transfer"
import { importErrorCode, importPartialResult, useImportRoutineAgents, usePreviewRoutineImport } from "./useRoutineAgentsTransfer"

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** Toast do sucesso: quantos agentes foram criados (o provisionamento de cada um já começou). */
export function importRoutineSuccessMessage(result: RoutineImportResultDto): string {
    return `${plural(result.created.length, "agente importado", "agentes importados")}: o provisionamento começou`
}

/**
 * Estado do Importar dos agentes rotineiros (OPE-257): origem (arquivo ou texto), leitura e validação do JSON na tela
 * (sem consultar o servidor), prévia no servidor, agentes marcados (todos começam desmarcados), confirmação e gravação.
 * O JSON só vive neste estado: fechar limpa tudo. Nomes que mudaram desde a leitura refazem a prévia sozinhos.
 */
export function useImportRoutineAgentsFlow({ onClose, onImported, onOpen }: { onClose: () => void; onImported?: (result: RoutineImportResultDto) => void; onOpen?: (id: string) => void }) {
    const preview = usePreviewRoutineImport()
    const importing = useImportRoutineAgents()
    const [file, setFile] = useState<RoutineAgentsFile | null>(null)
    const [items, setItems] = useState<RoutineImportItemDto[] | null>(null)
    const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
    const [confirmed, setConfirmed] = useState(false)
    const [failure, setFailure] = useState<string | null>(null)

    const summary = useMemo(() => summarizeRoutineImport(items ?? [], selected), [items, selected])

    /** Prévia do servidor; `keep` mantém a seleção (releitura depois de nomes que mudaram). */
    const runPreview = (next: RoutineAgentsFile, generation: number, keep = false) => {
        preview.mutate(next, {
            onSuccess: (result) => {
                if (!input.isCurrent(generation)) return
                setFile(next)
                setItems(result.items)
                if (!keep) setSelected(new Set())
                setConfirmed(false)
            },
            onError: (error) => {
                if (!input.isCurrent(generation)) return
                if (keep) return setFailure(apiErrorMessage(error, "Não foi possível comparar os agentes com o Opex"))
                input.setErrors([{ path: "", message: apiErrorMessage(error, "Não foi possível comparar os agentes com o Opex") }])
            },
        })
    }

    const input = useJsonImportSource({
        onRead: (raw, generation) => {
            const parsed = parseRoutineAgentsJson(raw)
            if (!parsed.ok) return input.setErrors(parsed.errors)
            input.setErrors([])
            if (parsed.file.agents.length === 0) return input.setEmpty(true)
            setFailure(null)
            runPreview(parsed.file, generation)
        },
    })

    const resetAll = () => {
        input.reset()
        setFile(null)
        setItems(null)
        setSelected(new Set())
        setConfirmed(false)
        setFailure(null)
        preview.reset()
        importing.reset()
    }

    const keys = (items ?? []).map((item) => item.key)
    const toggleSelected = (key: number) => {
        if (!keys.includes(key)) return
        setSelected((current) => {
            const next = new Set(current)
            if (next.has(key)) next.delete(key)
            else next.add(key)
            return next
        })
    }

    const submit = () => {
        if (!file || !items) return
        const chosen = items.filter((item) => selected.has(item.key)).sort((a, b) => a.key - b.key)
        const body = { total: file.agents.length, exportedAt: file.exportedAt ?? null, items: chosen.map((item) => ({ key: item.key, name: item.finalName, agent: file.agents[item.key]! })) }
        importing.mutate(body, {
            onSuccess: (result) => {
                const only = result.created.length === 1 ? result.created[0] : undefined
                toast.success(importRoutineSuccessMessage(result), only && onOpen ? { action: { label: "Abrir", onClick: () => onOpen(only.id) } } : undefined)
                onImported?.(result)
                resetAll()
                onClose()
            },
            onError: (error) => {
                const code = importErrorCode(error)
                const partial = importPartialResult(error)
                if (partial) onImported?.(partial)
                setFailure(apiErrorMessage(error, "Não foi possível importar os agentes"))
                // Nomes que mudaram (ou criados pela metade): a prévia é refeita com o arquivo lido.
                if (code === "ROUTINE_IMPORT_NAMES_CHANGED" || partial) runPreview(file, input.nextGeneration(), code === "ROUTINE_IMPORT_NAMES_CHANGED")
            },
        })
    }

    return {
        step: items ? ("review" as const) : ("source" as const),
        source: input.source,
        setSource: input.setSource,
        text: input.text,
        setText: input.setText,
        fileName: input.fileName,
        errors: input.errors,
        empty: input.empty,
        items: items ?? [],
        selected,
        summary,
        confirmed,
        setConfirmed,
        failure,
        previewing: preview.isPending,
        importing: importing.isPending,
        read: input.read,
        readFile: input.readFile,
        toggleSelected,
        selectAll: () => setSelected(new Set(keys)),
        clearSelection: () => setSelected(new Set()),
        back: () => {
            input.nextGeneration()
            setItems(null)
            setFailure(null)
            setConfirmed(false)
        },
        submit,
        reset: resetAll,
    }
}
