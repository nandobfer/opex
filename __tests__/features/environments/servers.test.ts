import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ENVIRONMENTS_SETTINGS } from "@/features/environments/schemas";
import { serverTargetKey, type EnvironmentServerInput } from "@/features/environments/server-schemas";
import {
  ED25519_FINGERPRINT,
  ED25519_LOCKED_PASSPHRASE,
  ED25519_LOCKED_PRIVATE,
  ED25519_PRIVATE,
  ED25519_PUBLIC,
} from "../../helpers/ssh-keys";

/**
 * OPE-241: servidores dos ambientes — o padrão não sai, servidor em uso não sai, segredos cifrados que nunca vão
 * para DTO/auditoria/evento, regras de edição (segredo vazio mantém, host novo limpa a identidade, trocar o tipo
 * apaga a credencial antiga), Visualizar auditado e o Testar conexão.
 */

const h = vi.hoisted(() => ({
  audit: vi.fn<(entry: Record<string, unknown>) => Promise<void>>(
    async () => {},
  ),
  auditStrict: vi.fn<(entry: Record<string, unknown>) => Promise<void>>(
    async () => {},
  ),
  publish: vi.fn(async () => {}),
  publishEnvironment: vi.fn(async () => {}),
  probe: vi.fn(),
  connect: vi.fn(),
  exec: vi.fn(),
  end: vi.fn(),
  invalidate: vi.fn(),
  LostError: class HostConnectionLostError extends Error {},
}));

vi.mock("@/features/environments/server/models", async () => {
  const { memoryModel } = await import("../../helpers/memory-model");
  return {
    Environment: memoryModel(),
    EnvironmentDeploy: memoryModel(),
    EnvironmentServer: memoryModel(),
    environmentsDb: async () => {},
  };
});
vi.mock("@/lib/db", () => ({
  recordAudit: h.audit,
  recordAuditStrict: h.auditStrict,
  AcaoAuditoria: {
    CRIAR: "CRIAR",
    ATUALIZAR: "ATUALIZAR",
    EXCLUIR: "EXCLUIR",
    REVELAR_SEGREDO: "REVELAR_SEGREDO",
  },
}));
vi.mock("@/lib/crypto/secretBox", () => ({
  encryptSecret: (plain: string) => ({
    v: 1,
    sealed: Buffer.from(plain).toString("hex"),
  }),
  decryptSecret: (box: { sealed: string }) =>
    Buffer.from(box.sealed, "hex").toString(),
}));
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: h.publish }));
vi.mock("@/lib/db/migrations/seed-opex-environment-server", () => ({
  seedOpexEnvironmentServer: async () => "exists",
}));
vi.mock("@/features/environments/server/settings", () => ({
  envLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  publishEnvironment: h.publishEnvironment,
}));
vi.mock("@/features/environments/server/ssh-client", () => ({
  probeHostFingerprint: h.probe,
  connectSsh: h.connect,
  execOnClient: h.exec,
  HostKeyMismatchError: class extends Error {},
  HostConnectionLostError: h.LostError,
}));
vi.mock("@/features/environments/server/ssh-runner", () => ({
  createSshRunner: () => vi.fn(),
  invalidateSshConnection: h.invalidate,
  wrapCommand: (command: string) => ({ command: "wrapped", stdin: command }),
}));

import {
  Environment,
  EnvironmentDeploy,
  EnvironmentServer,
} from "@/features/environments/server/models";
import {
  createServer,
  deleteServer,
  getServer,
  listServers,
  recordHostKeyMismatch,
  targetDestination,
  revealServerSecret,
  testServerConnection,
  updateServer,
} from "@/features/environments/server/servers";

type Store = {
  docs: Record<string, unknown>[];
  create: (doc: Record<string, unknown>) => Promise<{ _id: unknown }>;
};
const servers = EnvironmentServer as unknown as Store;
const envs = Environment as unknown as Store;
const deploys = EnvironmentDeploy as unknown as Store;
const seal = (plain: string) => ({
  v: 1,
  sealed: Buffer.from(plain).toString("hex"),
});
const TRUSTED = "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OTHER = "SHA256:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

