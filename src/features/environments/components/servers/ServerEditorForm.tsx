"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { AlertTriangle, CheckCircle2, FolderTree, Hammer, KeyRound, Loader2, Network, PlugZap, ShieldAlert, Tag, X, type LucideIcon } from "lucide-react"
import { ChangedElsewhereActions, FormNotice } from "@/components/form-page/FormNotice"
import { FormPageHeader } from "@/components/form-page/FormPageHeader"
import { FORM_PAGE_GRID, FORM_PAGE_SECTIONS } from "@/components/form-page/form-page-layout"
import { FormSectionNav, scrollToSection } from "@/components/form-page/FormSectionNav"
import { FormStatusText } from "@/components/form-page/FormStatusText"
import { useUnsavedChangesGuard } from "@/components/form-page/useUnsavedChangesGuard"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FormFooter } from "@/components/ui/form-footer"
import { ENVIRONMENT_SERVERS_PATH } from "../../constants"
import { useServerEditor } from "../../hooks/useServerEditor"
import { SERVER_FORM_SECTIONS, SERVER_SECTION_LABELS, serverDirtySections, serverEditorStatus, serverErrorSections, serverSectionAnchor, type ServerEditorSection } from "../../server-editor-sections"
import { READINESS_LABELS, READINESS_VARIANTS } from "../../server-view"
import type { EnvironmentServerDto } from "../../types"
import { ServerAuthSection } from "./ServerAuthSection"
import { ServerBuilderSection } from "./ServerBuilderSection"
import { ServerConnectionSection } from "./ServerConnectionSection"
import { ServerIdentitySection } from "./ServerIdentitySection"
import { ServerSettingsSection } from "./ServerSettingsSection"

const SECTION_ICONS: Record<ServerEditorSection, LucideIcon> = { identificacao: Tag, conexao: Network, autenticacao: KeyRound, pastas: FolderTree, builder: Hammer }

/** Aviso do servidor que não está pronto (sem chave, sem identidade confiada ou com a identidade mudada), com o atalho para a seção. */
function ReadinessNotice({ server, onGoTo }: { server: EnvironmentServerDto; onGoTo: (section: ServerEditorSection) => void }) {
    const section: ServerEditorSection = server.readiness === "incomplete" && server.host && server.username ? "autenticacao" : "conexao"
    return (
        <FormNotice
            tone={server.readiness === "host-key-mismatch" ? "destructive" : "warning"}
            icon={server.readiness === "host-key-mismatch" ? ShieldAlert : AlertTriangle}
            actions={
                <Button type="button" variant="outline" size="sm" onClick={() => onGoTo(section)}>
                    Ir para {SERVER_SECTION_LABELS[section]}
                </Button>
            }
        >
            {server.reason}. As ações dos ambientes neste servidor ficam paradas até lá.
        </FormNotice>
    )
}

/**
 * Formulário da página Novo/Editar servidor (OPE-241), na estrutura do editor de ambiente: índice das seções (no
 * `lg`), as seções em cards (Identificação, Conexão com o Testar conexão, Autenticação, Pastas e registry e, no
 * Servidor do Opex, o builder), Salvar e Cancelar no cabeçalho e no rodapé; sair com alterações pede confirmação.
 */
