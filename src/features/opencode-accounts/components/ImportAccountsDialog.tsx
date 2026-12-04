"use client"

import { ImportConfirmBox } from "@/components/ui/json-import/ImportConfirmBox"
import { JsonImportDialogShell } from "@/components/ui/json-import/JsonImportDialogShell"
import { useImportAccountsFlow } from "../hooks/useImportAccountsFlow"
import { ImportReviewSkeleton, ImportReviewStep } from "./ImportReviewStep"
import { ImportSourceStep } from "./ImportSourceStep"

/**
 * Importar (OPE-237): recebe o JSON do `opencode auth export` (arquivo ou colado), mostra cada conta com o que vai
 * acontecer (Nova, Atualiza, Sem alteração…) antes de gravar, deixa tirar contas da importação e, com a confirmação
 * explícita, grava no OpenCode. Falha mantém o diálogo aberto com a seleção.
 */
export function ImportAccountsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const flow = useImportAccountsFlow(() => onOpenChange(false))
    const count = flow.summary.selected
    const updating = flow.summary.selectedUpdate
    return (
        <JsonImportDialogShell
            open={open}
            onOpenChange={onOpenChange}
            onClose={() => {
                flow.reset()
                onOpenChange(false)
            }}
            title="Importar contas do OpenCode"
            description={
                flow.step === "review"
                    ? "Clique nas contas que quer importar. Nada é gravado até você confirmar."
                    : "Envie o arquivo .json ou cole o JSON gerado pelo Exportar (ou pelo opencode auth export). As contas são listadas antes de qualquer gravação."
            }
            step={flow.step}
            previewing={flow.previewing}
            importing={flow.importing}
            sourceStep={
                <ImportSourceStep
                    source={flow.source}
                    onSourceChange={flow.setSource}
                    text={flow.text}
                    onTextChange={flow.setText}
                    fileName={flow.fileName}
                    onFile={flow.readFile}
                    errors={flow.errors}
                    empty={flow.empty}
                    disabled={flow.previewing}
                />
            }
            reviewSkeleton={<ImportReviewSkeleton />}
            reviewStep={
                <ImportReviewStep
                    items={flow.items}
                    selected={flow.selected}
                    renew={flow.renew}
                    failures={flow.failure?.byId ?? new Map()}
                    summary={flow.summary}
                    onToggle={flow.toggleSelected}
                    onRenewChange={flow.setRenew}
                    onSelectAll={flow.selectAll}
                    onClearSelection={flow.clearSelection}
                />
            }
            failure={flow.failure?.message ?? null}
            confirm={
                <ImportConfirmBox
                    id="opencode-import-confirm"
                    notice={
                        <>
                            Isso grava credenciais no OpenCode
                            {updating > 0 ? ` e substitui ${updating === 1 ? "a conta marcada" : `as ${updating} contas marcadas`} como Atualiza` : ""}.
                            {flow.renewing > 0 ? ` ${flow.renewing === 1 ? "1 conta será renovada" : `${flow.renewing} contas serão renovadas`} na importação.` : ""}
                        </>
                    }
                    label="Entendo que as credenciais serão gravadas"
                    checked={flow.confirmed}
                    onCheckedChange={flow.setConfirmed}
                    disabled={flow.importing || count === 0}
                />
            }
            readLabel="Ler contas"
            showRead={flow.source === "text"}
            canRead={flow.text.trim() !== ""}
            onRead={flow.read}
            submitLabel={count === 1 ? "Importar 1 conta" : `Importar ${count} contas`}
            submittingLabel={flow.renewing > 0 ? "Importando e renovando…" : "Importando…"}
            canSubmit={count > 0 && flow.confirmed}
            onSubmit={flow.submit}
            onBack={flow.back}
        />
    )
}
