"use client"

import { useEffect, useMemo } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { AnimatePresence, motion } from "framer-motion"
import { toast } from "sonner"
import { Copy, KeyRound, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { ErrorState } from "@/components/feedback/ErrorState"
import { apiErrorCode, apiErrorMessage } from "@/lib/api"
import { ROUTINE_NAME_TAKEN_MESSAGE, routineCloneInputSchema, type RoutineCloneInput } from "../../clone"
import type { RoutineAgentDto, RoutineClonePreviewDto } from "../../types"
import { useCloneRoutineAgent, useRoutineClonePreview } from "../../hooks/useRoutineAgents"

/**
 * Diálogo "Clonar" (OPE-252): nome pré-preenchido com a variação enumerada, validado na hora contra os nomes
 * já usados (o MESMO schema da API) e confirmado pelo dono. O clone nasce pausado com os agendados desligados.
 */
export function RoutineCloneDialog({
    agent,
    open,
    onClose,
    onOpen,
    onCloned,
}: {
    agent: RoutineAgentDto
    open: boolean
    onClose: () => void
    onOpen?: (clone: RoutineAgentDto) => void
    /** Chamado depois de criar (ex.: a lista volta para "Ativos e pausados", onde o clone aparece). */
    onCloned?: (clone: RoutineAgentDto) => void
}) {
    const preview = useRoutineClonePreview(agent.id, open)
    return (
        <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Clonar {agent.title}</DialogTitle>
                    <DialogDescription>Cria um agente novo com a mesma configuração, com agente, token e canal próprios no Engramind.</DialogDescription>
                </DialogHeader>
                <AnimatePresence mode="wait" initial={false}>
                    {/* F3: com uma prévia válida em mãos, o formulário fica montado mesmo se a releitura falhar (o rascunho não se perde). */}
                    <motion.div key={preview.data ? "form" : preview.isLoading ? "loading" : "error"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                        {preview.data ? (
                            <div className="space-y-3">
                                {preview.isError && (
                                    <div className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 p-2 text-xs text-muted-foreground" role="alert">
                                        <span>Não foi possível atualizar a prévia: {apiErrorMessage(preview.error, "tente novamente.")}</span>
                                        <Button type="button" variant="ghost" size="sm" onClick={() => void preview.refetch()}>
                                            Tentar novamente
                                        </Button>
                                    </div>
                                )}
                                {/* A chave é a origem: reler a prévia (reconexão, tempo real) não remonta o formulário nem apaga o que o dono digitou. */}
                                <CloneForm key={agent.id} agentId={agent.id} preview={preview.data} onClose={onClose} onOpen={onOpen} onCloned={onCloned} />
                            </div>
                        ) : preview.isLoading ? (
                            <div className="space-y-3" aria-label="Carregando o clone">
                                <Skeleton className="h-9 w-full" />
                                <Skeleton className="h-16 w-full" />
                                <Skeleton className="ml-auto h-9 w-40" />
                            </div>
                        ) : (
                            <ErrorState title="Não foi possível preparar o clone" description={apiErrorMessage(preview.error, "Tente novamente.")} onRetry={() => void preview.refetch()} />
                        )}
                    </motion.div>
                </AnimatePresence>
            </DialogContent>
        </Dialog>
    )
}

function CloneForm({
    agentId,
    preview,
    onClose,
    onOpen,
    onCloned,
}: {
    agentId: string
    preview: RoutineClonePreviewDto
    onClose: () => void
    onOpen?: (clone: RoutineAgentDto) => void
    onCloned?: (clone: RoutineAgentDto) => void
}) {
    const clone = useCloneRoutineAgent()
    const schema = useMemo(() => routineCloneInputSchema(new Set(preview.takenNameKeys)), [preview.takenNameKeys])
    const form = useForm<RoutineCloneInput>({ resolver: zodResolver(schema), mode: "onChange", defaultValues: { name: preview.suggestedName } })
    const edited = Boolean(form.formState.dirtyFields.name)
    // Nova sugestão só entra com o campo intacto; editado, o valor do dono fica e só é revalidado contra os nomes novos.
    useEffect(() => {
        if (!edited) form.reset({ name: preview.suggestedName })
        else void form.trigger("name")
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [preview.suggestedName, schema])
    const error = form.formState.errors.name?.message
    const submit = form.handleSubmit((values) =>
        clone.mutate(
            // F2: `onCloned` vai com a mutação (callback do hook), que roda mesmo com o diálogo já fechado.
            { id: agentId, input: values, onOpen, onCloned },
            {
                onSuccess: () => onClose(),
                onError: (failure) => {
                    if (apiErrorCode(failure) === "ROUTINE_AGENT_NAME_TAKEN") form.setError("name", { message: ROUTINE_NAME_TAKEN_MESSAGE })
                    else toast.error(apiErrorMessage(failure, "Não foi possível clonar o agente rotineiro"))
                },
            },
        ),
    )
    return (
        // A aba Rotineiros fica dentro do formulário de /integracoes/ia: o submit do portal não pode subir até ele.
        <form
            onSubmit={(event) => {
                event.stopPropagation()
                void submit(event)
            }}
            className="space-y-4"
            aria-label="Clonar agente rotineiro"
        >
            <Field id="routine-clone-name" label="Nome do agente novo" error={error}>
                <Input id="routine-clone-name" autoComplete="off" autoFocus aria-invalid={Boolean(error)} {...form.register("name")} />
            </Field>
            <div className="space-y-1.5 rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
                <p>Copia objetivo, instruções, motor, modelo, ferramentas, MCPs, skills, limites, gatilhos e os canais extras e bloqueados. Não copia execuções, entradas, memórias nem segredos.</p>
                <p>O clone nasce pausado, com os gatilhos agendados desligados: ligue-os quando quiser.</p>
            </div>
            {preview.secretNames.length > 0 && (
                <div className="space-y-1.5 text-xs" data-testid="routine-clone-secrets">
                    <p className="flex items-center gap-1.5 font-medium">
                        <KeyRound className="h-3.5 w-3.5" aria-hidden /> Segredos a preencher de novo no agente novo
                    </p>
                    <ul className="flex flex-wrap gap-1.5">
                        {preview.secretNames.map((name) => (
                            <li key={name}>
                                <code className="rounded bg-muted px-1.5 py-0.5">{name}</code>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <DialogFooter>
                <Button type="button" variant="outline" onClick={onClose}>
                    Cancelar
                </Button>
                <Button type="submit" className="gap-1.5" disabled={clone.isPending || Boolean(error)}>
                    {clone.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} Clonar
                </Button>
            </DialogFooter>
        </form>
    )
}
