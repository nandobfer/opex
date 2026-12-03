/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { framerMotionMock } from "../../helpers/framer-motion";
import type {
  ConnectionTestDto,
  EnvironmentServerDto,
} from "@/features/environments/types";
import { ED25519_FINGERPRINT } from "../../helpers/ssh-keys";

/** OPE-241: página Servidores (lista, Padrão sem Remover, aviso de incompleto) e o formulário (Testar → Confiar, Visualizar). */

const mocks = vi.hoisted(() => ({
  list: {
    isLoading: false,
    isError: false,
    data: undefined as EnvironmentServerDto[] | undefined,
    error: null,
    refetch: vi.fn(),
  },
  remove: vi.fn(),
  save: vi.fn(),
  test: vi.fn(),
  reveal: vi.fn(async () => "senha-revelada"),
  push: vi.fn(),
}));

vi.mock("framer-motion", () => framerMotionMock());
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => "/ambientes/servidores",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/features/environments/hooks/useEnvironmentServers", () => ({
  useEnvironmentServers: () => mocks.list,
  useEnvironmentServersRealtime: () => undefined,
  useDeleteEnvironmentServer: () => ({
    mutate: mocks.remove,
    isPending: false,
  }),
  useSaveEnvironmentServer: () => ({ mutate: mocks.save, isPending: false }),
  useTestServerConnection: () => ({ mutate: mocks.test, isPending: false }),
  useInspectPrivateKey: () => ({ mutateAsync: vi.fn() }),
  useRevealServerSecret: () => mocks.reveal,
}));
vi.mock("@/features/environments/hooks/useEnvironments", () => ({
  useRegistryStatus: () => ({
    data: { running: true, port: 5050, detail: "No ar" },
    isError: false,
  }),
}));
vi.mock("@/features/environments/components/builder/BuilderCard", () => ({
  BuilderCard: ({ serverId }: { serverId?: string | null }) => (
    <div data-testid="builder-card" data-server={serverId ?? "opex"}>
      Builder do servidor
    </div>
  ),
}));

import { ServersPage } from "@/features/environments/components/servers/ServersPage";
import { ServerEditorForm } from "@/features/environments/components/servers/ServerEditorForm";

const TRUSTED = "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const NEW = "SHA256:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

const server = (
  overrides: Partial<EnvironmentServerDto> = {},
): EnvironmentServerDto => ({
  id: "s1",
  kind: "opex",
  isDefault: true,
  name: "Servidor do Opex",
  host: "192.168.0.64",
  port: 22,
  username: "burgos",
  authKind: "key",
  hasPassword: false,
  hasPrivateKey: true,
  hasPassphrase: false,
  keyInfo: {
    type: "ed25519",
    fingerprint: ED25519_FINGERPRINT,
    fileName: null,
    encrypted: false,
  },
  hostFingerprint: TRUSTED,
  hostKeyMismatch: null,
  lastTest: {
    ok: true,
    at: new Date().toISOString(),
    code: null,
    message: "Conexão e Docker funcionando",
    docker: "27",
    compose: "2.30",
  },
  settings: {
    baseDir: "opex-envs",
    registryPort: 5050,
    keepTags: 5,
    portLinkHost: "",
  },
  readiness: "ready",
  reason: null,
  environmentCount: 3,
  environments: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.isLoading = false;
  mocks.list.isError = false;
});
afterEach(cleanup);

