"use client"

import { useRouter } from "next/navigation"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { AlertTriangle, Archive, CheckCircle2, ClipboardCheck, Gauge, Loader2, Plug, Tag, X, type LucideIcon } from "lucide-react"
import { ChangedElsewhereActions, FormNotice } from "@/components/form-page/FormNotice"
import { FormPageHeader } from "@/components/form-page/FormPageHeader"
import { FORM_PAGE_GRID, FORM_PAGE_SECTIONS } from "@/components/form-page/form-page-layout"
import { FormSectionNav, scrollToSection } from "@/components/form-page/FormSectionNav"
import { FormStatusText } from "@/components/form-page/FormStatusText"
import { useUnsavedChangesGuard } from "@/components/form-page/useUnsavedChangesGuard"
import { Button } from "@/components/ui/button"
import { FormFooter } from "@/components/ui/form-footer"
import { apiErrorMessage } from "@/lib/api"
import { OBSERVABILITY_PATH, observabilityProjectPath } from "../../constants"
import { formatMoment } from "../../format"
import type { useObservabilitySources } from "../../hooks/useObservabilityProjects"
import { useProjectChecks } from "../../hooks/useProjectChecks"
import { useProjectEditor } from "../../hooks/useProjectEditor"
import { PROJECT_SECTION_LABELS, PROJECT_SECTIONS, projectEditorStatus, projectSectionAnchor, projectSections, type ProjectSection } from "../../project-editor"
import type { ObservabilityProjectDetailDto } from "../../types"
import { CheckSection } from "./CheckSection"
import { IdentitySection } from "./IdentitySection"
import { MetricsSection } from "./MetricsSection"
import { SourcesSection } from "./SourcesSection"

const FORM_ID = "project-editor"
const CloseNotice = ({ onClose }: { onClose: () => void }) => (
    <Button type="button" variant="ghost" size="icon" aria-label="Fechar o aviso" onClick={onClose}>
        <X className="h-4 w-4" aria-hidden />
    </Button>
)
const SECTION_ICONS: Record<ProjectSection, LucideIcon> = { projeto: Tag, fontes: Plug, metricas: Gauge, conferencia: ClipboardCheck }
const VIA: Record<ObservabilityProjectDetailDto["updatedBy"]["via"], string> = { screen: "pela tela", agent: "por um agente", token: "por um token de sistema", migration: "na migração do cadastro" }

const lastChange = ({ updatedAt, updatedBy: { name, via } }: ObservabilityProjectDetailDto) => (via === "migration" ? `Cadastrado ${VIA[via]}, em ${formatMoment(updatedAt)}.` : `Última alteração em ${formatMoment(updatedAt)}, por ${name}, ${VIA[via]}.`)

interface ProjectEditorFormProps {
    detail: ObservabilityProjectDetailDto | null
    sources: ReturnType<typeof useObservabilitySources>
    /** Alvo já escolhido na lista. */
    target: string | null
}

/** Formulário Novo/Editar projeto (OPE-283), no kit do editor de servidor: índice, seções, aviso de mudança e guarda de saída. */
export function ProjectEditorForm({ detail, sources, target }: ProjectEditorFormProps) {
    const router = useRouter()
    const reduced = useReducedMotion()
    const editor = useProjectEditor({ detail, sources: sources.data, target })
    const checks = useProjectChecks(editor)
    const { dirtyFields, errors } = editor.form.formState
    const dirty = projectSections(dirtyFields)
    const withErrors = projectSections(errors)
    const { saving } = editor
    const { guard, dialog } = useUnsavedChangesGuard(dirty.length > 0 && !saving)
    const back = detail ? observabilityProjectPath(detail.id) : OBSERVABILITY_PATH
    const goTo = (section: ProjectSection) => scrollToSection(projectSectionAnchor(section), { smooth: !reduced, focusInvalid: true })
    const retrySources = () => void sources.refetch()
    const actions = (
        <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => guard(() => router.push(back))}>
                Cancelar
            </Button>
            <Button type="submit" form={FORM_ID} disabled={saving}>
                {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}
                {detail ? "Salvar" : "Cadastrar projeto"}
            </Button>
        </>
    )
    const navItems = PROJECT_SECTIONS.map((section) => ({ id: projectSectionAnchor(section), label: PROJECT_SECTION_LABELS[section], icon: SECTION_ICONS[section], dirty: (dirty as ProjectSection[]).includes(section), error: (withErrors as ProjectSection[]).includes(section) }))
    return (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-6">
            <FormPageHeader
                backHref={back}
                backLabel={detail ? detail.name : "Observabilidade"}
                title={detail ? `Editar ${detail.name}` : "Novo projeto"}
                description={detail ? lastChange(detail) : "Escolha o alvo: o Opex sugere o resto e você revisa."}
                status={<FormStatusText status={projectEditorStatus({ dirty, errors: withErrors, creating: !detail })} onGoTo={goTo} />}
                actions={actions}
            />
            <AnimatePresence initial={false}>
                {editor.changedElsewhere && (
                    <FormNotice key="elsewhere" tone="warning" icon={AlertTriangle} actions={<ChangedElsewhereActions onReload={editor.reload} onKeep={editor.keepEditing} />}>
                        Este projeto foi alterado em outro lugar enquanto você editava.
                    </FormNotice>
                )}
                {editor.conflicts.length > 0 && !editor.changedElsewhere && (
                    <FormNotice key="conflicts" tone="warning" icon={AlertTriangle} actions={<CloseNotice onClose={editor.dismissConflicts} />}>
                        {editor.conflicts.join(", ")} também mudou em outro lugar. Ao salvar, vale o que está nesta tela.
                    </FormNotice>
                )}
                {detail?.archivedAt && (
                    <FormNotice key="archived" tone="warning" icon={Archive}>
                        Projeto arquivado: as mudanças só têm efeito depois de restaurar.
                    </FormNotice>
                )}
                {editor.savedAt !== null && !editor.changedElsewhere && (
                    <FormNotice
                        key={`saved-${editor.savedAt}`}
                        tone="success"
                        icon={CheckCircle2}
                        actions={<CloseNotice onClose={editor.dismissSaved} />}
                    >
                        Salvo. A próxima leitura do painel já usa este cadastro.
                    </FormNotice>
                )}
            </AnimatePresence>
            <div className={FORM_PAGE_GRID}>
                <FormSectionNav items={navItems} label="Seções do projeto" />
                <div className={FORM_PAGE_SECTIONS}>
                    <form id={FORM_ID} noValidate className={FORM_PAGE_SECTIONS} onSubmit={(event) => void editor.submit(event)}>
                        <IdentitySection editor={editor} creating={!detail} sources={sources.data} onRetry={retrySources} />
                        <SourcesSection editor={editor} detail={detail} sources={sources.data} loading={sources.isPending} error={sources.isError && !sources.data ? apiErrorMessage(sources.error, "Tente novamente.") : null} onRetry={retrySources} />
                        <MetricsSection editor={editor} detail={detail} check={checks.prometheus} />
                    </form>
                    <CheckSection checks={checks} project={editor.project} groups={editor.groups} />
                    <FormFooter>{actions}</FormFooter>
                </div>
            </div>
            {dialog}
        </motion.div>
    )
}
