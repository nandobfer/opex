"use client"

import type { MouseEvent } from "react"
import { usePathname } from "next/navigation"
import { ItemNameLink } from "@/components/list/ItemNameLink"
import { useLocationSearch } from "@/hooks/useUrlFilters"
import { taskPath } from "@/features/tasks/constants"
import { DETAIL_PARAM, RETURN_PARAM } from "../constants"

const withParam = (search: string, key: string, value: string) => {
    const params = new URLSearchParams(search)
    params.set(key, value)
    return `?${params}`
}

/** Nome da operação: abre o detalhe na própria página. Ctrl/Cmd + clique abre em outra aba. */
export function OperationLink({ operation, label, onOpen }: { operation: string; label: string; onOpen: (operation: string) => void }) {
    const search = useLocationSearch()
    const open = (event: MouseEvent<HTMLElement>) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || !(event.target as HTMLElement).closest("a")) return
        event.preventDefault()
        onOpen(operation)
    }
    return (
        <span onClickCapture={open} className="inline-flex min-w-0">
            <ItemNameLink href={withParam(search, DETAIL_PARAM, operation)}>{label}</ItemNameLink>
        </span>
    )
}

/** Tarefa da entrega, com o caminho de volta para esta tela e os filtros atuais. */
export function DeliveryLink({ code, title }: { code: string; title: string }) {
    const search = useLocationSearch()
    // `usePathname` já vem sem o subcaminho público, que o Link acrescenta sozinho.
    const back = `${usePathname()}${search}`
    return (
        <ItemNameLink href={`${taskPath({ code })}?${new URLSearchParams({ [RETURN_PARAM]: back })}`} className="whitespace-normal">
            <span className="font-mono text-xs text-primary">{code}</span> {title}
        </ItemNameLink>
    )
}
