"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { usePersistentState } from "@/hooks/usePersistentState"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { EPIC_ERROR } from "../constants"
import { activeOperations, applyDraft, createdKeys, draftImpact, epicGraphDraftKey, graphDraftSchema, hasStructuralChange, pushOperation, rebaseDraft, redo, savedPositions, startDraft, toSaveInput, undo, type DraftOperation, type GraphDraft } from "../graph/draft"
import type { Point } from "../graph/layout"
import type { EpicGraphDto } from "../graph/types"
import type { SaveStructureInput } from "../schemas"
import type { EpicOperationDto } from "../types"
import { epicGraphKey } from "./useEpicGraph"
import { epicOperationKey, refreshEpics } from "./useEpics"
import { useEpicOperation, useEpicOperationMutations } from "./useEpicOperation"
import { nodeUrlRef, replaceSelectedRef } from "./useGraphSelection"

const SCHEMA = graphDraftSchema.nullable()
const NONE: readonly DraftOperation[] = []

/** `unknown`: o envio ficou sem resposta; enviar de novo usa a mesma chave e não duplica nada. */
export type DraftPhase = "off" | "editing" | "saving" | "failed" | "unknown"

/** Recusado antes de começar (4xx): nada foi gravado. Sem resposta ou 5xx, não dá para saber. */
const refused = (error: unknown) => {
    const status = (error as { response?: { status?: number } } | null)?.response?.status
    return status !== undefined && status >= 400 && status < 500
}

/** Rascunho da edição estrutural: fica no navegador até salvar e é reaplicado sobre cada leitura nova do grafo. */
export function useEpicStructureDraft(graph: EpicGraphDto, onSaved: (positions: Record<string, Point>) => void) {
    const queryClient = useQueryClient()
    const epicId = graph.epic.id
    const { value: draft, setValue: setDraft } = usePersistentState<GraphDraft | null>(epicGraphDraftKey(epicId), SCHEMA, null)
    const [error, setError] = useState<string | null>(null)
    const operations = useMemo(() => (draft ? activeOperations(draft) : NONE), [draft])
    const result = useMemo(() => (draft ? applyDraft(graph, operations) : null), [draft, graph, operations])
    const impact = useMemo(() => (result ? draftImpact(graph, result, operations) : null), [graph, result, operations])

    const operation = useEpicOperation(draft?.operationKey ?? null)
    const { resume } = useEpicOperationMutations()
    const send = useMutation({
        mutationFn: async (input: SaveStructureInput) => unwrapApi((await api.put<ApiResponse<EpicOperationDto>>(`/epics/${epicId}/structure`, input)).data),
        onSuccess: (saved) => queryClient.setQueryData(epicOperationKey(saved.key), saved),
        onError: (failure) => {
            setError(apiErrorMessage(failure, "Não foi possível salvar a estrutura"))
            if (refused(failure)) setDraft((current) => (current ? { ...current, operationKey: null } : current))
            else void queryClient.invalidateQueries({ queryKey: epicOperationKey(draft?.operationKey ?? "") })
            if (apiErrorCode(failure) === EPIC_ERROR.structureChanged) void queryClient.invalidateQueries({ queryKey: epicGraphKey(epicId) })
        },
    })

    const data = draft?.operationKey ? operation.data : undefined
    const phase: DraftPhase = !draft ? "off" : !draft.operationKey ? "editing" : send.isPending || resume.isPending || data?.running || data?.status === "done" ? "saving" : data ? "failed" : operation.isError ? "unknown" : "saving"

    const finished = useRef<string | null>(null)
    useEffect(() => {
        if (data?.status !== "done" || finished.current === data.key) return
        finished.current = data.key
        onSaved(savedPositions(result?.positions ?? {}, data.items))
        // O rascunho sai junto com a chegada do grafo novo, para a estrutura antiga não reaparecer no meio.
        const finish = () => {
            const nodes = new Map(queryClient.getQueryData<EpicGraphDto>(epicGraphKey(epicId))?.nodes.map((node) => [node.key, node]))
            replaceSelectedRef(new Map([...createdKeys(data.items)].map(([provisional, key]) => [provisional, nodes.has(key) ? nodeUrlRef(nodes.get(key)!) : key])))
            setDraft(null)
            refreshEpics(queryClient)
            toast.success("Estrutura salva")
        }
        // Depois do aviso da consulta: o painel da tarefa nova só troca de nó quando o definitivo já está na tela.
        void queryClient.invalidateQueries({ queryKey: epicGraphKey(epicId) }).finally(() => setTimeout(finish))
    }, [data, result, onSaved, queryClient, epicId, setDraft])

    const change = useCallback((run: (current: GraphDraft) => GraphDraft) => setDraft((current) => (current && !current.operationKey ? run(current) : current)), [setDraft])
    const revision = graph.structureRevision
    const start = useCallback(() => {
        setError(null)
        setDraft((current) => current ?? startDraft(revision))
    }, [setDraft, revision])
    /** Também abre o rascunho quando a mudança vem de fora da edição (menu do nó). */
    const push = useCallback(
        (next: DraftOperation) => {
            setError(null)
            setDraft((current) => (current?.operationKey ? current : pushOperation(current ?? startDraft(revision), next)))
        },
        [setDraft, revision],
    )

    const save = () => {
        if (!draft || !result || send.isPending) return
        const key = draft.operationKey ?? crypto.randomUUID()
        setError(null)
        setDraft({ ...draft, operationKey: key })
        send.mutate(toSaveInput(graph, result, operations, draft.revision, key))
    }

    return {
        phase,
        editing: phase === "editing",
        result,
        impact,
        error,
        /** Etapas do envio, para mostrar o que ficou pendente. */
        operation: data ?? null,
        count: operations.length,
        canUndo: phase === "editing" && operations.length > 0,
        canRedo: phase === "editing" && Boolean(draft && draft.cursor < draft.operations.length),
        canSave: phase === "editing" && Boolean(impact && hasStructuralChange(impact)),
        /** Só posições mudaram: ficam no navegador, sem passar pelo servidor. */
        onlyPositions: phase === "editing" && Boolean(impact && !hasStructuralChange(impact) && Object.keys(result?.positions ?? {}).length),
        keepPositions: () => {
            onSaved(result?.positions ?? {})
            setError(null)
            setDraft(null)
            toast.success("Posições guardadas neste navegador")
        },
        /** O épico mudou depois da última conferência do rascunho. */
        stale: phase === "editing" && draft?.revision !== revision,
        start,
        push,
        undo: useCallback(() => change(undo), [change]),
        redo: useCallback(() => change(redo), [change]),
        acceptRevision: () => {
            setError(null)
            change((current) => ({ ...current, revision }))
        },
        discard: () => {
            setError(null)
            setDraft(null)
        },
        save,
        retry: () => draft?.operationKey && (phase === "unknown" ? save() : resume.mutate(draft.operationKey)),
        backToEditing: () => {
            setError(null)
            replaceSelectedRef(createdKeys((data?.items ?? []).filter((item) => item.status === "done")))
            setDraft((current) => (current ? rebaseDraft(current, data?.items ?? [], revision) : current))
            void queryClient.invalidateQueries({ queryKey: epicGraphKey(epicId) })
        },
    }
}

export type EpicStructureDraft = ReturnType<typeof useEpicStructureDraft>
