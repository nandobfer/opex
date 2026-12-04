/**
 * Cabeçalho das páginas de agente com menu de ações (OPE-254): a troca entre a linha de botões e o menu "⋯"
 * depende da largura da coluna do título (container query), não da tela. O limite de 40rem (640 px) cobre o pior
 * caso da página do agente rotineiro: Configurar, Clonar, Retomar, Conversar e Executar agora somam ~620 px com os
 * espaços. Abaixo disso as ações vão para o menu; o skeleton usa as mesmas classes.
 */
export const AGENT_HEADER_TITLE_COLUMN = "@container min-w-0 flex-1"
/** Linha de botões: só aparece quando cabe. */
export const AGENT_HEADER_INLINE_ACTIONS = "hidden @min-[40rem]:flex"
/** Gatilho do menu: só quando a linha não cabe. */
export const AGENT_HEADER_MENU_TRIGGER = "h-9 w-9 shrink-0 @min-[40rem]:hidden"
