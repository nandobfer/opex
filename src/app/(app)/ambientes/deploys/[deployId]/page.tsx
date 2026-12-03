import { redirect } from "next/navigation"
import { deployPath } from "@/features/environments/constants"

export const dynamic = "force-dynamic"

/**
 * `/ambientes/deploys/[deployId]` (OPE-208) virou o modal do deploy em `/ambientes` (OPE-247): links antigos redirecionam
 * para `/ambientes?deploy=<id>`, que abre o modal. Ver aicontext/modules/environments.md.
 */
export default async function DeployPage({ params }: { params: Promise<{ deployId: string }> }) {
    const { deployId } = await params
    redirect(deployPath(deployId))
}