describe("página Servidores", () => {
  it("lista o Padrão sem Remover, com a contagem de ambientes, e avisa o servidor incompleto com o link", () => {
    mocks.list.data = [
      server(),
      server({
        id: "s2",
        kind: "custom",
        isDefault: false,
        name: "VPS",
        hasPrivateKey: false,
        readiness: "incomplete",
        reason: "Envie a chave SSH para gerenciar ambientes neste servidor",
        environmentCount: 0,
        lastTest: null,
      }),
    ];
    render(<ServersPage />);
    const opex = screen.getByTestId("server-row-s1");
    expect(within(opex).getByText("Padrão")).toBeTruthy();
    expect(within(opex).getByText("3 ambientes")).toBeTruthy();
    expect(
      (
        within(opex).getByRole("button", {
          name: "Excluir",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    const vps = screen.getByTestId("server-row-s2");
    expect(within(vps).getByText("Nunca testado")).toBeTruthy();
    fireEvent.click(within(vps).getByRole("button", { name: "Excluir" }));
    fireEvent.click(screen.getByRole("button", { name: "Remover servidor" }));
    expect(mocks.remove).toHaveBeenCalledWith("s2");
    const alert = screen
      .getAllByRole("alert")
      .find((item) => item.textContent?.includes("VPS:"))!;
    expect(alert.textContent).toContain(
      "Envie a chave SSH para gerenciar ambientes neste servidor",
    );
    expect(
      within(alert)
        .getByRole("link", { name: "Abrir VPS" })
        .getAttribute("href"),
    ).toBe("/ambientes/servidores/s2");
  });

  it("carregando mostra o skeleton das linhas; erro oferece tentar de novo", () => {
    mocks.list.isLoading = true;
    const { unmount } = render(<ServersPage />);
    expect(screen.getAllByTestId("server-row-skeleton").length).toBeGreaterThan(
      0,
    );
    unmount();
    mocks.list.isLoading = false;
    mocks.list.isError = true;
    render(<ServersPage />);
    fireEvent.click(screen.getByRole("button", { name: /Tentar novamente/ }));
    expect(mocks.list.refetch).toHaveBeenCalled();
  });
});

const result: ConnectionTestDto = {
  ok: false,
  steps: [
    {
      label: "Identidade do servidor",
      ok: false,
      detail: `O servidor apresentou ${NEW}`,
    },
  ],
  code: "ENV_SERVER_UNTRUSTED",
  message: "Confie",
  fingerprint: NEW,
  needsTrust: true,
  mismatch: false,
  docker: null,
  compose: null,
  recorded: false,
};
const trustedResult: ConnectionTestDto = {
  ...result,
  ok: true,
  steps: [{ label: "Conexão SSH", ok: true, detail: "ok" }],
  code: null,
  message: "Conexão e Docker funcionando",
  needsTrust: false,
};

describe("formulário do servidor", () => {
  it('Testar conexão sem identidade: mostra a impressão, Confiar preenche e o status passa a "Alterações não salvas em Conexão"', async () => {
    mocks.test.mockImplementation(
      (
        input: { trustFingerprint?: string | null },
        options: { onSuccess: (value: ConnectionTestDto) => void },
      ) => options.onSuccess(input.trustFingerprint ? trustedResult : result),
    );
    render(
      <ServerEditorForm
        server={server({
          hostFingerprint: null,
          readiness: "untrusted",
          reason:
            "Confie na identidade do servidor: abra Ambientes › Servidores e use Testar conexão",
        })}
      />,
    );
    expect(screen.getByText("Tudo salvo")).toBeTruthy();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /^Testar conexão$/ })),
    );
    await waitFor(() =>
      expect(screen.getByText(NEW, { selector: "p" })).toBeTruthy(),
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Confiar" })),
    );
    // A confiança só entra no formulário depois de o destino confirmar a impressão (o pedido vai sem ela).
    expect(mocks.test).toHaveBeenLastCalledWith(
      expect.objectContaining({
        serverId: "s1",
        trustFingerprint: NEW,
        server: expect.objectContaining({ hostFingerprint: null, host: "192.168.0.64" }),
      }),
      expect.anything(),
    );
    await waitFor(() =>
      expect(screen.getByText("Alterações não salvas em Conexão")).toBeTruthy(),
    );
  });

  it("F5 (rodada 2): Confiar em A, trocar o host para B e salvar → B vai sem a impressão de A; voltar para A devolve a salva", async () => {
    mocks.test.mockImplementation(
      (input: { trustFingerprint?: string | null }, options: { onSuccess: (value: ConnectionTestDto) => void }) => options.onSuccess(input.trustFingerprint ? trustedResult : result),
    );
    render(<ServerEditorForm server={server({ id: "s2", kind: "custom", isDefault: false, name: "VPS", hostFingerprint: null, readiness: "untrusted", reason: "Confie" })} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /^Testar conexão$/ })));
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Confiar" })));
    await waitFor(() => expect(screen.getByText("Identidade do servidor confiada")).toBeTruthy());
    await act(async () => fireEvent.change(document.getElementById("server-host")!, { target: { value: "10.9.9.9" } }));
    await waitFor(() => expect(screen.getByText("Identidade do servidor ainda não confiada")).toBeTruthy());
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Salvar" })[0]!));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls.at(-1)![0]).toMatchObject({ host: "10.9.9.9", hostFingerprint: null, hostFingerprintTarget: null });
  });

  it("F5 (rodada 2): servidor salvo — trocar a porta tira a impressão; voltar à porta salva devolve a identidade salva", async () => {
    render(<ServerEditorForm server={server()} />);
    expect(screen.getByText("Identidade do servidor confiada")).toBeTruthy();
    await act(async () => fireEvent.change(document.getElementById("server-port")!, { target: { value: "2222" } }));
    await waitFor(() => expect(screen.getByText("Identidade do servidor ainda não confiada")).toBeTruthy());
    await act(async () => fireEvent.change(document.getElementById("server-port")!, { target: { value: "22" } }));
    await waitFor(() => expect(screen.getByText("Identidade do servidor confiada")).toBeTruthy());
    expect(screen.getByText(TRUSTED, { exact: false })).toBeTruthy();
  });

  it("F5: mudar o host depois do teste descarta o resultado e o Confiar (nada é confiado para o host novo)", async () => {
    mocks.test.mockImplementation(
      (_input: unknown, options: { onSuccess: (value: ConnectionTestDto) => void }) => options.onSuccess(result),
    );
    render(<ServerEditorForm server={server({ hostFingerprint: null, readiness: "untrusted", reason: "Confie" })} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /^Testar conexão$/ })));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confiar" })).toBeTruthy());
    await act(async () => fireEvent.change(document.getElementById("server-host")!, { target: { value: "10.9.9.9" } }));
    expect(screen.queryByRole("button", { name: "Confiar" })).toBeNull();
    expect(mocks.test).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Alterações não salvas em Conexão")).not.toBeNull();
    expect(screen.queryByText(NEW, { selector: "p" })).toBeNull();
  });

  it("F5: host trocado durante o teste de confiança → o resultado é descartado e a impressão não entra no formulário", async () => {
    let pendingTrust: (() => void) | null = null;
    mocks.test.mockImplementation(
      (input: { trustFingerprint?: string | null }, options: { onSuccess: (value: ConnectionTestDto) => void }) => {
        if (input.trustFingerprint) pendingTrust = () => options.onSuccess(trustedResult);
        else options.onSuccess(result);
      },
    );
    const getValues: { hostFingerprint?: string | null }[] = [];
    render(<ServerEditorForm server={server({ hostFingerprint: null, readiness: "untrusted", reason: "Confie" })} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /^Testar conexão$/ })));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confiar" })).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confiar" })));
    await act(async () => fireEvent.change(document.getElementById("server-host")!, { target: { value: "10.9.9.9" } }));
    await act(async () => pendingTrust!());
    // Só o host mudou: a identidade continua não confiada (nenhuma impressão foi gravada no formulário).
    expect(screen.getByText("Identidade do servidor ainda não confiada")).toBeTruthy();
    void getValues;
  });

  it("Visualizar a senha mostra o valor e não marca o formulário como alterado", async () => {
    render(
      <ServerEditorForm
        server={server({
          authKind: "password",
          hasPassword: true,
          hasPrivateKey: false,
          keyInfo: null,
        })}
      />,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Visualizar" })),
    );
    expect(mocks.reveal).toHaveBeenCalledWith("password");
    await waitFor(() =>
      expect(screen.getByTestId("revealed-secret").textContent).toContain(
        "senha-revelada",
      ),
    );
    expect(screen.getByText("Tudo salvo")).toBeTruthy();
  });

  it("OPE-242: todo servidor salvo tem a seção do builder dele; o Novo, não", () => {
    const { unmount } = render(<ServerEditorForm server={server()} />);
    expect(screen.getByTestId("builder-card").getAttribute("data-server")).toBe(
      "opex",
    );
    unmount();
    const second = render(
      <ServerEditorForm
        server={server({
          id: "s2",
          kind: "custom",
          isDefault: false,
          name: "VPS",
        })}
      />,
    );
    expect(screen.getByTestId("builder-card").getAttribute("data-server")).toBe(
      "s2",
    );
    second.unmount();
    render(<ServerEditorForm server={null} />);
    expect(screen.queryByTestId("builder-card")).toBeNull();
  });
});
