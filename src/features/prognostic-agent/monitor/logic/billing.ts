import type { PrognosticEngine } from "../../constants"

/** Identidade da origem de cobrança. O resumo é calculado no servidor; aqui só as regras sobre ela. */

/** `host` = conta do OpenCode, cuja cobrança o Opex não enxerga. */
export const BILLING_KINDS = ["usage", "subscription", "credits", "host"] as const
export type BillingKind = (typeof BILLING_KINDS)[number]
export const BILLING_KIND_LABELS: Record<BillingKind, string> = { usage: "Pago por uso", subscription: "Assinatura", credits: "Créditos", host: "Conta do OpenCode" }

export interface BillingAccount {
    id: string
    name: string
    plan: string
    kind: BillingKind
    /** Resumo irreversível do segredo; `null` = o host não o informa. */
    secret: string | null
}

export interface BillingIdentity {
    engine: PrognosticEngine
    provider: string
    accounts: readonly BillingAccount[]
}

/** A mais cara para o dono vence: com uma chave paga por uso entre várias, a origem é paga por uso. */
export function kindOf(accounts: readonly Pick<BillingAccount, "kind">[]): BillingKind {
    return (["host", "usage", "credits", "subscription"] as const).find((kind) => accounts.some((account) => account.kind === kind)) ?? "usage"
}

/** Texto estável do que define a origem. O modelo fica de fora: trocá-lo na mesma origem não pede nova autorização. */
export const identityText = ({ engine, provider, accounts }: BillingIdentity): string =>
    JSON.stringify([engine, provider, ...accounts.map(({ id, plan, kind, secret }) => [id, kind, plan, secret]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))])

export const usdRequired = (kind: BillingKind) => kind === "usage" || kind === "credits"

export const HOST_WARNING = "O Opex não enxerga a cobrança das contas do OpenCode no host e não garante que elas não usem créditos extras quando a cota acabar."
