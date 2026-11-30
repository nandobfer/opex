"use client"

import { useRouter } from "next/navigation"
import { AnimatePresence, motion } from "framer-motion"
import { Info, Loader2, Rocket } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FormToggleCard } from "@/components/ui/toggle-card"
import { projectBootstrapPath } from "../../constants"
import { useBootstrapInfoForm } from "../../hooks/useBootstrapInfoForm"
import { useStartProjectBootstrap } from "../../hooks/useProjectBootstrap"
import { BlockersNotice } from "./BlockersNotice"
import { ContextField } from "./ContextField"
import { HostFields } from "./HostFields"
import { ReferenceFilesField } from "./ReferenceFilesField"
import { RepoFields } from "./RepoFields"

/** Etapa 1 do bootstrap: repositório, contexto com as tecnologias, diretório no host e colunas. */
export function BootstrapInfoForm({ initialRepo }: { initialRepo: string }) {
    const router = useRouter()
    const state = useBootstrapInfoForm(initialRepo)
    const start = useStartProjectBootstrap()
    const { form } = state
    const submit = form.handleSubmit(async (values) => {
        if (state.blockReason || start.isPending) return
        const created = await start.mutateAsync({ ...values, fileIds: state.files.fileIds }).catch(() => null)
        if (!created) return
        state.files.clearSent()
        router.replace(projectBootstrapPath(created.id))
    })
    const disabled = start.isPending || Boolean(state.blockReason)

    return (
        <form
            className="space-y-6"
            onSubmit={(event) => {
                event.preventDefault()
                void submit()
            }}
        >
            <BlockersNotice blockers={state.blockers} />
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Repositório</CardTitle>
                    <CardDescription>Repositório novo no GitHub ou um existente que ainda não está vinculado ao Opex.</CardDescription>
                </CardHeader>
                <CardContent>
                    <RepoFields form={form} owners={state.owners} check={state.repoCheck} pending={state.repoPending} />
                </CardContent>
            </Card>
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Contexto do projeto</CardTitle>
                    <CardDescription>Vai para o Agente de Bootstrap junto com as tecnologias reconhecidas.</CardDescription>
                </CardHeader>
                <CardContent>
                    <ContextField form={form} groups={state.detected} />
                </CardContent>
            </Card>
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Arquivos de referência</CardTitle>
                    <CardDescription>Lidos pelo Agente de Bootstrap e considerados durante todo o provisionamento: referências, manual da marca, exemplos, documentos de produto. Opcional.</CardDescription>
                </CardHeader>
                <CardContent>
                    <ReferenceFilesField field={state.files} disabled={start.isPending} />
                </CardContent>
            </Card>
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Ambiente e deploy</CardTitle>
                    <CardDescription>Se o projeto roda em container no Opex (etapa 4). Dá para mudar depois, enquanto o agente provisiona.</CardDescription>
                </CardHeader>
                <CardContent>
                    <FormToggleCard
                        bare
                        control={form.control}
                        name="withEnvironment"
                        id="bootstrap-with-environment"
                        label="Criar ambiente e container Docker"
                        description="Desligue para projetos que não rodam em container (bibliotecas, plugins, CLIs): o bootstrap cria o repositório, o vínculo e a central e pula Ambiente e deploy."
                        onLabel="Com ambiente"
                        offLabel="Sem ambiente"
                    />
                </CardContent>
            </Card>
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Host e vínculo</CardTitle>
                    <CardDescription>Pasta do projeto na máquina do OpenCode e as colunas do vínculo do GitHub criado no fim.</CardDescription>
                </CardHeader>
                <CardContent>
                    <HostFields form={form} columns={state.board.columns} columnsLoading={state.board.isLoading} check={state.dirCheck} pending={state.dirPending} onDirectoryEdited={state.markDirectoryEdited} />
                </CardContent>
            </Card>
            <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-6">
                <AnimatePresence initial={false}>
                    {state.blockReason && (
                        <motion.p key={state.blockReason} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Info className="h-3.5 w-3.5 shrink-0" aria-hidden /> {state.blockReason}
                        </motion.p>
                    )}
                </AnimatePresence>
                <Button type="submit" className="gap-1.5" disabled={disabled}>
                    {start.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Rocket className="h-4 w-4" aria-hidden />} Enviar ao Agente de Bootstrap
                </Button>
            </div>
        </form>
    )
}
