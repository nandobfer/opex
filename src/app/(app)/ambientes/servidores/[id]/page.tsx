import { ServerEditorPage } from "@/features/environments/components/servers/ServerEditorPage"

/** `/ambientes/servidores/[id]`: editar um servidor dos ambientes (OPE-241). Ver aicontext/modules/environments.md. */
export default async function ServidorPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params
    return <ServerEditorPage id={id} />
}
