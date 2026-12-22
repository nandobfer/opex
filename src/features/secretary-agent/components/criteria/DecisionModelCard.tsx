"use client"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { OptionTabs } from "@/components/ui/option-tabs"
import { useAiProviderStatuses } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { modalityOf } from "@/features/ai/model-modality"
import { statusesFor } from "@/features/ai/provider-choices"
import type { SecretaryForm } from "../SecretaryAgentTab"
import { SecretaryModelCard } from "../SecretaryModelCard"

/**
 * "Quem decide o assunto": o modelo do agente ou outro, de texto ou de decisão (perguntas tipadas com probabilidade).
 * Só é chamado quando há assunto bloqueado ou "Só os assuntos liberados", e quem enviou passou na etapa 1.
 */
export function DecisionModelCard({ form }: { form: SecretaryForm }) {
    const providers = statusesFor("decision", useAiProviderStatuses(true).providers)
    const same = form.watch("decision.model.sameAsAgent")
    const decision = modalityOf(form.watch("decision.model.provider"), form.watch("decision.model.modality")) === "decision"
    return <Card>
        <CardHeader>
            <CardTitle className="text-base">Quem decide o assunto</CardTitle>
            <CardDescription>O custo da decisão conta no orçamento diário. Com um modelo de decisão, cada assunto vira uma pergunta com a probabilidade de &ldquo;sim&rdquo;; na dúvida sobre um assunto bloqueado, o Secretário fica quieto.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
            <OptionTabs aria-label="Quem decide o assunto" value={same ? "same" : "own"} options={[{ value: "same", label: "Mesmo do agente" }, { value: "own", label: "Outro modelo" }]} onChange={(value) => form.setValue("decision.model.sameAsAgent", value === "same", { shouldDirty: true, shouldValidate: true })} />
            {!same && <SecretaryModelCard form={form} providers={providers} prefix="decision.model" idPrefix="secretary-decision" />}
            {!same && decision && <p className="text-xs text-muted-foreground">Faixas do modelo de decisão: sim a partir de 70%, não até 30%, incerto entre os dois.</p>}
        </CardContent>
    </Card>
}
