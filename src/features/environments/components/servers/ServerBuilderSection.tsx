"use client"

import { FORM_SECTION_CLASS } from "@/components/form-page/FormSection"
import { serverSectionAnchor } from "../../server-editor-sections"
import { BuilderCard } from "../builder/BuilderCard"

/**
 * Builder do buildx do servidor (OPE-186; por servidor desde a OPE-242): o mesmo card de `/ambientes`, fora do formulário
 * (tem diálogos próprios). No Servidor do Opex, `serverId` vazio (o atalho de sempre).
 */
export function ServerBuilderSection({ serverId = null }: { serverId?: string | null }) {
    return (
        <section id={serverSectionAnchor("builder")} aria-label="Builder do servidor" className={FORM_SECTION_CLASS}>
            <BuilderCard serverId={serverId} />
        </section>
    )
}
