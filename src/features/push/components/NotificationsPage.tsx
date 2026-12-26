import { CadastroHeader } from "@/components/list/CadastroHeader"
import { PushDeviceCard } from "./PushDeviceCard"

/** Configurações › Notificações (`/configuracoes/notificacoes`): avisos do navegador, por dispositivo. */
export function NotificationsPage() {
    return (
        <div className="flex flex-col gap-6">
            <CadastroHeader title="Notificações" description="Avisos do navegador neste dispositivo" />
            <PushDeviceCard />
        </div>
    )
}
