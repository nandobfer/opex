"use client"

import { TriangleAlert } from "lucide-react"
import { FormSection } from "@/components/form-page/FormSection"
import { PanelMessage } from "@/components/metrics/PanelMessage"
import { FORM_GRID } from "@/components/ui/form-grid"
import { Input } from "@/components/ui/input"
import type { ProjectEditor } from "../../hooks/useProjectEditor"
import { projectSectionAnchor } from "../../project-editor"
import type { ObservabilitySourcesDto } from "../../types"
import { errorAt } from "./errors"
import { EditorField, PickerField } from "./PickerField"
import { RetryButton } from "./RetryButton"

const targetState = (up: boolean | null) => (up === null ? "Última leitura conhecida" : up ? "Respondendo" : "Sem resposta na última coleta")

export function IdentitySection({ editor, creating, sources, onRetry }: { editor: ProjectEditor; creating: boolean; sources: ObservabilitySourcesDto | undefined; onRetry: () => void }) {
    const { form, project, suggested } = editor
    const { errors } = form.formState
    const name = form.register("name", { onChange: editor.ownName })
    const targets = sources?.targets
    return (
        <FormSection id={projectSectionAnchor("projeto")} title="Projeto" description="O alvo é o identificador do projeto no Prometheus e não muda depois de cadastrado.">
            {creating && targets?.state === "unavailable" && (
                <PanelMessage icon={TriangleAlert} tone="warning" title="O Prometheus não respondeu" description={`${targets.message ?? ""} A lista mostra os últimos alvos vistos.`.trim()}>
                    <RetryButton onClick={onRetry} />
                </PanelMessage>
            )}
            <div className={FORM_GRID}>
                {creating ? (
                    <PickerField
                        label="Alvo do Prometheus"
                        placeholder="Escolha o alvo"
                        emptyText="Todos os alvos já estão cadastrados"
                        value={project}
                        options={(targets?.items ?? []).filter(({ registered }) => !registered).map(({ project: value, up }) => ({ value, label: value, description: targetState(up) }))}
                        onPick={editor.pickTarget}
                        error={errorAt(errors, "project")}
                        hint="Só aparecem projetos que o Prometheus já coleta."
                    />
                ) : (
                    <EditorField label="Alvo do Prometheus" htmlFor="project-target">
                        <Input id="project-target" value={project} readOnly disabled className="font-mono" />
                    </EditorField>
                )}
                <EditorField label="Nome" htmlFor="project-name" suggested={suggested.has("name")} error={errorAt(errors, "name")}>
                    <Input id="project-name" autoComplete="off" placeholder="Como o projeto aparece no Opex" aria-invalid={Boolean(errors.name)} {...name} />
                </EditorField>
            </div>
        </FormSection>
    )
}
