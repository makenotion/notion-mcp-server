/**
 * Optional LongMemory integration.
 *
 * Nothing here loads the `longmemory` package until `LongMemoryAdapter.open()` is
 * called by code that explicitly opts in, so the default Notion MCP Server path is
 * unchanged. Upstream project: https://github.com/CaviraOSS/LongMemory
 *
 * Only the verified public surface is used: `createMemory`, `ingest`, `recall`
 * and `close`.
 */

export type LongMemoryStore = "sqlite";

export interface LongMemoryConfig {
  /** Omit for the in-memory default; only the verified SQLite store is exposed. */
  store?: LongMemoryStore;
  /** SQLite database file; required when `store` is set to `"sqlite"`. */
  db_path?: string;
  /** Tenant scope forwarded to `createMemory`. */
  tenant_id?: string;
  /** Default user scope for `ingest`. */
  user_id?: string;
}

export type LongMemoryModuleLoader = () => Promise<unknown>;

export interface LongMemoryAdapterOptions extends LongMemoryConfig {
  /**
   * Overrides the lazy `import("longmemory")`; lets callers supply an already
   * loaded module and lets tests exercise the missing-dependency path.
   */
  loadModule?: LongMemoryModuleLoader;
}

/** The optional dependency is absent or does not look like the verified package. */
export class LongMemoryUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LongMemoryUnavailableError";
  }
}

/** Configuration or call-site misuse, e.g. a missing user scope. */
export class LongMemoryUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LongMemoryUsageError";
  }
}

interface LongMemoryMemoryHandle {
  ingest(input: { text: string; user_id: string }): Promise<unknown>;
  recall(input: { text: string; mode: "strict" }): Promise<unknown>;
  close(): Promise<void>;
}

type CreateMemory = (options?: Record<string, unknown>) => Promise<unknown>;

const defaultModuleLoader: LongMemoryModuleLoader = () => import("longmemory");

const STRING_OPTION_KEYS = ["db_path", "tenant_id", "user_id"] as const;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validateConfig(options: LongMemoryConfig): void {
  if (options.store !== undefined && options.store !== "sqlite") {
    throw new LongMemoryUsageError(
      `Unsupported longmemory store "${String(options.store)}"; only "sqlite" is verified.`,
    );
  }
  if (
    options.store === "sqlite" &&
    (options.db_path === undefined || options.db_path.trim() === "")
  ) {
    throw new LongMemoryUsageError(
      'longmemory store "sqlite" requires an explicit db_path.',
    );
  }
  for (const key of STRING_OPTION_KEYS) {
    const value = options[key];
    if (value !== undefined && value.trim() === "") {
      throw new LongMemoryUsageError(
        `longmemory option "${key}" must not be empty.`,
      );
    }
  }
}

function toSdkOptions(
  options: LongMemoryConfig,
): Record<string, unknown> | undefined {
  const sdkOptions: Record<string, unknown> = {};
  if (options.store !== undefined) sdkOptions.store = options.store;
  if (options.db_path !== undefined) sdkOptions.db_path = options.db_path;
  if (options.tenant_id !== undefined) sdkOptions.tenant_id = options.tenant_id;
  if (options.user_id !== undefined) sdkOptions.user_id = options.user_id;
  return Object.keys(sdkOptions).length === 0 ? undefined : sdkOptions;
}

function readCreateMemory(module: unknown): CreateMemory {
  if (typeof module === "object" && module !== null) {
    const candidate = (module as Record<string, unknown>).createMemory;
    if (typeof candidate === "function") {
      return candidate as CreateMemory;
    }
  }
  throw new LongMemoryUnavailableError(
    'The installed "longmemory" package does not export createMemory; check the longmemory version.',
  );
}

function isMemoryHandle(value: unknown): value is LongMemoryMemoryHandle {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const handle = value as Record<string, unknown>;
  return (
    typeof handle.ingest === "function" &&
    typeof handle.recall === "function" &&
    typeof handle.close === "function"
  );
}

async function loadMemoryHandle(
  loader: LongMemoryModuleLoader,
  sdkOptions: Record<string, unknown> | undefined,
): Promise<LongMemoryMemoryHandle> {
  let module: unknown;
  try {
    module = await loader();
  } catch (error) {
    throw new LongMemoryUnavailableError(
      `The optional "longmemory" package could not be loaded. Run "npm install longmemory" to enable this integration. Cause: ${describeError(error)}`,
    );
  }

  const handle = await readCreateMemory(module)(sdkOptions);
  if (!isMemoryHandle(handle)) {
    throw new LongMemoryUnavailableError(
      'The "longmemory" package returned an unexpected memory handle; expected ingest, recall and close.',
    );
  }
  return handle;
}

/**
 * Thin, opt-in wrapper around a longmemory memory handle. Tenant and user scope are
 * passed through untouched so stored memories stay isolated per tenant and user.
 */
export class LongMemoryAdapter {
  private closed = false;

  private constructor(
    private readonly memory: LongMemoryMemoryHandle,
    private readonly defaultUserId: string | undefined,
  ) {}

  static async open(
    options: LongMemoryAdapterOptions = {},
  ): Promise<LongMemoryAdapter> {
    validateConfig(options);
    const memory = await loadMemoryHandle(
      options.loadModule ?? defaultModuleLoader,
      toSdkOptions(options),
    );
    return new LongMemoryAdapter(memory, options.user_id);
  }

  async ingest(text: string, userId?: string): Promise<void> {
    this.ensureOpen();
    if (text.trim() === "") {
      throw new LongMemoryUsageError(
        "longmemory ingestion requires non-empty text.",
      );
    }
    const scopedUserId = userId ?? this.defaultUserId;
    if (scopedUserId === undefined || scopedUserId.trim() === "") {
      throw new LongMemoryUsageError(
        "longmemory ingestion requires a user_id, on the adapter config or per call.",
      );
    }
    await this.memory.ingest({ text, user_id: scopedUserId });
  }

  /** The result shape is owned by longmemory; the adapter does not reshape it. */
  async recall(text: string, mode: "strict" = "strict"): Promise<unknown> {
    this.ensureOpen();
    if (text.trim() === "") {
      throw new LongMemoryUsageError("longmemory recall requires non-empty text.");
    }
    return this.memory.recall({ text, mode });
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    await this.memory.close();
  }

  private ensureOpen(): void {
    if (this.closed) {
      throw new LongMemoryUsageError("This longmemory adapter is already closed.");
    }
  }
}
