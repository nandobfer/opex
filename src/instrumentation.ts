import { productionTelemetryEnabled } from "@/lib/telemetry/production"

/**
 * Instrumentation do Next.js — executa uma vez quando o servidor inicia.
 *
 * O app roda só em processo Node persistente (local ou Docker, `output: "standalone"`): inicia o
 * agendador interno das rotinas (Integrações › Crons) com tick a cada minuto. A rota
 * `/api/routines/scheduler-tick` executa o MESMO motor sob demanda. Numa prévia do Opex
 * (`OPEX_PREVIEW=1`, OPE-147) o `startCronScheduler` não liga o tick (banco compartilhado). Depois
 * sobe o kernel de plugins (OPE-172), que numa prévia não ativa código de servidor de plugin.
 *
 * Os `import()` ficam DENTRO do `if` de `NEXT_RUNTIME === "nodejs"` (padrão da documentação do Next): o
 * Webpack também compila este arquivo para o runtime edge e só descarta o ramo inteiro quando a
 * condição envolve o bloco; com um `return` antecipado, ele seguia os imports e falhava ao resolver
 * `child_process`/`fs` da `@ai-sdk/mcp` no bundle edge.
 */
export async function register() {
    if (process.env.NEXT_RUNTIME === "nodejs") {
        if (productionTelemetryEnabled()) {
            const { startMetricsServer } = await import("@/lib/telemetry/metrics-server")
            startMetricsServer()
        }
        // Telemetria (OPE-275): aplica a configuração salva e grava os resumos, em qualquer ambiente.
        const { startTelemetry } = await import("@/features/telemetry/server/boot")
        startTelemetry()

        // Mesas que caíram com o processo anterior (OPE-281): volta a acompanhá-las sem segurar o boot. Antes do
        // agendador, para a fila de builds esperar a varredura. Desligada em desenvolvimento e na prévia.
        const { startRestartRecovery } = await import("@/features/agentic/server/restart-recovery")
        startRestartRecovery()

        // Central de integrações (`@nandobfer/integracoes`): o runtime do Opex é configurado no import.
        const { startCronScheduler } = await import("@/lib/integrations/scheduler")
        startCronScheduler()

        // Kernel de plugins (OPE-172): sobe sem bloquear o boot. Ver aicontext/modules/plugins.md.
        const { startPluginKernel } = await import("@/features/plugins/server/boot")
        void startPluginKernel()

        // Engramind (OPE-206): confere a rede das memórias e revoga tokens gravados de outro app (migração A), fora da prévia.
        const { scheduleEngramindStartupCheck } = await import("@/features/engramind/server/memory-network")
        scheduleEngramindStartupCheck()
    }
}
