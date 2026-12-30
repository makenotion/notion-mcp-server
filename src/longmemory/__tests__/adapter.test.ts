import { describe, expect, it } from "vitest";

import {
  LongMemoryAdapter,
  LongMemoryUnavailableError,
  LongMemoryUsageError,
} from "../adapter";

interface FakeIngest {
  text: string;
  user_id: string;
}

function createFakeSdk() {
  const state = {
    createMemoryOptions: [] as Array<Record<string, unknown> | undefined>,
    ingests: [] as FakeIngest[],
    closes: 0,
  };

  const loadModule = async () => ({
    createMemory: async (options?: Record<string, unknown>) => {
      state.createMemoryOptions.push(options);
      return {
        ingest: async (input: FakeIngest) => {
          state.ingests.push(input);
          return { stored: true };
        },
        recall: async () => ({ evidence: [] }),
        close: async () => {
          state.closes += 1;
        },
      };
    },
  });

  return { state, loadModule };
}

describe("LongMemoryAdapter", () => {
  it("defaults to an untargeted createMemory call when no config is given", async () => {
    const { state, loadModule } = createFakeSdk();
    const adapter = await LongMemoryAdapter.open({ loadModule });

    await adapter.ingest("I prefer TypeScript", "alice");

    expect(state.createMemoryOptions).toEqual([undefined]);
    expect(state.ingests).toEqual([
      { text: "I prefer TypeScript", user_id: "alice" },
    ]);
  });

  it("forwards tenant and user scope to createMemory and ingest", async () => {
    const { state, loadModule } = createFakeSdk();
    const adapter = await LongMemoryAdapter.open({
      tenant_id: "acme",
      user_id: "alice",
      loadModule,
    });

    await adapter.ingest("I prefer TypeScript");

    expect(state.createMemoryOptions).toEqual([
      { tenant_id: "acme", user_id: "alice" },
    ]);
    expect(state.ingests).toEqual([
      { text: "I prefer TypeScript", user_id: "alice" },
    ]);
  });

  it("rejects with install guidance when the optional package is missing", async () => {
    const adapter = LongMemoryAdapter.open({
      loadModule: async () => {
        throw new Error("Cannot find module 'longmemory'");
      },
    });

    await expect(adapter).rejects.toBeInstanceOf(LongMemoryUnavailableError);
    await expect(adapter).rejects.toThrow(/npm install longmemory/);
  });

  it("rejects modules without the verified createMemory export", async () => {
    const adapter = LongMemoryAdapter.open({
      loadModule: async () => ({ create_memory: () => undefined }),
    });

    await expect(adapter).rejects.toBeInstanceOf(LongMemoryUnavailableError);
    await expect(adapter).rejects.toThrow(/createMemory/);
  });

  it("requires an explicit db_path for the sqlite store before loading the SDK", async () => {
    let loads = 0;
    const adapter = LongMemoryAdapter.open({
      store: "sqlite",
      loadModule: async () => {
        loads += 1;
        return {};
      },
    });

    await expect(adapter).rejects.toBeInstanceOf(LongMemoryUsageError);
    await expect(adapter).rejects.toThrow(/db_path/);
    expect(loads).toBe(0);
  });

  it("requires a user scope before ingesting", async () => {
    const { state, loadModule } = createFakeSdk();
    const adapter = await LongMemoryAdapter.open({ loadModule });

    await expect(adapter.ingest("I prefer TypeScript")).rejects.toBeInstanceOf(
      LongMemoryUsageError,
    );
    await expect(adapter.ingest("I prefer TypeScript")).rejects.toThrow(
      /user_id/,
    );
    await expect(adapter.ingest("   ", "alice")).rejects.toThrow(/non-empty/);

    expect(state.ingests).toEqual([]);
  });

  it("closes once and refuses further use", async () => {
    const { state, loadModule } = createFakeSdk();
    const adapter = await LongMemoryAdapter.open({
      user_id: "alice",
      loadModule,
    });

    await adapter.close();
    await adapter.close();

    expect(state.closes).toBe(1);
    await expect(adapter.ingest("I prefer TypeScript")).rejects.toThrow(
      /already closed/,
    );
    await expect(adapter.recall("What language?")).rejects.toThrow(
      /already closed/,
    );
  });

  it("ingests and recalls through the real longmemory package", async () => {
    const adapter = await LongMemoryAdapter.open({ user_id: "alice" });

    try {
      await adapter.ingest("I prefer TypeScript");
      const result = await adapter.recall("What language?", "strict");

      expect(result).toBeDefined();
      expect(result).not.toBeNull();
    } finally {
      await adapter.close();
    }
  });
});
