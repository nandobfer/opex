"use client"

import { useEffect, useRef, useState } from "react"
import { useWatch, type UseFormReturn } from "react-hook-form"
import { AnimatePresence, motion } from "framer-motion"
import { CheckCircle2, Loader2, PlugZap, ShieldAlert, ShieldCheck, ShieldQuestion, XCircle } from "lucide-react"
import { HostKeyTrustPrompt } from "@/components/ssh/HostKeyTrustPrompt"
import { Button } from "@/components/ui/button"
import { StepsList } from "@/components/ui/steps-list"
import { apiErrorMessage } from "@/lib/api"
import { useTestServerConnection } from "../../hooks/useEnvironmentServers"
import { serverTargetKey, type EnvironmentServerInput } from "../../server-schemas"
import type { ConnectionTestDto, EnvironmentServerDto } from "../../types"

const targetOf = serverTargetKey

const reveal = { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0 }, transition: { duration: 0.2 } }

/**
 * Testar conexão com os valores do formulário (mesmo antes de salvar; segredo vazio usa o salvo). Na primeira
 * vez mostra a impressão digital do host e pede Confiar (que preenche o campo; Salvar grava); se a identidade
 * mudou, explica e oferece confiar de novo. `runSignal` dispara um teste (atalho do aviso "Salvo").
 */
