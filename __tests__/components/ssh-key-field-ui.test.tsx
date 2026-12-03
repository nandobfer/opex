/** @vitest-environment happy-dom */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { framerMotionMock } from "../helpers/framer-motion";
import {
  ED25519_FINGERPRINT,
  ED25519_LOCKED_PRIVATE,
  ED25519_PRIVATE,
  ED25519_PUBLIC,
} from "../helpers/ssh-keys";

/** OPE-241: campo da chave privada SSH — arquivo, colar, arrastar, recusa da .pub, senha, Trocar/Remover e Visualizar. */

vi.mock("framer-motion", () => framerMotionMock());
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import {
  SshPrivateKeyField,
  type LoadedKeyMeta,
  type SshKeyValue,
} from "@/components/ui/ssh-key-field/SshPrivateKeyField";

afterEach(cleanup);

function Harness({
  saved = null,
  onReveal,
  onMeta,
  inspect,
}: {
  saved?: {
    type: string | null;
    fingerprint: string | null;
    fileName: string | null;
  } | null;
  onReveal?: () => Promise<string>;
  onMeta?: (meta: LoadedKeyMeta | null) => void;
  inspect?: (text: string) => Promise<{ type: string | null; fingerprint: string | null }>;
}) {
  const [value, setValue] = useState<SshKeyValue | null>(null);
  const [meta, setMeta] = useState<LoadedKeyMeta | null>(null);
  return (
    <>
      <SshPrivateKeyField
        id="k"
        value={value}
        saved={saved}
        onReveal={onReveal}
        inspect={inspect}
        onChange={(next, info) => (
          setValue(next),
          setMeta(info),
          onMeta?.(info)
        )}
      />
      <span data-testid="encrypted">{meta?.encrypted ? "sim" : "não"}</span>
    </>
  );
}

const textarea = () => document.getElementById("k") as HTMLTextAreaElement;
const keyFile = (text: string, name = "id_ed25519") => new File([text], name);

describe("SshPrivateKeyField", () => {
  it("enviar o arquivo carrega a chave e mostra tipo, impressão e nome — o texto da chave não fica no DOM", async () => {
    render(<Harness />);
    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    await act(async () =>
      fireEvent.change(input, {
        target: { files: [keyFile(ED25519_PRIVATE)] },
      }),
    );
    await waitFor(() =>
      expect(screen.getByText("Chave carregada")).toBeTruthy(),
    );
    expect(screen.getByText(ED25519_FINGERPRINT)).toBeTruthy();
    expect(screen.getByText("id_ed25519")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("OPENSSH PRIVATE KEY");
    expect(document.body.textContent ?? "").not.toContain(
      ED25519_PRIVATE.split("\n")[1]!,
    );
  });

  it("colar o bloco inteiro carrega na hora", async () => {
    render(<Harness />);
    await act(async () =>
      fireEvent.paste(textarea(), {
        clipboardData: { getData: () => ED25519_PRIVATE },
      }),
    );
    await waitFor(() =>
      expect(screen.getByText("Chave carregada")).toBeTruthy(),
    );
    expect(document.getElementById("k")).toBeNull();
  });

  it("arrastar um arquivo sobre o campo mostra o realce", async () => {
    render(<Harness />);
    const zone = textarea().closest(
      "[data-dragging], div.relative",
    )!.parentElement!;
    await act(async () =>
      fireEvent.dragEnter(zone, {
        dataTransfer: { types: ["Files"], files: [] },
      }),
    );
    expect(screen.getByText("Solte o arquivo da chave aqui")).toBeTruthy();
  });

  it("chave pública é recusada com a mensagem; o campo continua vazio", async () => {
    render(<Harness />);
    await act(async () =>
      fireEvent.paste(textarea(), {
        clipboardData: { getData: () => ED25519_PUBLIC },
      }),
    );
    expect(screen.getByRole("alert").textContent).toContain(".pub");
    expect(screen.queryByText("Chave carregada")).toBeNull();
  });

  it("chave com senha avisa quem usa o campo (para mostrar a passphrase); sem senha, não", async () => {
    const metas: (LoadedKeyMeta | null)[] = [];
    render(<Harness onMeta={(meta) => metas.push(meta)} />);
    await act(async () =>
      fireEvent.paste(textarea(), {
        clipboardData: { getData: () => ED25519_LOCKED_PRIVATE },
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("encrypted").textContent).toBe("sim"),
    );
    fireEvent.click(screen.getByRole("button", { name: /Remover/ }));
    expect(screen.getByTestId("encrypted").textContent).toBe("não");
    await act(async () =>
      fireEvent.paste(textarea(), {
        clipboardData: { getData: () => ED25519_PRIVATE },
      }),
    );
    await waitFor(() =>
      expect(screen.getByText("Chave carregada")).toBeTruthy(),
    );
    expect(screen.getByTestId("encrypted").textContent).toBe("não");
  });

  it("Trocar e Remover voltam ao campo vazio", async () => {
    render(<Harness />);
    await act(async () =>
      fireEvent.paste(textarea(), {
        clipboardData: { getData: () => ED25519_PRIVATE },
      }),
    );
    await waitFor(() => screen.getByText("Chave carregada"));
    fireEvent.click(screen.getByRole("button", { name: /Trocar/ }));
    expect(textarea()).toBeTruthy();
  });

  it("chave salva: Visualizar mostra o valor vindo do onReveal e Ocultar tira do DOM", async () => {
    const onReveal = vi.fn(async () => ED25519_PRIVATE);
    render(
      <Harness
        saved={{
          type: "ed25519",
          fingerprint: ED25519_FINGERPRINT,
          fileName: null,
        }}
        onReveal={onReveal}
      />,
    );
    expect(screen.getByText("Chave salva")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("OPENSSH PRIVATE KEY");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /Visualizar/ })),
    );
    expect(onReveal).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByTestId("revealed-secret").textContent).toContain(
        "OPENSSH PRIVATE KEY",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /Ocultar/ }));
    await waitFor(() =>
      expect(screen.queryByTestId("revealed-secret")).toBeNull(),
    );
    expect(document.body.innerHTML).not.toContain("OPENSSH PRIVATE KEY");
  });

  it("F10: OpenSSH truncada depois do bloco público é recusada ao carregar (não aparece como carregada)", async () => {
    const body = ED25519_PRIVATE.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
    const cut = Buffer.from(body, "base64").subarray(0, 94).toString("base64");
    const truncated = `-----BEGIN OPENSSH PRIVATE KEY-----\n${cut}\n-----END OPENSSH PRIVATE KEY-----\n`;
    render(<Harness />);
    await act(async () => fireEvent.paste(textarea(), { clipboardData: { getData: () => truncated } }));
    expect(screen.getByRole("alert").textContent).toContain("corrompida");
    expect(screen.queryByText("Chave carregada")).toBeNull();
  });

  it("F10: com a inspeção do servidor, toda chave é confirmada por ela; recusa do servidor mantém o campo vazio", async () => {
    const inspect = vi.fn(async () => {
      throw new Error("Não foi possível ler a chave privada: envie a chave de novo (OpenSSH ou PEM)");
    });
    render(<Harness inspect={inspect} />);
    await act(async () => fireEvent.paste(textarea(), { clipboardData: { getData: () => ED25519_PRIVATE } }));
    await waitFor(() => expect(inspect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Não foi possível ler a chave privada"));
    expect(screen.queryByText("Chave carregada")).toBeNull();
  });
});
