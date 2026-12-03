import { FormPageSkeleton } from "@/components/form-page/FormPageSkeleton"
import { EDITOR_SECTIONS } from "../../editor-sections"

/** Carregamento da página Novo/Editar ambiente: o mesmo leiaute (cabeçalho, índice e cards das seções). */
export function EnvironmentEditorSkeleton() {
    return <FormPageSkeleton sections={EDITOR_SECTIONS.length} label="Carregando o ambiente" />
}
