import { TaskCreatePage } from "@/features/tasks/components/TaskCreatePage"

/** `?epico=<id>`: abre com o épico escolhido. */
export default async function NovaTarefaPage({ searchParams }: { searchParams: Promise<{ epico?: string | string[] }> }) {
    const { epico } = await searchParams
    return <TaskCreatePage epicId={typeof epico === "string" && /^[a-f0-9]{24}$/i.test(epico) ? epico : null} />
}
