/**
 * OPE-276: índices da observabilidade, inclusive os que apagam o que venceu. Só cria índices. Idempotente; roda dentro do
 * `dbConnect()` (não chama `dbConnect` de novo, para não travar o registro).
 */
export async function ensureObservabilityIndexes(): Promise<void> {
    const { ObservabilityDiff, ObservabilityEvidence, ObservabilityGrant, ObservabilityHour, ObservabilityOperation, ObservabilityRelease, OperationLink } = await import("@/lib/db/models/Observability")
    const { TelemetryLoss } = await import("@/lib/db/models/Telemetry")
    await Promise.all([
        ObservabilityHour.createIndexes(),
        ObservabilityRelease.createIndexes(),
        ObservabilityDiff.createIndexes(),
        ObservabilityOperation.createIndexes(),
        OperationLink.createIndexes(),
        ObservabilityEvidence.createIndexes(),
        ObservabilityGrant.createIndexes(),
        TelemetryLoss.createIndexes(),
    ])
}
