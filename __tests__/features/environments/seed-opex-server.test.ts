import { beforeEach, describe, expect, it, vi } from "vitest";
import { ED25519_FINGERPRINT, ED25519_PRIVATE } from "../../helpers/ssh-keys";

/**
 * OPE-241: migração do Servidor do Opex — com o SSH da integração do OpenCode (cópia independente da chave e as
 * configurações de Ambientes) ou incompleto sem ele. Só cria: nada que já existe muda.
 */

const h = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn() }));

vi.mock("@nandobfer/integracoes/mongoose", async () => {
  const { memoryModel } = await import("../../helpers/memory-model");
  return { Integration: memoryModel() };
});
vi.mock("@/features/environments/server/models", async () => {
  const { memoryModel } = await import("../../helpers/memory-model");
  return { EnvironmentServer: memoryModel(), EnvironmentsState: memoryModel() };
});
vi.mock("@/lib/crypto/secretBox", () => ({
  isEncryptedSecret: (value: unknown) =>
    Boolean(value && typeof value === "object" && "c" in (value as object)),
  encryptSecret: (plain: string) => ({ v: 1, c: `novo:${plain}` }),
  decryptSecret: (box: { c: string }) => {
    if (box.c === "quebrada") throw new Error("falha ao decifrar");
    return box.c.replace(/^novo:/, "");
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.warn, info: h.info } }));

import { Integration } from "@nandobfer/integracoes/mongoose";
import {
  EnvironmentServer,
  EnvironmentsState,
} from "@/features/environments/server/models";
import { seedOpexEnvironmentServer } from "@/lib/db/migrations/seed-opex-environment-server";
import { serverReadiness } from "@/features/environments/server-view";

type Store = {
  docs: Record<string, unknown>[];
  create: (doc: Record<string, unknown>) => Promise<unknown>;
};
const integrations = Integration as unknown as Store;
const servers = EnvironmentServer as unknown as Store;
const states = EnvironmentsState as unknown as Store;

const KEY_BOX = { v: 1, c: ED25519_PRIVATE };

beforeEach(() => {
  for (const store of [integrations, servers, states]) store.docs.length = 0;
  vi.clearAllMocks();
});

describe("seed-opex-environment-server", () => {
  it("cria o Servidor do Opex com o SSH da integração e as configurações de Ambientes, sem alterar nada", async () => {
    await integrations.create({
      integrationId: "ai_opencode",
      publicValues: {
        sshHost: "192.168.0.64",
        sshPort: 2222,
        sshUser: "burgos",
        sshHostFingerprint:
          "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      },
      secretValues: { sshPrivateKey: KEY_BOX },
    });
    await states.create({
      key: "default",
      settings: {
        baseDir: "envs",
        registryPort: 5055,
        keepTags: 7,
        portLinkHost: "10.0.0.1",
      },
    });
    const before = JSON.stringify([integrations.docs, states.docs]);

    expect(await seedOpexEnvironmentServer()).toBe("created");
    expect(servers.docs).toHaveLength(1);
    expect(servers.docs[0]).toMatchObject({
      kind: "opex",
      name: "Servidor do Opex",
      host: "192.168.0.64",
      port: 2222,
      username: "burgos",
      authKind: "key",
      hostFingerprint: "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      keyInfo: {
        type: "ed25519",
        fingerprint: ED25519_FINGERPRINT,
        fileName: null,
        encrypted: false,
      },
      settings: {
        baseDir: "envs",
        registryPort: 5055,
        keepTags: 7,
        portLinkHost: "10.0.0.1",
      },
    });
    // Caixa nova (independente da integração): trocar uma não muda a outra.
    expect(servers.docs[0]!.privateKey).not.toBe(KEY_BOX);
    expect(servers.docs[0]!.privateKey).toEqual({
      v: 1,
      c: `novo:${ED25519_PRIVATE}`,
    });
    expect(JSON.stringify([integrations.docs, states.docs])).toBe(before);
    expect(h.warn).not.toHaveBeenCalled();
  });

  it("sem SSH na integração: nasce incompleto (sem chave nem identidade), com os padrões, e avisa só o que falta", async () => {
    await integrations.create({
      integrationId: "ai_opencode",
      publicValues: { baseUrl: "http://10.1.1.1:5050" },
      secretValues: {},
    });
    expect(await seedOpexEnvironmentServer()).toBe("created");
    expect(servers.docs[0]).toMatchObject({
      host: "10.1.1.1",
      username: null,
      privateKey: null,
      keyInfo: null,
      hostFingerprint: null,
      settings: {
        baseDir: "opex-envs",
        registryPort: 5050,
        keepTags: 5,
        portLinkHost: "",
      },
    });
    expect(h.warn).toHaveBeenCalledWith(
      { missing: ["usuário", "chave privada"] },
      expect.any(String),
    );
    expect(JSON.stringify(h.warn.mock.calls)).not.toContain("PRIVATE KEY");
    // F12: do servidor migrado ao aviso exibido — a orientação inclui a chave, mesmo faltando host e usuário.
    const doc = servers.docs[0]! as { host: string | null; username: string | null; privateKey: unknown; password: unknown; hostFingerprint: string | null };
    const { reason } = serverReadiness({ host: doc.host, username: doc.username, authKind: "key", hasPassword: Boolean(doc.password), hasPrivateKey: Boolean(doc.privateKey), hostFingerprint: doc.hostFingerprint, hostKeyMismatch: null });
    expect(reason).toContain("Envie a chave SSH para gerenciar ambientes neste servidor");
  });

  it("chave que não decifra: incompleto, sem quebrar a migração", async () => {
    await integrations.create({
      integrationId: "ai_opencode",
      publicValues: { sshHost: "h", sshUser: "u" },
      secretValues: { sshPrivateKey: { v: 1, c: "quebrada" } },
    });
    expect(await seedOpexEnvironmentServer()).toBe("created");
    expect(servers.docs[0]).toMatchObject({ privateKey: null, keyInfo: null });
  });

  it("rodar de novo não muda nada (o servidor já existe)", async () => {
    await integrations.create({
      integrationId: "ai_opencode",
      publicValues: { sshHost: "a", sshUser: "u" },
      secretValues: { sshPrivateKey: KEY_BOX },
    });
    await seedOpexEnvironmentServer();
    const first = JSON.stringify(servers.docs);
    integrations.docs[0]!.publicValues = { sshHost: "outro", sshUser: "x" };
    expect(await seedOpexEnvironmentServer()).toBe("exists");
    expect(JSON.stringify(servers.docs)).toBe(first);
  });

  it("falha de banco é relançada (a migração não fica marcada como feita)", async () => {
    const failing = vi
      .spyOn(servers, "create")
      .mockRejectedValueOnce(new Error("conexão perdida"));
    await expect(seedOpexEnvironmentServer()).rejects.toThrow(
      "conexão perdida",
    );
    failing.mockRestore();
  });
});