let opexId: string;

const input = (
  overrides: Partial<EnvironmentServerInput> = {},
): EnvironmentServerInput => {
  const value: EnvironmentServerInput = {
    name: "VPS",
    host: "10.0.0.9",
    port: 22,
    username: "deploy",
    authKind: "key",
    password: "",
    privateKey: "",
    privateKeyFileName: null,
    passphrase: "",
    hostFingerprint: TRUSTED,
    settings: DEFAULT_ENVIRONMENTS_SETTINGS,
    ...overrides,
  };
  // A tela manda o destino que confirmou a impressão (o próprio host:porta do rascunho).
  return "hostFingerprintTarget" in overrides ? value : { ...value, hostFingerprintTarget: serverTargetKey(value.host, value.port) };
};

beforeEach(async () => {
  servers.docs.length = 0;
  envs.docs.length = 0;
  deploys.docs.length = 0;
  vi.clearAllMocks();
  const now = new Date("2026-12-01T00:00:00Z");
  const opex = await servers.create({
    kind: "opex",
    name: "Servidor do Opex",
    host: "192.168.0.64",
    port: 22,
    username: "burgos",
    authKind: "key",
    password: null,
    privateKey: seal(ED25519_PRIVATE),
    passphrase: null,
    keyInfo: {
      type: "ed25519",
      fingerprint: ED25519_FINGERPRINT,
      fileName: null,
      encrypted: false,
    },
    hostFingerprint: TRUSTED,
    hostKeyMismatch: null,
    identityRevision: 0,
    lastTest: null,
    settings: DEFAULT_ENVIRONMENTS_SETTINGS,
    createdAt: now,
    updatedAt: now,
  });
  opexId = String(opex._id);
  await envs.create({ name: "Loja", slug: "loja" });
});

const everythingPublished = () =>
  JSON.stringify([
    h.audit.mock.calls,
    h.publish.mock.calls,
    h.publishEnvironment.mock.calls,
  ]);

