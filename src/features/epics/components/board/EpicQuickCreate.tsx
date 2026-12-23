"use client"

import { useRef, useState, type FormEvent } from "react"
import { Loader2, Plus } from "lucide-react"
import { Input } from "@/components/ui/input"
import { useCreateTask } from "@/features/tasks/hooks/useTasks"
import type { EpicSummaryDto } from "../../types"

/** Criação rápida de uma tarefa do épico, direto na coluna dele: título e Enter. */
export function EpicQuickCreate({ epic, columnKey }: { epic: EpicSummaryDto; columnKey: string }) {
    const [title, setTitle] = useState("")
    const create = useCreateTask()
    const input = useRef<HTMLInputElement>(null)

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        const value = title.trim()
        if (!value || create.isPending) return
        try {
            await create.mutateAsync({ title: value, projectId: epic.projectId, columnId: columnKey, epicId: epic.id })
            setTitle("")
            input.current?.focus()
        } catch {
            // Toast já mostrado; o título fica no campo para tentar de novo.
        }
    }

    return (
        <form onSubmit={submit} className="relative mb-2 shrink-0">
            {create.isPending ? <Loader2 className="absolute left-2 top-2 h-4 w-4 animate-spin text-muted-foreground" aria-hidden /> : <Plus className="absolute left-2 top-2 h-4 w-4 text-muted-foreground" aria-hidden />}
            <Input
                ref={input}
                value={title}
                maxLength={200}
                onChange={(event) => setTitle(event.target.value)}
                readOnly={create.isPending}
                aria-busy={create.isPending}
                placeholder="Nova tarefa do épico"
                aria-label={`Nova tarefa do épico ${epic.code}`}
                className="h-8 bg-transparent pl-8 text-xs"
            />
        </form>
    )
}
