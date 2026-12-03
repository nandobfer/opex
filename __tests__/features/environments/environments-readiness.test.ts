import { beforeEach, describe, expect, it, vi } from "vitest";

/** OPE-241: com o Servidor do Opex sem prontidão, a lista não roda comandos e mostra o motivo; adotar recusa com 409. */

const h = vi.hoisted(() => ({ serverAvailable: false }));
const REASON = "Envie a chave SSH para gerenciar ambientes neste servidor";

vi.mock("@/lib/db", () => ({
  dbConnect: vi.fn(),
  recordAudit: vi.fn(),
  AcaoAuditoria: { ATUALIZAR: "ATUALIZAR", CRIAR: "CRIAR" },
}));
vi.mock("@/features/environments/server/models", async () => {
  const { memoryModel } = await import("../../helpers/memory-model");
  return {
    Environment: memoryModel(),
    EnvironmentDeploy: memoryModel(),
    EnvironmentComposeVersion: memoryModel(),
    EnvironmentServer: memoryModel(),
    environmentsDb: async () => {},
  };
});
vi.mock("@/features/environments/server/settings", async () => {
  const { DEFAULT_ENVIRONMENTS_SETTINGS } =
    await import("@/features/environments/schemas");
  const targets = {
    server: { machine: "server", context: "ctx", builder: "bld" },
    pc: { machine: "pc", context: "ctx", builder: "bld" },
  };
  return {
    envLog: { info: vi.fn(), warn: vi.fn() },
    runEnvHost: vi.fn(),
    publishEnvironment: vi.fn(),
    loadEnvironmentsSettings: async () => DEFAULT_ENVIRONMENTS_SETTINGS,
    machineAccess: async () => ({
      targets,
      pcAvailable: false,
      pcReason: h.serverAvailable ? "Túnel fechado" : REASON,
      serverAvailable: h.serverAvailable,
      serverReason: h.serverAvailable ? null : REASON,
      serverId: "srv-opex",
    }),
  };
});
vi.mock("@/lib/db/models/Agentic", () => ({
  AgenticWorkbench: {
    find: () => ({ select: () => ({ lean: async () => [] }) }),
  },
}));
vi.mock("@/features/local-docker/server/models", () => ({
  LocalDockerPreview: {
    find: () => ({ select: () => ({ lean: async () => [] }) }),
  },
}));

import { Environment } from "@/features/environments/server/models";
import {
  adoptProject,
  listEnvironments,
} from "@/features/environments/server/service";

const envs = Environment as unknown as {
  docs: Record<string, unknown>[];
  create: (doc: Record<string, unknown>) => Promise<unknown>;
};

beforeEach(async () => {
  envs.docs.length = 0;
  h.serverAvailable = false;
  await envs.create({
    name: "Loja",
    slug: "loja",
    source: {
      kind: "central",
      centralId: "c1",
      ref: "main",
      composeFile: "docker-compose.yml",
      services: [],
      projectName: "loja",
    },
    env: [],
    ports: [],
    buildOn: "server",
    runOn: "server",
    deployedOn: { buildOn: "server", runOn: "server" },
    lastDeployId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
});

describe("Servidor do Opex sem prontidão", () => {
  it("a lista não roda nenhum comando: os ambientes vêm sem containers e com o motivo", async () => {
    const run = vi.fn();
    const list = await listEnvironments(run);
    expect(run).not.toHaveBeenCalled();
    expect(list).toMatchObject({
      serverAvailable: false,
      serverReason: REASON,
      serverId: "srv-opex",
      pcAvailable: false,
      unmanaged: [],
    });
    expect(list.items).toHaveLength(1);
    expect(list.items[0]!.services).toEqual([]);
  });

  it("adotar recusa com 409 e o motivo", async () => {
    await expect(
      adoptProject(
        { machine: "server", projectName: "crm", name: "CRM", slug: "crm" },
        "local",
        vi.fn(),
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: "ENV_SERVER_NOT_READY",
      message: REASON,
    });
  });
});
