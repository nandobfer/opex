"use client"

import { useWatch } from "react-hook-form"
import { TriangleAlert } from "lucide-react"
import { FormSection } from "@/components/form-page/FormSection"
import { PanelMessage } from "@/components/metrics/PanelMessage"
import { FORM_GRID } from "@/components/ui/form-grid"
import { OPEX_PROJECT } from "../../constants"
import type { ProjectEditor } from "../../hooks/useProjectEditor"
import { projectSectionAnchor } from "../../project-editor"
import type { ObservabilityProjectDetailDto, ObservabilitySourcesDto } from "../../types"
import { errorAt } from "./errors"
import { PickerField } from "./PickerField"
import { RetryButton } from "./RetryButton"

interface SourcesSectionProps {
    editor: ProjectEditor
    detail: ObservabilityProjectDetailDto | null
    sources: ObservabilitySourcesDto | undefined
    loading: boolean
    /** A lista inteira falhou (rede, sessão). */
    error: string | null
    onRetry: () => void
}

/** Site, ambiente e repositório. Todos opcionais: a falta de cada um diz o que o painel deixa de mostrar. */
export function SourcesSection({ editor, detail, sources, loading, error, onRetry }: SourcesSectionProps) {
    const { form, project, suggested, setField } = editor
    const { errors } = form.formState
    const [websiteId, environmentId, repository] = useWatch({ control: form.control, name: ["websiteId", "environmentId", "repository"] })
    const websites = sources?.websites
    const pickEnvironment = (id: string) => {
        setField("environmentId", id)
        const known = sources?.environments.find((environment) => environment.id === id)?.repository
        if (known && (!repository || suggested.has("repository"))) setField("repository", known)
    }
    const siteHint = websiteId ? undefined : detail?.websiteHint ? `O Opex ainda procura ${detail.websiteHint} no Umami.` : "Sem site, o painel fica sem visitas e eventos."
    return (
        <FormSection id={projectSectionAnchor("fontes")} title="Fontes" description="De onde vêm as visitas, as versões e as entregas. Todas são opcionais.">
            {error && (
                <PanelMessage icon={TriangleAlert} tone="warning" title="Não foi possível listar as opções" description={error}>
                    <RetryButton onClick={onRetry} />
                </PanelMessage>
            )}
            {websites?.state === "unavailable" && (
                <PanelMessage icon={TriangleAlert} tone="warning" title="O Umami não respondeu" description={`${websites.message ?? ""} O site escolhido continua salvo.`.trim()}>
                    <RetryButton onClick={onRetry} />
                </PanelMessage>
            )}
            <div className={FORM_GRID}>
                <PickerField
                    label="Site no Umami"
                    placeholder="Nenhum site"
                    emptyText="Nenhum site no Umami"
                    value={websiteId}
                    valueLabel={detail?.website?.id === websiteId ? detail?.website?.domain : null}
                    options={(websites?.items ?? []).map(({ id, name, domain }) => ({ value: id, label: domain, description: name }))}
                    onPick={(id) => setField("websiteId", id)}
                    onClear={() => setField("websiteId", null)}
                    suggested={suggested.has("websiteId")}
                    loading={loading}
                    hint={siteHint}
                    error={errorAt(errors, "websiteId")}
                />
                <PickerField
                    label="Ambiente no Opex"
                    placeholder="Nenhum ambiente"
                    emptyText="Nenhum ambiente cadastrado"
                    value={environmentId}
                    valueLabel={detail?.environment?.id === environmentId ? detail?.environment?.name : null}
                    options={(sources?.environments ?? []).map(({ id, name, slug }) => ({ value: id, label: name, description: slug }))}
                    onPick={pickEnvironment}
                    onClear={() => setField("environmentId", null)}
                    suggested={suggested.has("environmentId")}
                    loading={loading}
                    hint={project === OPEX_PROJECT ? "As versões do Opex vêm da própria telemetria." : environmentId ? (detail && detail.environment?.id !== environmentId ? "Entram a versão no ar e os próximos deploys. As versões anteriores ficam como estão." : undefined) : "Sem ambiente, as medições ficam sem versão."}
                    error={errorAt(errors, "environmentId")}
                />
                <PickerField
                    label="Repositório no GitHub"
                    placeholder="Nenhum repositório"
                    emptyText="Nenhum repositório conhecido"
                    value={repository}
                    options={(sources?.repositories ?? []).map((value) => ({ value, label: value }))}
                    onPick={(value) => setField("repository", value)}
                    onClear={() => setField("repository", null)}
                    suggested={suggested.has("repository")}
                    loading={loading}
                    hint={repository ? undefined : "Sem repositório, não dá para saber o que cada versão trouxe."}
                    error={errorAt(errors, "repository")}
                />
            </div>
        </FormSection>
    )
}
