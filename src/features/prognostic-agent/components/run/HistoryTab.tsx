"use client"

import { useMemo } from "react"
import { History } from "lucide-react"
import { InfiniteListView } from "@/components/list/InfiniteListView"
import { useRunPages } from "../../hooks/usePrognostic"
import type { RunDetailDto } from "../../types"
import { RunList } from "../page/RunList"

const noFilters = () => undefined

/** As outras análises do mesmo épico. */
export function HistoryTab({ run }: { run: RunDetailDto }) {
    const params = useMemo(() => ({ epicId: run.epic.id }), [run.epic.id])
    const query = useRunPages(params)
    const pages = query.data?.pages ?? []
    const items = pages.flatMap((page) => page.items)
    return (
        <InfiniteListView
            query={query}
            count={items.length}
            total={pages[0]?.total ?? 0}
            filtering={false}
            onClearFilters={noFilters}
            labels={{ loading: "Carregando o histórico", error: "Não foi possível carregar o histórico", filteredTitle: "", filteredDescription: "", loadingMore: "Carregando mais análises…" }}
            empty={{ icon: History, title: "Sem histórico", description: "As análises deste épico aparecem aqui." }}
        >
            <RunList items={items} currentId={run.id} />
        </InfiniteListView>
    )
}
