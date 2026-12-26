import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { OptionTabs } from "@/components/ui/option-tabs"
import { Switch } from "@/components/ui/switch"
import { DEFAULT_VERIFICATION, verificationSchema, type VerificationSettings } from "../../schemas"

interface Props {
    value?: VerificationSettings
    global?: VerificationSettings
    inherit?: boolean
    onInherit?: (inherit: boolean) => void
    onChange: (v: VerificationSettings) => void
    preview?: string
}
export function VerificationSettingsCard({ value, global, inherit, onInherit, onChange, preview }: Props) {
    const v = (inherit ? global : value) ?? DEFAULT_VERIFICATION
    const errors = verificationSchema.safeParse(v).error?.issues
    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">Verificações antes da aprovação</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {onInherit && (
                    <OptionTabs<"inherit" | "custom">
                        aria-label="Origem das verificações"
                        options={[
                            { value: "inherit", label: "Padrão global" },
                            { value: "custom", label: "Personalizar" },
                        ]}
                        value={inherit ? "inherit" : "custom"}
                        onChange={(mode) => {
                            if (mode === "custom") onChange(value ?? v)
                            onInherit(mode === "inherit")
                        }}
                    />
                )}
                <label className="flex items-center justify-between text-sm">
                    Verificar antes da aprovação
                    <Switch checked={v.enabled} disabled={inherit} onCheckedChange={(enabled) => onChange({ ...v, enabled })} />
                </label>
                {v.enabled && (
                    <p className="text-sm text-foreground">
                        A branch da tarefa será publicada no GitHub antes da sua aprovação. Em repositórios públicos, o código ficará visível para qualquer
                        pessoa.
                    </p>
                )}
                {preview && <p className="text-sm text-muted-foreground">A execução de {preview} será reaproveitada quando compatível.</p>}
                {(["workflow", "tests", "types"] as const).map((key) => (
                    <Field
                        key={key}
                        id={`verification-${key}`}
                        label={{ workflow: "Workflow de verificações", tests: "Job dos testes", types: "Job do TypeScript" }[key]}
                        error={errors?.find((e) => e.path[0] === key)?.message}
                    >
                        <Input id={`verification-${key}`} disabled={inherit} value={v[key]} onChange={(e) => onChange({ ...v, [key]: e.target.value })} />
                    </Field>
                ))}
            </CardContent>
        </Card>
    )
}
