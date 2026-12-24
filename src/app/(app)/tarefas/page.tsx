import { TasksPage } from "@/features/tasks/components/TasksPage"

/** `?visao=epicos` abre direto na galeria de épicos (volta do grafo). */
export default async function TarefasPage({ searchParams }: { searchParams?: Promise<{ visao?: string | string[] }> }) {
    const { visao } = (await searchParams) ?? {}
    return <TasksPage initialView={visao === "epicos" ? "epics" : undefined} />
}