describe("servidores dos ambientes", () => {
  it("lista o Servidor do Opex primeiro, com os ambientes sem servidor contados nele e sem segredos no DTO", async () => {
    await createServer(input({ privateKey: ED25519_PRIVATE }), "local");
    const list = await listServers();
    expect(list.map((item) => item.name)).toEqual(["Servidor do Opex", "VPS"]);
    expect(list[0]).toMatchObject({
      isDefault: true,
      environmentCount: 1,
      environments: [{ name: "Loja" }],
      readiness: "ready",
      hasPrivateKey: true,
    });
    expect(list[1]).toMatchObject({
      environmentCount: 0,
      keyInfo: { type: "ed25519", fingerprint: ED25519_FINGERPRINT },
    });
    expect(JSON.stringify(list)).not.toMatch(/PRIVATE KEY|sealed/);
  });

  it("o Servidor do Opex não pode ser removido (422)", async () => {
    await expect(deleteServer(opexId, "local")).rejects.toMatchObject({
      status: 422,
      code: "ENV_SERVER_DEFAULT",
    });
    expect(servers.docs).toHaveLength(1);
  });

  it("servidor em uso é recusado (409) com a lista dos ambientes; livre é removido e auditado", async () => {
    const vps = await createServer(
      input({ privateKey: ED25519_PRIVATE }),
      "local",
    );
    await envs.create({ name: "CRM", slug: "crm", serverId: vps.id });
    await expect(deleteServer(vps.id, "local")).rejects.toMatchObject({
      status: 409,
      code: "ENV_SERVER_IN_USE",
      details: { environments: [expect.objectContaining({ name: "CRM" })] },
    });
    envs.docs.splice(
      envs.docs.findIndex((env) => env.slug === "crm"),
      1,
    );
    await deleteServer(vps.id, "local");
    expect(servers.docs.map((doc) => doc.kind)).toEqual(["opex"]);
    expect(h.audit).toHaveBeenLastCalledWith(
      expect.objectContaining({ acao: "EXCLUIR", entidade: "Servidor" }),
    );
    expect(h.publish).toHaveBeenLastCalledWith("environment-servers-updated", {
      id: vps.id,
      action: "deleted",
    });
    expect(h.invalidate).toHaveBeenCalledWith(vps.id);
  });

  it("OPE-242 (F1): troca salva e ainda não implantada, origem pendente ou deploy em andamento seguram a remoção", async () => {
    const vps = await createServer(input({ privateKey: ED25519_PRIVATE }), "local");
    // Salvo em outro servidor (B), mas ainda no ar neste (A = vps).
    const loja = (await envs.create({ name: "Loja", slug: "loja", serverId: "b".repeat(24), deployedOn: { buildOn: "server", runOn: "server", serverId: vps.id } })) as unknown as Record<string, unknown>;
    const saved = () => envs.docs.find((doc) => String(doc._id) === String(loja._id))!;
    await expect(deleteServer(vps.id, "local")).rejects.toMatchObject({ status: 409, code: "ENV_SERVER_IN_USE", details: { environments: [expect.objectContaining({ name: "Loja" })] } });
    // Já implantado em B, mas o mover falhou antes de derrubar A.
    saved().deployedOn = { buildOn: "server", runOn: "server", serverId: "b".repeat(24) };
    saved().pendingOrigin = { serverId: vps.id, runOn: "server" };
    await expect(deleteServer(vps.id, "local")).rejects.toMatchObject({ code: "ENV_SERVER_IN_USE" });
    // Um deploy em andamento com A como origem.
    saved().pendingOrigin = null;
    await deploys.create({ environmentId: String(saved()._id), status: "running", serverId: "b".repeat(24), fromServerId: vps.id });
    await expect(deleteServer(vps.id, "local")).rejects.toMatchObject({ code: "ENV_SERVER_IN_USE" });
    deploys.docs[0]!.status = "success";
    await deleteServer(vps.id, "local");
    expect(servers.docs.map((doc) => doc.kind)).toEqual(["opex"]);
  });

  it("criar exige a credencial; a chave pública é recusada", async () => {
    await expect(createServer(input(), "local")).rejects.toMatchObject({
      status: 422,
      code: "ENV_SERVER_CREDENTIAL_REQUIRED",
    });
    await expect(
      createServer(input({ privateKey: ED25519_PUBLIC }), "local"),
    ).rejects.toMatchObject({
      status: 422,
      code: "ENV_SERVER_KEY_INVALID",
      message: expect.stringContaining(".pub"),
    });
  });

  it("chave com senha exige a passphrase certa e grava as duas cifradas", async () => {
    await expect(
      createServer(input({ privateKey: ED25519_LOCKED_PRIVATE }), "local"),
    ).rejects.toMatchObject({ code: "ENV_SERVER_PASSPHRASE_REQUIRED" });
    await expect(
      createServer(
        input({ privateKey: ED25519_LOCKED_PRIVATE, passphrase: "errada" }),
        "local",
      ),
    ).rejects.toMatchObject({ code: "ENV_SERVER_PASSPHRASE_WRONG" });
    const vps = await createServer(
      input({
        privateKey: ED25519_LOCKED_PRIVATE,
        passphrase: ED25519_LOCKED_PASSPHRASE,
        privateKeyFileName: "id_ed25519",
      }),
      "local",
    );
    expect(vps).toMatchObject({
      hasPassphrase: true,
      keyInfo: { encrypted: true, fileName: "id_ed25519" },
    });
    expect(everythingPublished()).not.toContain(ED25519_LOCKED_PASSPHRASE);
  });

  it("editar com segredo vazio mantém o salvo; o DTO, a auditoria e os eventos nunca levam o segredo", async () => {
    const before = servers.docs[0]!.privateKey;
    const saved = await updateServer(
      opexId,
      input({ name: "Opex", host: "192.168.0.64", username: "burgos" }),
      "local",
    );
    expect(servers.docs[0]!.privateKey).toBe(before);
    expect(saved).toMatchObject({
      name: "Opex",
      hasPrivateKey: true,
      hostFingerprint: TRUSTED,
    });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        entidade: "Servidor",
        acao: "ATUALIZAR",
        depois: expect.objectContaining({
          credencial: {
            tipo: "key",
            chave: ED25519_FINGERPRINT,
            senha: null,
            passphrase: null,
          },
        }),
      }),
    );
    // O Servidor do Opex avisa também a lista de ambientes (links e prontidão).
    expect(h.publishEnvironment).toHaveBeenCalledWith(null, "settings");
    await updateServer(
      opexId,
      input({
        host: "192.168.0.64",
        username: "burgos",
        authKind: "password",
        password: "senha-super-secreta",
      }),
      "local",
    );
    expect(everythingPublished()).not.toMatch(
      /PRIVATE KEY|senha-super-secreta|sealed/,
    );
  });

  it("mudar host ou porta sem impressão nova limpa a identidade; com a impressão confiada no formulário, grava", async () => {
    const moved = await updateServer(
      opexId,
      input({ host: "192.168.0.65", username: "burgos" }),
      "local",
    );
    expect(moved).toMatchObject({
      hostFingerprint: null,
      readiness: "untrusted",
    });
    const trusted = await updateServer(
      opexId,
      input({
        host: "192.168.0.65",
        username: "burgos",
        hostFingerprint: OTHER,
      }),
      "local",
    );
    expect(trusted).toMatchObject({
      hostFingerprint: OTHER,
      readiness: "ready",
    });
  });

  it("trocar para senha exige a senha e apaga a chave salva", async () => {
    await expect(
      updateServer(
        opexId,
        input({
          host: "192.168.0.64",
          username: "burgos",
          authKind: "password",
        }),
        "local",
      ),
    ).rejects.toMatchObject({ code: "ENV_SERVER_CREDENTIAL_REQUIRED" });
    const saved = await updateServer(
      opexId,
      input({
        host: "192.168.0.64",
        username: "burgos",
        authKind: "password",
        password: "p4ss",
      }),
      "local",
    );
    expect(saved).toMatchObject({
      authKind: "password",
      hasPassword: true,
      hasPrivateKey: false,
      keyInfo: null,
    });
    expect(servers.docs[0]).toMatchObject({
      privateKey: null,
      passphrase: null,
    });
  });

  it("Visualizar decifra na hora, audita REVELAR_SEGREDO só com o nome do campo e não publica evento; vazio é 404", async () => {
    const revealed = await revealServerSecret(opexId, "privateKey", "local");
    expect(revealed).toEqual({ field: "privateKey", value: ED25519_PRIVATE });
    expect(h.auditStrict).toHaveBeenCalledWith({
      userId: "local",
      entidade: "Servidor",
      entidadeId: opexId,
      acao: "REVELAR_SEGREDO",
      depois: { campo: "privateKey" },
    });
    expect(JSON.stringify(h.auditStrict.mock.calls)).not.toContain("PRIVATE KEY");
    expect(h.publish).not.toHaveBeenCalled();
    await expect(
      revealServerSecret(opexId, "password", "local"),
    ).rejects.toMatchObject({ status: 404, code: "ENV_SERVER_SECRET_EMPTY" });
  });

  it("servidor sem chave fica incompleto com o motivo da especificação", async () => {
    servers.docs[0]!.privateKey = null;
    expect(await getServer(opexId)).toMatchObject({
      readiness: "incomplete",
      reason: "Envie a chave SSH para gerenciar ambientes neste servidor",
    });
  });
});

