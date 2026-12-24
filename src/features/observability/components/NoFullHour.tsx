import { Clock } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import type { ObservabilityEnvelope } from "../types"

export const lacksFullHour = ({ gaps }: ObservabilityEnvelope<unknown>) => gaps.some(({ kind }) => kind === "no_full_hour")

/** No lugar dos totais quando o intervalo não contém nenhuma hora cheia. Não é falta de uso nem de coleta. */
export const NoFullHour = () => <EmptyState icon={Clock} title="Nenhuma hora cheia no intervalo" description="Os totais são por hora. Amplie o intervalo para vê-los; as ocorrências usam o horário exato e continuam disponíveis em Evidências." />
