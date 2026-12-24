import { redirect } from "next/navigation"
import { EpicGraphPage } from "@/features/epics/components/graph/EpicGraphPage"
import { epicGraphPath } from "@/features/epics/constants"
import { withSearchParams } from "@/features/tasks/route-ref"
import { resolveTaskRoute } from "@/features/tasks/server/resolve-route"

type SearchParams = Record<string, string | string[] | undefined>

/** Grafo do épico pelo código da tarefa principal; o id redireciona para o código. */
export default async function EpicoPage({ params, searchParams }: { params: Promise<{ codigo: string }>; searchParams?: Promise<SearchParams> }) {
    const { codigo } = await params
    const route = await resolveTaskRoute(codigo, { pathFor: (code) => epicGraphPath({ code }) })
    if (route.kind === "redirect") redirect(withSearchParams(route.path, await searchParams))
    return <EpicGraphPage epicId={route.id} />
}