describe("Testar conexão", () => {
  const fakeClient = { end: h.end };
  const okExec = () => {
    h.exec.mockImplementation(async (_client: unknown, _line: string, { stdin: command }: { stdin: string }) => {
      if (command.startsWith("docker version"))
        return { exitCode: 0, output: "27.3.1" };
      if (command.startsWith("docker compose"))
        return { exitCode: 0, output: "2.30.3" };
      return { exitCode: 0, output: "writable" };
    });
  };

  it("primeira vez: mostra a impressão digital recebida e pede Confiar, sem autenticar", async () => {
    h.probe.mockResolvedValue(OTHER);
    const result = await testServerConnection({
      server: input({ privateKey: ED25519_PRIVATE, hostFingerprint: null }),
      serverId: null,
    });
    expect(result).toMatchObject({
      ok: false,
      needsTrust: true,
      mismatch: false,
      fingerprint: OTHER,
      code: "ENV_SERVER_UNTRUSTED",
    });
    expect(h.connect).not.toHaveBeenCalled();
  });

  it("confiando na impressão: conecta, roda docker version, compose version e confere a pasta base", async () => {
    h.probe.mockResolvedValue(OTHER);
    h.connect.mockResolvedValue(fakeClient);
    okExec();
    const result = await testServerConnection({
      server: input({ privateKey: ED25519_PRIVATE, hostFingerprint: null }),
      serverId: null,
      trustFingerprint: OTHER,
    });
    expect(result).toMatchObject({
      ok: true,
      docker: "27.3.1",
      compose: "2.30.3",
      recorded: false,
    });
    expect(result.steps.map((step) => step.label)).toEqual([
      "Conexão SSH",
      "Docker",
      "Docker Compose",
      "Pasta base",
    ]);
    expect(h.connect).toHaveBeenCalledWith(
      expect.objectContaining({ host: "10.0.0.9", auth: "key" }),
      OTHER,
    );
    expect(h.end).toHaveBeenCalled();
  });

  it("servidor salvo sem mudanças: o teste vira o último teste (com Docker ausente dizendo o que fazer)", async () => {
    h.probe.mockResolvedValue(TRUSTED);
    h.connect.mockResolvedValue(fakeClient);
    h.exec.mockImplementation(async (_client: unknown, _line: string, { stdin: command }: { stdin: string }) =>
      command.startsWith("docker")
        ? { exitCode: 127, output: "docker: command not found" }
        : { exitCode: 0, output: "writable" },
    );
    const result = await testServerConnection({
      server: input({
        name: "Servidor do Opex",
        host: "192.168.0.64",
        username: "burgos",
      }),
      serverId: opexId,
    });
    expect(result).toMatchObject({
      ok: false,
      code: "DOCKER_MISSING",
      recorded: true,
    });
    expect(servers.docs[0]!.lastTest).toMatchObject({
      ok: false,
      code: "DOCKER_MISSING",
    });
    expect(h.publish).toHaveBeenCalledWith("environment-servers-updated", {
      id: opexId,
      action: "tested",
    });
  });

  it("identidade mudou num servidor salvo: grava o aviso (as ações param) e pede para confiar de novo", async () => {
    h.probe.mockResolvedValue(OTHER);
    const result = await testServerConnection({
      server: input({ host: "192.168.0.64", username: "burgos" }),
      serverId: opexId,
    });
    expect(result).toMatchObject({
      mismatch: true,
      needsTrust: true,
      fingerprint: OTHER,
    });
    expect(servers.docs[0]!.hostKeyMismatch).toMatchObject({
      fingerprint: OTHER,
    });
    expect(await getServer(opexId)).toMatchObject({
      readiness: "host-key-mismatch",
      reason: expect.stringContaining(OTHER),
    });
    expect(h.connect).not.toHaveBeenCalled();
  });

  it("host inalcançável vira o passo com a mensagem acionável", async () => {
    h.probe.mockRejectedValue(
      Object.assign(
        new Error("Não foi possível alcançar 10.0.0.9:22: confira o host"),
        { status: 502, code: "SSH_UNREACHABLE" },
      ),
    );
    const result = await testServerConnection({
      server: input({ privateKey: ED25519_PRIVATE }),
      serverId: null,
    });
    expect(result).toMatchObject({
      ok: false,
      steps: [{ label: "Conexão SSH", ok: false }],
    });
  });
});

