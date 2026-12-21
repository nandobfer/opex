/**
 * Comparativo das ferramentas sob demanda do Agente Opex (OPE-267, D10): lê as métricas gravadas nas respostas
 * (`opex_messages.toolStats`, só números) dos últimos dias e imprime, por modo (`dynamic`/`full`), turnos, etapas,
 * ferramentas enviadas, tokens de entrada, leitura e escrita de cache, buscas, execuções inválidas e mudanças do prompt.
 * Roda com `npx tsx scripts/opex-tool-loading-report.ts [--days 7]`. Nada do conteúdo das conversas é lido.
 */
// `.env` sem sobrescrever o que veio do shell (ex.: MONGODB_URI com localhost fora do Docker).
{
    const shell = { ...process.env }
    process.loadEnvFile?.(".env")
    Object.assign(process.env, shell)
}

import type { OpexTurnToolStats } from "@/lib/db/models/Opex"

const args = process.argv.slice(2)
const days = args.includes("--days") ? Math.max(1, Number(args[args.indexOf("--days") + 1]) || 7) : 7

async function main() {
    const { dbConnect } = await import("@/lib/db")
    await dbConnect()
    const { OpexMessage } = await import("@/lib/db/models/Opex")
    const { summarizeToolStats } = await import("@/features/opex-agent/server/turn-metrics")
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    const rows = await OpexMessage.find({ role: "assistant", createdAt: { $gte: since }, toolStats: { $ne: null } })
        .select({ toolStats: 1 })
        .lean<{ toolStats: OpexTurnToolStats }[]>()
    const summary = summarizeToolStats(rows.map((row) => row.toolStats).filter(Boolean))
    console.info(`[tool-loading] últimos ${days} dia(s): ${rows.length} turno(s) com métricas`)
    if (!summary.length) console.info("  nenhum turno com métricas no período")
    for (const item of summary) {
        const rate = item.cacheHitRate === null ? "—" : `${(item.cacheHitRate * 100).toFixed(1)}%`
        console.info(
            `  ${item.mode}: ${item.turns} turnos, ${item.steps} etapas, ${item.toolsMedian} ferramentas (mediana), entrada ${item.inputTokens}, cache lido ${item.cacheReadTokens} (${rate}), cache gravado ${item.cacheWriteTokens}, ${item.buscasPorTurno.toFixed(2)} buscas/turno, ${item.execucoesInvalidas} execuções inválidas, ${item.turnosComMudanca} turnos com prompt mudado, 1º texto ${item.firstTextMsMedian ?? "—"} ms (mediana)`,
        )
    }
    process.exit(0)
}

main().catch((error: unknown) => {
    console.error("[tool-loading] falhou:", error instanceof Error ? error.message : String(error))
    process.exit(1)
})
