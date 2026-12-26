import { z } from "zod"

const base64Url = (bytes: number) =>
    z
        .string()
        .trim()
        .regex(new RegExp(`^[A-Za-z0-9_-]{${Math.ceil((bytes * 8) / 6)}}={0,2}$`), "Chave do navegador inválida")

const endpoint = z.url({ protocol: /^https$/, error: "Endereço de entrega inválido" }).max(2048)

/** Inscrição do navegador (`PushSubscription.toJSON()`). */
export const pushSubscriptionSchema = z.object({
    endpoint,
    keys: z.object({ p256dh: base64Url(65), auth: base64Url(16) }),
})
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>

export const registerPushSchema = z.object({
    subscription: pushSubscriptionSchema,
    /** Endereço anterior, quando o próprio navegador trocou a inscrição. */
    replaces: endpoint.nullish(),
})
export type RegisterPushInput = z.infer<typeof registerPushSchema>

export const pushDeviceIdSchema = z.string().regex(/^[a-f0-9]{64}$/, "Dispositivo inválido")
export const testPushSchema = z.object({ deviceId: pushDeviceIdSchema })

/** Mesa em foco numa janela do dispositivo; `null` quando a janela deixa de mostrá-la. */
export const pushViewingSchema = z.object({
    deviceId: pushDeviceIdSchema,
    windowId: z.string().min(1).max(64),
    workbenchId: z
        .string()
        .regex(/^[a-f0-9]{24}$/, "Mesa inválida")
        .nullable(),
    /** Ordem do relato na janela. */
    seq: z.int().nonnegative(),
    /** Instante observado na hora do servidor (ms); `null` até a janela receber a primeira resposta. */
    seenAt: z.int().nonnegative().nullable(),
})
export type PushViewingInput = z.infer<typeof pushViewingSchema>

export interface PushConfigDto {
    publicKey: string
}
export interface PushViewingDto {
    /** Hora do servidor (ms), com que a janela data os próximos relatos. */
    now: number
}
export interface PushDeviceDto {
    id: string
}