describe('OPE-241 — correções da revisão', () => {
  it('F6: auditoria do Visualizar não gravada → nada é revelado (503, sem o segredo na resposta)', async () => {
    h.auditStrict.mockRejectedValueOnce(new Error('falha ao gravar AuditLog'))
    const error = await revealServerSecret(opexId, 'privateKey', 'local').then(
      () => null,
      (failure: unknown) => failure,
    )
    expect(error).toMatchObject({ status: 503, code: 'ENV_SERVER_REVEAL_AUDIT_FAILED' })
    expect(JSON.stringify(error)).not.toContain('PRIVATE KEY')
    expect((error as Error).message).not.toContain('PRIVATE KEY')
  })

  it('F3: edição sobre versão antiga é recusada (409) — troca de credencial primeiro, edição de nome depois', async () => {
    const version = (await getServer(opexId)).updatedAt
    await updateServer(opexId, input({ host: '192.168.0.64', username: 'burgos', authKind: 'password', password: 'p4ss', expectedUpdatedAt: version }), 'local')
    await expect(updateServer(opexId, input({ name: 'Opex', host: '192.168.0.64', username: 'burgos', expectedUpdatedAt: version }), 'local')).rejects.toMatchObject({ status: 409, code: 'ENV_SERVER_CONFLICT' })
    expect(await getServer(opexId)).toMatchObject({ authKind: 'password', hasPassword: true, readiness: 'ready' })
  })

  it('F3: edição de nome primeiro, troca de credencial depois sobre a mesma versão → recusada; a chave continua', async () => {
    const version = (await getServer(opexId)).updatedAt
    await updateServer(opexId, input({ name: 'Opex', host: '192.168.0.64', username: 'burgos', expectedUpdatedAt: version }), 'local')
    await expect(updateServer(opexId, input({ host: '192.168.0.64', username: 'burgos', authKind: 'password', password: 'p4ss', expectedUpdatedAt: version }), 'local')).rejects.toMatchObject({ status: 409 })
    expect(await getServer(opexId)).toMatchObject({ name: 'Opex', authKind: 'key', hasPrivateKey: true, hasPassword: false, readiness: 'ready' })
  })

  it('F3: gravação concorrente entre a leitura e a escrita também é recusada (escrita condicionada ao updatedAt lido)', async () => {
    const original = servers.docs[0]!.updatedAt
    const update = (EnvironmentServer as unknown as { updateOne: (...args: unknown[]) => Promise<unknown> }).updateOne
    const spy = vi.spyOn(EnvironmentServer as unknown as { updateOne: (...args: unknown[]) => Promise<unknown> }, 'updateOne').mockImplementationOnce(async (...args: unknown[]) => {
      servers.docs[0]!.updatedAt = new Date('2026-12-02T00:00:00Z')
      servers.docs[0]!.authKind = 'password'
      return update(...args)
    })
    await expect(updateServer(opexId, input({ name: 'Opex', host: '192.168.0.64', username: 'burgos' }), 'local')).rejects.toMatchObject({ code: 'ENV_SERVER_CONFLICT' })
    expect(servers.docs[0]!.name).toBe('Servidor do Opex')
    spy.mockRestore()
    void original
  })

  it('F7: sucesso seguido de porta fechada no servidor salvo → o último teste passa a Falhou', async () => {
    h.probe.mockResolvedValue(TRUSTED)
    h.connect.mockResolvedValue({ end: h.end })
    h.exec.mockResolvedValue({ exitCode: 0, output: 'writable' })
    const saved = input({ name: 'Servidor do Opex', host: '192.168.0.64', username: 'burgos' })
    await testServerConnection({ server: saved, serverId: opexId })
    expect(servers.docs[0]!.lastTest).toMatchObject({ ok: true })
    h.probe.mockRejectedValueOnce(Object.assign(new Error('A porta 22 de 192.168.0.64 recusou a conexão'), { status: 502, code: 'SSH_PORT_CLOSED' }))
    const result = await testServerConnection({ server: saved, serverId: opexId })
    expect(result).toMatchObject({ ok: false, recorded: true })
    expect(servers.docs[0]!.lastTest).toMatchObject({ ok: false, message: expect.stringContaining('recusou a conexão') })
  })

  it('F7: salvar outro host descarta o último teste (era de outra configuração); só renomear, não', async () => {
    servers.docs[0]!.lastTest = { ok: true, at: new Date(), code: null, message: 'ok', docker: '27', compose: '2' }
    await updateServer(opexId, input({ name: 'Opex', host: '192.168.0.64', username: 'burgos' }), 'local')
    expect(servers.docs[0]!.lastTest).toMatchObject({ ok: true })
    await updateServer(opexId, input({ host: '10.1.1.1', username: 'burgos', hostFingerprint: OTHER }), 'local')
    expect(servers.docs[0]!.lastTest).toBeNull()
  })

  it('F12: instalação sem SSH (sem host, usuário nem chave) mostra o aviso da chave', async () => {
    Object.assign(servers.docs[0]!, { host: null, username: null, privateKey: null, keyInfo: null, hostFingerprint: null })
    const server = await getServer(opexId)
    expect(server.readiness).toBe('incomplete')
    expect(server.reason).toContain('Envie a chave SSH para gerenciar ambientes neste servidor')
    expect(server.reason).toContain('Informe o host e o usuário')
  })
})