export function ConnectionTestPanel({ form, server, runSignal = 0 }: { form: UseFormReturn<EnvironmentServerInput>; server: EnvironmentServerDto | null; runSignal?: number }) {
    const test = useTestServerConnection()
    // O resultado vale só para o destino consultado (host e porta): trocar o endereço descarta o resultado e o Confiar.
    const [outcome, setOutcome] = useState<{ result: ConnectionTestDto; target: string } | null>(null)
    const [failure, setFailure] = useState<string | null>(null)
    const trusted = useWatch({ control: form.control, name: "hostFingerprint" })
    const host = useWatch({ control: form.control, name: "host" })
    const port = useWatch({ control: form.control, name: "port" })
    const currentTarget = targetOf(host, port)
    const result = outcome && outcome.target === currentTarget ? outcome.result : null
    const mismatch = server?.hostKeyMismatch && trusted === server.hostFingerprint ? server.hostKeyMismatch : null
    const box = useRef<HTMLDivElement>(null)
    const trustedFor = useWatch({ control: form.control, name: "hostFingerprintTarget" })

    // A impressão confiada vale só para o destino que a confirmou: trocar host ou porta a tira do rascunho (salvar outro
    // destino com ela seria confiar numa máquina que nunca foi conferida). Voltar ao destino salvo devolve a salva.
    useEffect(() => {
        if (trusted && trustedFor !== currentTarget) {
            form.setValue("hostFingerprint", null, { shouldDirty: true, shouldValidate: true })
            form.setValue("hostFingerprintTarget", null, { shouldDirty: true })
        } else if (!trusted && server?.hostFingerprint && currentTarget === targetOf(server.host ?? "", server.port)) {
            form.setValue("hostFingerprint", server.hostFingerprint, { shouldDirty: true, shouldValidate: true })
            form.setValue("hostFingerprintTarget", currentTarget, { shouldDirty: true })
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- só a troca de destino dispara
    }, [currentTarget])

    const run = async (trustFingerprint?: string) => {
        const valid = await form.trigger(["host", "port", "username"])
        if (!valid) return
        setFailure(null)
        const values = form.getValues()
        const target = targetOf(values.host, values.port)
        test.mutate(
            { server: values, serverId: server?.id ?? null, trustFingerprint: trustFingerprint ?? null },
            {
                onSuccess: (next) => {
                    // O endereço mudou durante a requisição: o resultado era de outro destino.
                    const now = form.getValues()
                    if (targetOf(now.host, now.port) !== target) return setOutcome(null)
                    setOutcome({ result: next, target })
                    // A confiança só entra no formulário quando o próprio destino confirmou a impressão confiada, e fica
                    // presa a esse destino até a gravação (`hostFingerprintTarget`).
                    if (trustFingerprint && next.fingerprint === trustFingerprint && !next.needsTrust && !next.mismatch) {
                        form.setValue("hostFingerprintTarget", target, { shouldDirty: true })
                        form.setValue("hostFingerprint", trustFingerprint, { shouldDirty: true, shouldValidate: true })
                    }
                },
                onError: (error) => (setOutcome(null), setFailure(apiErrorMessage(error, "Não foi possível testar a conexão: tente de novo"))),
            },
        )
    }
    const trust = (fingerprint: string) => {
        if (!outcome || outcome.target !== targetOf(form.getValues("host"), form.getValues("port"))) return setOutcome(null)
        void run(fingerprint)
    }

    const last = useRef(runSignal)
    useEffect(() => {
        if (runSignal === last.current) return
        last.current = runSignal
        box.current?.scrollIntoView({ block: "center", behavior: "smooth" })
        void run()
        // eslint-disable-next-line react-hooks/exhaustive-deps -- só o sinal dispara
    }, [runSignal])

    return (
        <div ref={box} className="space-y-3 rounded-lg border p-4" data-testid="connection-test">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="flex min-w-0 items-start gap-2 text-sm">
                    {mismatch ? (
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
                    ) : trusted ? (
                        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                    ) : (
                        <ShieldQuestion className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                    )}
                    <span className="min-w-0">
                        <span className="block font-medium">{mismatch ? "A identidade do servidor mudou" : trusted ? "Identidade do servidor confiada" : "Identidade do servidor ainda não confiada"}</span>
                        <span className="block break-all font-mono text-xs text-muted-foreground">
                            {mismatch ? `Confiada ${trusted} · apresentada ${mismatch.fingerprint}` : (trusted ?? "Use Testar conexão para ler a impressão digital do host e confiar nela.")}
                        </span>
                    </span>
                </span>
                <Button type="button" variant={mismatch || !trusted ? "default" : "outline"} size="sm" className="shrink-0 gap-1.5" disabled={test.isPending} onClick={() => void run()}>
                    {test.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <PlugZap className="h-4 w-4" aria-hidden />}
                    {mismatch ? "Testar e confiar de novo" : "Testar conexão"}
                </Button>
            </div>
            {mismatch && !result ? (
                <p role="alert" className="text-xs text-destructive">
                    As ações dos ambientes neste servidor estão paradas: confira a máquina (reinstalação ou troca da chave do host) e, se for esperado, teste e confie na nova identidade.
                </p>
            ) : null}
            <AnimatePresence initial={false} mode="wait">
                {failure ? (
                    <motion.p key="failure" {...reveal} role="alert" className="flex items-start gap-1.5 overflow-hidden text-sm text-destructive">
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {failure}
                    </motion.p>
                ) : result ? (
                    <motion.div key={`result-${result.ok}-${result.fingerprint}-${result.code}`} {...reveal} className="space-y-3 overflow-hidden">
                        <StepsList steps={result.steps} />
                        <p className={result.ok ? "flex items-center gap-1.5 text-sm text-success" : "text-sm text-muted-foreground"} role="status">
                            {result.ok ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : null}
                            {result.ok ? `Conexão e Docker funcionando${result.recorded ? "." : ". Salve para usar esta configuração."}` : result.message}
                        </p>
                        <AnimatePresence initial={false}>
                            {result.needsTrust && result.fingerprint ? (
                                <HostKeyTrustPrompt key="trust" fingerprint={result.fingerprint} previous={result.mismatch ? trusted : null} pending={test.isPending} onTrust={() => trust(result.fingerprint!)} trustLabel={result.mismatch ? "Confiar na nova identidade" : "Confiar"} />
                            ) : null}
                        </AnimatePresence>
                    </motion.div>
                ) : null}
            </AnimatePresence>
        </div>
    )
}
