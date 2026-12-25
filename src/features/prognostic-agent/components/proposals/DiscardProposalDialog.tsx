"use client"

import { useState } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { useProposalActions } from "../../hooks/useProposals"
import { discardProposalSchema } from "../../schemas"
import type { ProposalDto } from "../../types"

const schema = discardProposalSchema.pick({ reason: true })

export function DiscardProposalDialog({ proposal, onClose }: { proposal: ProposalDto; onClose: () => void }) {
    const [version] = useState(proposal.version)
    const { discard } = useProposalActions(proposal.id)
    const form = useForm<{ reason: string }>({ resolver: zodResolver(schema), mode: "onChange", defaultValues: { reason: "" } })
    const error = form.formState.errors.reason?.message
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title="Descartar esta proposta?"
            description={`"${proposal.title}" sai do grafo e continua no relatório. Você pode reabri-la depois.`}
            confirmLabel="Descartar"
            variant="destructive"
            pending={discard.isPending}
            onConfirm={() => void form.handleSubmit(({ reason }) => discard.mutate({ version, reason }, { onSettled: onClose }))()}
        >
            <Field id="proposal-discard-reason" label="Motivo" error={error}>
                <Textarea id="proposal-discard-reason" rows={3} aria-invalid={Boolean(error)} {...form.register("reason")} />
            </Field>
        </ConfirmDialog>
    )
}