describe('OPE-241 — correções da revisão (rodada 2)', () => {
  it('F5: impressão confiada para A não é gravada em B (Novo e Editar); com o destino confirmado, grava', async () => {
    await expect(createServer(input({ host: '10.0.0.10', privateKey: ED25519_PRIVATE, hostFingerprint: OTHER, hostFingerprintTarget: serverTargetKey('10.0.0.9', 22) }), 'local')).rejects.toMatchObject({ status: 422, code: 'ENV_SERVER_FINGERPRINT_UNCONFIRMED' })
    expect(servers.docs.filter((doc) => doc.kind === 'custom')).toHaveLength(0)
    await expect(updateServer(opexId, input({ host: '192.168.0.65', username: 'burgos', hostFingerprint: OTHER, hostFingerprintTarget: serverTargetKey('192.168.0.64', 22) }), 'local')).rejects.toMatchObject({ code: 'ENV_SERVER_FINGERPRINT_UNCONFIRMED' })
    await expect(updateServer(opexId, input({ host: '192.168.0.64', port: 2222, username: 'burgos', hostFingerprint: OTHER, hostFingerprintTarget: serverTargetKey('192.168.0.64', 22) }), 'local')).rejects.toMatchObject({ code: 'ENV_SERVER_FINGERPRINT_UNCONFIRMED' })
    expect(servers.docs[0]).toMatchObject({ host: '192.168.0.64', hostFingerprint: TRUSTED })
    expect(await updateServer(opexId, input({ host: '192.168.0.65', username: 'burgos', hostFingerprint: OTHER }), 'local')).toMatchObject({ host: '192.168.0.65', hostFingerprint: OTHER })
  })

  it('F7: conexão caída durante docker version num servidor que já conectou → o último teste passa a Falhou, com o passo', async () => {
    servers.docs[0]!.lastTest = { ok: true, at: new Date(), code: null, message: 'ok', docker: '27', compose: '2' }
    h.probe.mockResolvedValue(TRUSTED)
    h.connect.mockResolvedValue({ end: h.end })
    h.exec.mockRejectedValueOnce(new h.LostError())
    const result = await testServerConnection({ server: input({ name: 'Servidor do Opex', host: '192.168.0.64', username: 'burgos' }), serverId: opexId })
    expect(result).toMatchObject({ ok: false, code: 'SSH_CONNECTION_LOST', recorded: true })
    expect(result.steps.at(-1)).toMatchObject({ label: 'Docker', ok: false })
    expect(servers.docs[0]!.lastTest).toMatchObject({ ok: false, code: 'SSH_CONNECTION_LOST' })
    expect(h.end).toHaveBeenCalled()
    expect(h.publish).toHaveBeenCalledWith('environment-servers-updated', { id: opexId, action: 'tested' })
  })

  it('F13: divergência vista por um alvo antigo (job preso a A) não marca o servidor já salvo com B', async () => {
    const old = { identityRevision: 0, expected: TRUSTED }
    await updateServer(opexId, input({ host: '192.168.0.65', username: 'burgos', hostFingerprint: OTHER }), 'local')
    await recordHostKeyMismatch(opexId, 'SHA256:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', old)
    expect(servers.docs[0]!.hostKeyMismatch).toBeNull()
    expect(await getServer(opexId)).toMatchObject({ readiness: 'ready', hostFingerprint: OTHER })
  })

  it('F13: divergência vista pelo alvo atual continua parando o servidor', async () => {
    const current = { identityRevision: 0, expected: TRUSTED }
    await recordHostKeyMismatch(opexId, OTHER, current)
    expect(await getServer(opexId)).toMatchObject({ readiness: 'host-key-mismatch' })
  })
})