export function ServerEditorForm({ server }: { server: EnvironmentServerDto | null }) {
    const router = useRouter()
    const reduced = useReducedMotion()
    const editor = useServerEditor(server)
    const { form } = editor
    const { dirtyFields, errors } = form.formState
    const [testSignal, setTestSignal] = useState(0)
    const dirty = serverDirtySections(dirtyFields)
    const withErrors = serverErrorSections(errors)
    const status = serverEditorStatus({ dirty, errors: withErrors, creating: !server })
    const saving = editor.save.isPending
    const { guard, dialog } = useUnsavedChangesGuard(dirty.length > 0 && !saving)
    const goTo = (section: ServerEditorSection) => scrollToSection(serverSectionAnchor(section), { smooth: !reduced, focusInvalid: true })
    const isDefault = Boolean(server?.isDefault)
    const actions = (
        <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => guard(() => router.push(ENVIRONMENT_SERVERS_PATH))}>
                Cancelar
            </Button>
            <Button type="submit" form="server-editor" disabled={saving}>
                {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}
                {server ? "Salvar" : "Criar servidor"}
            </Button>
        </>
    )
    const sections: ServerEditorSection[] = [...SERVER_FORM_SECTIONS, ...(isDefault ? (["builder"] as const) : [])]
    const navItems = sections.map((section) => ({ id: serverSectionAnchor(section), label: SERVER_SECTION_LABELS[section], icon: SECTION_ICONS[section], dirty: (dirty as ServerEditorSection[]).includes(section), error: (withErrors as ServerEditorSection[]).includes(section) }))
    const notReady = server && server.readiness !== "ready" && !editor.changedElsewhere

    return (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-6">
            <FormPageHeader
                backHref={ENVIRONMENT_SERVERS_PATH}
                backLabel="Servidores"
                title={server ? `Editar ${server.name}` : "Novo servidor"}
                description={
                    server ? (
                        <span className="flex flex-wrap items-center gap-1.5">
                            {isDefault ? <Badge variant="secondary">Padrão</Badge> : null}
                            <Badge variant={READINESS_VARIANTS[server.readiness]}>{READINESS_LABELS[server.readiness]}</Badge>
                            <span>Os comandos dos ambientes rodam neste servidor por SSH direto.</span>
                        </span>
                    ) : (
                        "Cadastre o acesso SSH e teste a conexão antes de criar."
                    )
                }
                status={<FormStatusText status={status} onGoTo={goTo} />}
                actions={actions}
            />
            <AnimatePresence initial={false}>
                {server && editor.changedElsewhere ? (
                    <FormNotice key="elsewhere" tone="warning" icon={AlertTriangle} actions={<ChangedElsewhereActions onReload={editor.reload} onKeep={editor.keepEditing} />}>
                        Este servidor foi alterado em outro lugar enquanto você editava.
                    </FormNotice>
                ) : null}
                {server && editor.savedAt !== null && !editor.changedElsewhere ? (
                    <FormNotice
                        key={`saved-${editor.savedAt}`}
                        tone="success"
                        icon={CheckCircle2}
                        actions={
                            <>
                                <Button type="button" size="sm" className="gap-1.5" onClick={() => setTestSignal((value) => value + 1)}>
                                    <PlugZap className="h-4 w-4" aria-hidden /> Testar conexão
                                </Button>
                                <Button type="button" variant="ghost" size="icon" aria-label="Fechar o aviso" onClick={editor.dismissSaved}>
                                    <X className="h-4 w-4" aria-hidden />
                                </Button>
                            </>
                        }
                    >
                        Salvo. Os próximos comandos dos ambientes já usam esta configuração.
                    </FormNotice>
                ) : null}
                {notReady ? <ReadinessNotice key={`ready-${server.readiness}`} server={server} onGoTo={goTo} /> : null}
            </AnimatePresence>
            <div className={FORM_PAGE_GRID}>
                <FormSectionNav items={navItems} label="Seções do servidor" />
                <div className={FORM_PAGE_SECTIONS}>
                    <form id="server-editor" noValidate className={FORM_PAGE_SECTIONS} onSubmit={(event) => void editor.submit(event)}>
                        <ServerIdentitySection form={form} isDefault={isDefault} />
                        <ServerConnectionSection form={form} server={server} testSignal={testSignal} />
                        <ServerAuthSection form={form} server={server} />
                        <ServerSettingsSection form={form} isDefault={isDefault} />
                    </form>
                    {isDefault ? <ServerBuilderSection /> : null}
                    <FormFooter>{actions}</FormFooter>
                </div>
            </div>
            {dialog}
        </motion.div>
    )
}
