import type { ReactNode } from "react"
import { sessionFromCookies } from "@/features/auth/server/context"
import { AdminAnalytics } from "@/features/layout/components/AdminAnalytics"
import { AppLayoutShell } from "@/features/layout/components/AppLayoutShell"
import { getLocalUser } from "@/lib/local-user"
import { productionTelemetryEnabled } from "@/lib/telemetry/production"

export default async function AppLayout({ children }: { children: ReactNode }) {
    const session = productionTelemetryEnabled() ? await sessionFromCookies() : null
    return (
        <>
            {session?.kind === "admin" && <AdminAnalytics expiresAt={session.exp * 1000} />}
            <AppLayoutShell ownerName={getLocalUser().name} version={process.env.APP_VERSION}>
                {children}
            </AppLayoutShell>
        </>
    )
}
