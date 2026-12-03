"use client"

import { useRouter } from "next/navigation"
import { useForm, type FieldErrors } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useReducedMotion } from "framer-motion"
import { scrollToSection } from "@/components/form-page/FormSectionNav"
import { useEditorSession } from "@/components/form-page/useEditorSession"
import { ENVIRONMENT_SERVERS_PATH } from "../constants"
import { serverErrorSections, serverFormValues, serverSectionAnchor } from "../server-editor-sections"
import { environmentServerFormSchema, type EnvironmentServerInput } from "../server-schemas"
import type { EnvironmentServerDto } from "../types"
import { useSaveEnvironmentServer } from "./useEnvironmentServers"

/**
 * Estado da página Novo/Editar servidor (OPE-241), no mesmo comportamento do editor de ambiente: o formulário
 * montado uma vez por servidor (o tempo real não reseta o que está sendo editado), o aviso de alteração feita em
 * outro lugar, o salvar (Novo volta para a lista; Editar fica na página com o aviso "Salvo") e o salto até a
 * primeira seção com erro. Os segredos começam vazios e voltam a vazio depois de salvar.
 */
export function useServerEditor(server: EnvironmentServerDto | null, options: { onCreated?: (server: EnvironmentServerDto) => void } = {}) {
    const router = useRouter()
    const reduced = useReducedMotion()
    const save = useSaveEnvironmentServer(server?.id ?? null)
    const saved = server ? { authKind: server.authKind, hasPassword: server.hasPassword, hasPrivateKey: server.hasPrivateKey } : null
    // A regra da credencial depende do que está salvo (o resolver acompanha a versão atual do servidor).
    const form = useForm<EnvironmentServerInput>({ resolver: zodResolver(environmentServerFormSchema(saved)), mode: "onChange", defaultValues: serverFormValues(server) })

    const session = useEditorSession(server?.updatedAt ?? null)
    const reload = () => {
        if (!server) return
        session.markLoaded(server.updatedAt)
        form.reset(serverFormValues(server))
    }
    // Manter o que está sendo editado: a gravação passa a valer sobre a versão atual (escolha consciente do dono).
    const keepEditing = () => {
        if (!server) return
        session.markLoaded(server.updatedAt)
        form.setValue("expectedUpdatedAt", server.updatedAt, { shouldDirty: false })
    }

    const onInvalid = (errors: FieldErrors<EnvironmentServerInput>) => {
        const section = serverErrorSections(errors)[0]
        if (section) scrollToSection(serverSectionAnchor(section), { smooth: !reduced, focusInvalid: true })
    }
    const submit = form.handleSubmit(
        (values) =>
            save.mutate(values, {
                onSuccess: (result) => {
                    const next = serverFormValues(result)
                    form.reset(next)
                    if (!server) {
                        // O painel "Novo servidor" do editor de ambiente (OPE-242) escolhe o criado; a página volta para a lista.
                        if (options.onCreated) options.onCreated(result)
                        else router.push(ENVIRONMENT_SERVERS_PATH)
                        return
                    }
                    session.markLoaded(result.updatedAt)
                    session.markSaved()
                },
            }),
        onInvalid,
    )

    return { form, save, submit, changedElsewhere: session.changedElsewhere, reload, keepEditing, savedAt: session.savedAt, dismissSaved: session.dismissSaved }
}
