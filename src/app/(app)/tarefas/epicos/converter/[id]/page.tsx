import { notFound } from "next/navigation"
import { EpicConvertPage } from "@/features/epics/components/wizard/EpicConvertPage"

/** Conversão de uma tarefa existente em épico (`id`: o da tarefa). */
export default async function ConverterEpicoPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params
    if (!/^[a-f0-9]{24}$/i.test(id)) notFound()
    return <EpicConvertPage taskId={id} />
}
