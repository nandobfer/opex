"use client"

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { apiErrorMessage } from "@/lib/api"
import { OPENCODE_RENEW_DEFERRED_MESSAGE } from "../constants"
import { useJsonImportSource } from "@/components/ui/json-import/useJsonImportSource"
import { isSelectable, parseExportJson, summarizeImport } from "../import-logic"
import type { ExportedCredential, OpencodeImportItemDto, OpencodeImportResultDto } from "../types"
import { importFailureResult, useImportOpencodeAccounts, usePreviewOpencodeImport } from "./useOpencodeAccountsTransfer"

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/**
 * Toast do sucesso: quantas contas foram gravadas (novas · atualizadas · renovadas). Com renovação que falhou ou ficou
 * adiada (plugin sem o RPC `refresh`), vira aviso: a importação deu certo, mas nem todas foram renovadas.
 */
export function importSuccessMessage(result: OpencodeImportResultDto): { kind: "success" | "warning"; title: string; description: string | undefined } {
    const saved = result.created + result.updated
    const notRenewed = result.renewFailed.length + result.renewDeferred
    if (notRenewed > 0) {
        const reason = result.renewFailed[0]?.message ?? OPENCODE_RENEW_DEFERRED_MESSAGE
        return {
            kind: "warning",
            title: `${plural(saved, "conta gravada", "contas gravadas")}; ${notRenewed === 1 ? "1 não foi renovada" : `${notRenewed} não foram renovadas`}`,
            description: `${reason} Veja na aba Contas.`,
        }
    }
    if (saved === 0) return { kind: "success", title: "Nenhuma conta mudou no OpenCode", description: "As contas do arquivo já estavam iguais." }
    const parts = [
        result.created ? plural(result.created, "nova", "novas") : null,
        result.updated ? plural(result.updated, "atualizada", "atualizadas") : null,
        result.renewed ? plural(result.renewed, "renovada", "renovadas") : null,
    ].filter(Boolean)
    return { kind: "success", title: `${plural(saved, "conta gravada", "contas gravadas")} no OpenCode`, description: parts.join(" · ") }
}

/**
 * Estado do Importar (OPE-237): origem (arquivo ou texto), leitura e validação do JSON, pré-visualização no servidor,
 * contas marcadas para importar (todas começam desmarcadas), "Renovar" (renovação na importação), confirmação e gravação. O JSON só vive neste estado: fechar limpa tudo.
 */
export function useImportAccountsFlow(onClose: () => void) {
    const preview = usePreviewOpencodeImport()
    const importing = useImportOpencodeAccounts()
    const [entries, setEntries] = useState<ExportedCredential[]>([])
    const [items, setItems] = useState<OpencodeImportItemDto[] | null>(null)
    const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
    const [renew, setRenewKeys] = useState<ReadonlySet<number>>(new Set())
    const [confirmed, setConfirmed] = useState(false)
    const [failure, setFailure] = useState<{ message: string; byId: Map<string, string> } | null>(null)

    const summary = useMemo(() => summarizeImport(items ?? [], selected), [items, selected])
    const renewing = useMemo(() => (items ?? []).filter((item) => item.renewable && selected.has(item.key) && renew.has(item.key) && isSelectable(item.status)).length, [items, selected, renew])

    // Geração da leitura (no `useJsonImportSource`): fechar, voltar ou ler de novo descarta a leitura de arquivo e a
    // pré-visualização em andamento (o `reset()` do TanStack Query não cancela os callbacks passados ao `mutate`).
    const input = useJsonImportSource({
        onRead: (raw, id) => {
            const parsed = parseExportJson(raw)
            if (!parsed.ok) return input.setErrors(parsed.errors)
            input.setErrors([])
            if (parsed.entries.length === 0) return input.setEmpty(true)
            preview.mutate(parsed.entries, {
                onSuccess: (result) => {
                    if (!input.isCurrent(id)) return
                    setEntries(parsed.entries)
                    setItems(result)
                    setSelected(new Set())
                    setRenewKeys(new Set())
                    setConfirmed(false)
                    setFailure(null)
                },
                onError: (error) => {
                    if (input.isCurrent(id)) input.setErrors([{ path: "", message: apiErrorMessage(error, "Não foi possível comparar as contas com o OpenCode") }])
                },
            })
        },
    })

    const resetAll = () => {
        input.reset()
        setEntries([])
        setItems(null)
        setSelected(new Set())
        setRenewKeys(new Set())
        setConfirmed(false)
        setFailure(null)
        preview.reset()
        importing.reset()
    }

    const selectableKeys = (items ?? []).filter((item) => isSelectable(item.status)).map((item) => item.key)
    const toggleIn = (key: number, on: boolean) => (current: ReadonlySet<number>) => {
        const next = new Set(current)
        if (on) next.add(key)
        else next.delete(key)
        return next
    }
    const toggleSelected = (key: number) => {
        if (!selectableKeys.includes(key)) return
        setSelected((current) => toggleIn(key, !current.has(key))(current))
    }
    /** Ligar "Renovar imediatamente" também marca a conta; desligar não a desmarca. */
    const setRenew = (key: number, on: boolean) => {
        if (!selectableKeys.includes(key)) return
        setRenewKeys(toggleIn(key, on))
        if (on) setSelected(toggleIn(key, true))
    }

    const submit = () => {
        const chosen = (items ?? []).filter((item) => selected.has(item.key) && isSelectable(item.status))
        const keys = new Set(chosen.map((item) => item.key))
        const payload = entries.filter((_, index) => keys.has(index))
        const renewIds = chosen.filter((item) => item.renewable && renew.has(item.key)).map((item) => item.id)
        importing.mutate({ entries: payload, renew: renewIds }, {
            onSuccess: (result) => {
                const message = importSuccessMessage(result)
                toast[message.kind](message.title, { description: message.description })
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
        source: input.source,
        setSource: input.setSource,
        text: input.text,
        setText: input.setText,
        fileName: input.fileName,
        errors: input.errors,
        empty: input.empty,
        items: items ?? [],
        selected,
        renew,
        renewing,
        summary,
        confirmed,
        setConfirmed,
        failure,
        previewing: preview.isPending,
        importing: importing.isPending,
        read: input.read,
        readFile: input.readFile,
        toggleSelected,
        setRenew,
        selectAll: () => setSelected(new Set(selectableKeys)),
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
