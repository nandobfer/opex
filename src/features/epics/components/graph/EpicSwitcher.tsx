"use client"

import { useRouter } from "next/navigation"
import { ChevronsUpDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SearchPicker } from "@/components/ui/search-picker"
import { epicGraphPath } from "../../constants"
import type { EpicSummaryDto } from "../../types"
import { EpicBadge } from "../EpicBadge"
import { useEpics } from "../EpicsProvider"

const SEARCH_KEYS = ["code", "title"]
const activeFirst = (epics: readonly EpicSummaryDto[]) => [...epics].sort((a, b) => Number(b.status === "active") - Number(a.status === "active"))

/** Vai direto ao grafo de outro épico, inclusive os concluídos. */
export function EpicSwitcher({ epicId }: { epicId: string }) {
    const router = useRouter()
    const others = useEpics().epics.filter((epic) => epic.id !== epicId)
    if (!others.length) return null
    return (
        <SearchPicker
            trigger={
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Trocar de épico" title="Trocar de épico">
                    <ChevronsUpDown className="h-4 w-4" aria-hidden />
                </Button>
            }
            items={others}
            getKey={(epic) => epic.id}
            searchKeys={SEARCH_KEYS}
            orderItems={activeFirst}
            renderItem={(epic) => <EpicBadge epic={epic} long className="border-none bg-transparent px-0 text-xs" />}
            onPick={(epic) => router.push(epicGraphPath(epic))}
            placeholder="Código ou nome"
            searchLabel="Buscar épico"
            listLabel="Épicos"
            emptyText="Nenhum outro épico"
            emptySearchText="Nenhum épico encontrado"
            contentClassName="w-80"
        />
    )
}