describe('OPE-241 — correções da revisão (rodada 3)', () => {
  it('F14: renomear (ou mudar as pastas) e depois o job ver outra chave no mesmo destino → a divergência é gravada', async () => {
    const seen = { identityRevision: 0, expected: TRUSTED }
    await updateServer(opexId, input({ name: 'Opex renomeado', host: '192.168.0.64', username: 'burgos', settings: { ...DEFAULT_ENVIRONMENTS_SETTINGS, keepTags: 9 } }), 'local')
    await recordHostKeyMismatch(opexId, OTHER, seen)
    expect(await getServer(opexId)).toMatchObject({ name: 'Opex renomeado', readiness: 'host-key-mismatch', reason: expect.stringContaining(OTHER) })
  })

  it('F14: trocar a porta (mesmo host) e depois o job antigo ver outra chave → o servidor novo continua pronto', async () => {
    const seen = { identityRevision: 0, expected: TRUSTED }
    await updateServer(opexId, input({ host: '192.168.0.64', port: 2222, username: 'burgos', hostFingerprint: OTHER }), 'local')
    await recordHostKeyMismatch(opexId, 'SHA256:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', seen)
    expect(await getServer(opexId)).toMatchObject({ readiness: 'ready', port: 2222 })
  })

  it('F2: o destino gravado no deploy inclui a impressão digital confiada (mesmo endereço com outra chave é outro destino)', () => {
    const creds = { host: 'opex.local', port: 22, username: 'burgos', auth: 'key' as const }
    const a = targetDestination({ creds, fingerprint: TRUSTED })
    const b = targetDestination({ creds, fingerprint: OTHER })
    expect(a).toContain('burgos@opex.local:22')
    expect(a).toContain(TRUSTED)
    expect(a).not.toBe(b)
  })
})

