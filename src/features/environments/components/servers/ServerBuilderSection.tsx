"use client"

import { FORM_SECTION_CLASS } from "@/components/form-page/FormSection"
import { serverSectionAnchor } from "../../server-editor-sections"
import { BuilderCard } from "../builder/BuilderCard"

/** Builder do buildx do Servidor do Opex (OPE-186): o mesmo card de `/ambientes`, fora do formulário (tem diálogos próprios). */
export function ServerBuilderSection() {
    return (
        <section id={serverSectionAnchor("builder")} aria-label="Builder do servidor" className={FORM_SECTION_CLASS}>
            <BuilderCard />
        </section>
    )
}
