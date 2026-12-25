import { RunPage } from "@/features/prognostic-agent/components/run/RunPage"

/** `/agente-prognostico/analises/[id]`: uma análise do Agente Prognóstico (OPE-277). Ver aicontext/modules/prognostic-agent.md. */
export default async function AnalisePage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params
    return <RunPage id={id} />
}