describe('OPE-241 — correções da revisão (rodada 4)', () => {
  it('F15: aviso pendente de A, depois A → B → A confiados de novo: o aviso antigo não bloqueia a identidade restabelecida', async () => {
    const pending = { identityRevision: 0, expected: TRUSTED }
    await updateServer(opexId, input({ host: '192.168.0.64', username: 'burgos', hostFingerprint: OTHER }), 'local')
    await updateServer(opexId, input({ host: '192.168.0.64', username: 'burgos', hostFingerprint: TRUSTED }), 'local')
    expect(servers.docs[0]).toMatchObject({ host: '192.168.0.64', port: 22, hostFingerprint: TRUSTED, identityRevision: 2 })
    await recordHostKeyMismatch(opexId, 'SHA256:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', pending)
    expect(servers.docs[0]!.hostKeyMismatch).toBeNull()
    expect(await getServer(opexId)).toMatchObject({ readiness: 'ready' })
  })

  it('F15: a revisão não muda com nome ou pastas, e sobe com host, porta ou impressão', async () => {
    await updateServer(opexId, input({ name: 'Outro nome', host: '192.168.0.64', username: 'burgos', settings: { ...DEFAULT_ENVIRONMENTS_SETTINGS, baseDir: 'envs' } }), 'local')
    expect(servers.docs[0]!.identityRevision).toBe(0)
    await updateServer(opexId, input({ host: '192.168.0.64', port: 2222, username: 'burgos', hostFingerprint: OTHER }), 'local')
    expect(servers.docs[0]!.identityRevision).toBe(1)
  })
})
