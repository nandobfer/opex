"use client"

import { AnimatePresence, motion } from "framer-motion"
import { BellRing, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { usePushDevice } from "../hooks/usePushDevice"
import { PUSH_STATE_TEXT } from "../support"

const ROW = "flex min-h-14 items-center justify-between gap-4"

/** Configurações › Notificações: liga os avisos neste dispositivo e envia um teste. */
export function PushDeviceCard() {
    const { device, toggle, test } = usePushDevice()
    const state = device.data
    // Resposta imediata: enquanto o navegador decide, a chave já mostra o que foi pedido e volta se falhar.
    const checked = toggle.isPending ? toggle.variables : state === "active"
    // O `Switch` guarda o próprio estado: um pedido recusado antes de a tela redesenhar o deixaria ligado.
    const refused = !toggle.isPending && toggle.submittedAt > 0 && toggle.variables !== (state === "active")
    const text = state ? PUSH_STATE_TEXT[state] : null

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">Mesas de trabalho</CardTitle>
                <CardDescription>Avisa quando uma mesa passa a esperar uma ação sua: pergunta, permissão, plano para revisar, prévia para aprovar, Pull Request, bloqueio ou falha.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {device.isPending ? (
                    <div className={ROW} data-testid="push-device-skeleton">
                        <div className="min-w-0 flex-1 space-y-2">
                            <Skeleton className="h-5 w-40" />
                            <Skeleton className="h-4 w-full max-w-md" />
                        </div>
                        <Skeleton className="h-6 w-11 rounded-full" />
                    </div>
                ) : device.isError || !state || !text ? (
                    <div className="flex flex-col items-center gap-3 p-6 text-center">
                        <p className="text-sm text-destructive">{device.error instanceof Error ? device.error.message : "Não foi possível ler as notificações deste dispositivo."}</p>
                        <Button variant="outline" size="sm" onClick={() => void device.refetch()}>
                            Tentar novamente
                        </Button>
                    </div>
                ) : (
                    <>
                        <div className={ROW}>
                            <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                    Neste dispositivo
                                    <Badge variant={state === "active" ? "default" : "secondary"}>{text.label}</Badge>
                                </div>
                                <AnimatePresence mode="wait" initial={false}>
                                    <motion.p key={state} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="text-sm text-muted-foreground">
                                        {text.hint}
                                    </motion.p>
                                </AnimatePresence>
                            </div>
                            <Switch key={refused ? toggle.submittedAt : "device"} aria-label="Notificações neste dispositivo" checked={checked} disabled={toggle.isPending || (state !== "active" && state !== "inactive")} onCheckedChange={(enabled) => toggle.mutate(enabled)} />
                        </div>
                        <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={state !== "active" || toggle.isPending || test.isPending} onClick={() => test.mutate()}>
                            {test.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <BellRing className="h-4 w-4" aria-hidden />}
                            Enviar notificação de teste
                        </Button>
                    </>
                )}
            </CardContent>
        </Card>
    )
}
