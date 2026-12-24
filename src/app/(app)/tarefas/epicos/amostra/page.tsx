import { notFound } from "next/navigation"
import { EpicGraphSamplePage } from "@/features/epics/components/graph/EpicGraphSamplePage"
import { isPreviewInstance } from "@/lib/instance"

export const dynamic = "force-dynamic"

/** Amostra do grafo, só no desenvolvimento e na prévia. */
export default function AmostraPage() {
    if (process.env.NODE_ENV === "production" && !isPreviewInstance()) notFound()
    return <EpicGraphSamplePage />
}
