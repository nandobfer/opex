"use client"

import type { FormEvent } from "react"
import { FORM_PAGE_SECTIONS } from "@/components/form-page/form-page-layout"
import type { useServerEditor } from "../../hooks/useServerEditor"
import type { EnvironmentServerDto } from "../../types"
import { ServerAuthSection } from "./ServerAuthSection"
import { ServerConnectionSection } from "./ServerConnectionSection"
import { ServerIdentitySection } from "./ServerIdentitySection"
import { ServerSettingsSection } from "./ServerSettingsSection"

interface Props {
    editor: ReturnType<typeof useServerEditor>
    server: EnvironmentServerDto | null
    formId: string
    testSignal?: number
}

/**
 * Miolo do formulário de servidor (OPE-242): Identificação, Conexão (com o Testar conexão), Autenticação e Pastas e
 * registry. O mesmo na página do servidor e no painel "Novo servidor" do editor de ambiente. O submit não sobe pela
 * árvore do React (o painel fica fora do `<form>` do ambiente, mas um portal ainda propaga o evento React).
 */
export function ServerEditorBody({ editor, server, formId, testSignal = 0 }: Props) {
    const isDefault = Boolean(server?.isDefault)
    const onSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.stopPropagation()
        void editor.submit(event)
    }
    return (
        <form id={formId} noValidate className={FORM_PAGE_SECTIONS} onSubmit={onSubmit}>
            <ServerIdentitySection form={editor.form} isDefault={isDefault} />
            <ServerConnectionSection form={editor.form} server={server} testSignal={testSignal} />
            <ServerAuthSection form={editor.form} server={server} />
            <ServerSettingsSection form={editor.form} isDefault={isDefault} />
        </form>
    )
}
