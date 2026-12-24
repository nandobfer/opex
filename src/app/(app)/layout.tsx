import type { ReactNode } from "react"
import { sessionFromCookies } from "@/features/auth/server/context"
import { AppLayoutShell } from "@/features/layout/components/AppLayoutShell"
import { OpexTelemetryProvider } from "@/features/telemetry/components/OpexTelemetryProvider"
import { getLocalUser } from "@/lib/local-user"
import { productionTelemetryEnabled, telemetryEnvironment } from "@/lib/telemetry/production"
import { telemetry } from "@/lib/telemetry/server"

export default async function AppLayout({ children }: { children: ReactNode }) {
    const session = productionTelemetryEnabled() ? await sessionFromCookies() : null
    return (
        <OpexTelemetryProvider initial={{ environment: telemetryEnvironment(), ...telemetry.settings() }} analyticsUntil={session?.kind === "admin" ? session.exp * 1000 : null}>
            <AppLayoutShell ownerName={getLocalUser().name} version={process.env.APP_VERSION}>
                {children}
            </AppLayoutShell>
        </OpexTelemetryProvider>
    )
}
