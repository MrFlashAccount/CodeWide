import { DatabaseSync } from "node:sqlite";
import { createCollection, IR, type LoadSubsetOptions } from "@tanstack/db";
import { afterEach, describe, expect, it } from "vitest";

import {
  createSqliteSyncRuntime,
  type SqliteDatabase,
  type SqliteExecutor,
  type SqliteValue,
} from "../src";

type Row = {
  groupId: string;
  id: string;
  ordinal: number;
  sealed: boolean;
  tag?: string | null;
};

const databases: DatabaseSync[] = [];

afterEach(() => {
  while (databases.length > 0) {
    databases.pop()?.close();
  }
});

function createDatabase(recordedSelects: string[] = []): SqliteDatabase {
  const database = new DatabaseSync(":memory:");
  databases.push(database);
  const executor = {
    async execute(sql: string, params: readonly SqliteValue[] = []) {
      const statement = database.prepare(sql);
      if (/^\s*(?:SELECT|PRAGMA|WITH)\b/i.test(sql)) {
        recordedSelects.push(sql);
        return { rows: statement.all(...(params as never[])) as Record<string, SqliteValue>[] };
      }
      statement.run(...(params as never[]));
      return { rows: [] };
    },
  };
  return {
    ...executor,
    async transaction<T>(operation: (tx: typeof executor) => Promise<T>): Promise<T> {
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = await operation(executor);
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function createRuntime(database: SqliteDatabase) {
  return createSqliteSyncRuntime<Row, string>({
    checkpointDelayMs: 1,
    columns: [
      { column: "group_id", property: "groupId", type: "TEXT" },
      { column: "ordinal", property: "ordinal", type: "INTEGER" },
      { column: "sealed", encode: (value) => (value ? 1 : 0), property: "sealed", type: "INTEGER" },
      { column: "tag", nullable: true, property: "tag", type: "TEXT" },
    ],
    database,
    getKey: (row) => row.id,
    id: "test-rows",
    indexes: [["groupId", "sealed", "ordinal"]],
    schemaVersion: 1,
    tableName: "test_rows",
  });
}

async function seed(
  runtime: ReturnType<typeof createRuntime>,
  rows: readonly Row[],
): Promise<void> {
  runtime.begin();
  for (const row of rows) {
    runtime.write({ type: "insert", value: row });
  }
  await runtime.commit({ durable: true });
}

describe("SQLite-backed TanStack sync runtime", () => {
  it("hydrates eager collections before ready and persists direct mutations", async () => {
    const database = createDatabase();
    const seedRuntime = createRuntime(database);
    const seedCollection = createCollection({
      getKey: (row: Row) => row.id,
      id: "eager-seed",
      sync: seedRuntime.sync,
      syncMode: "on-demand",
    });
    seedCollection.startSyncImmediate();
    await seed(seedRuntime, [{ groupId: "a", id: "row-1", ordinal: 1, sealed: true, tag: null }]);
    await seedRuntime.close();
    seedCollection.cleanup();

    const runtime = createSqliteSyncRuntime<Row, string>({
      checkpointDelayMs: 1,
      columns: [
        { column: "group_id", property: "groupId", type: "TEXT" },
        { column: "ordinal", property: "ordinal", type: "INTEGER" },
        {
          column: "sealed",
          encode: (value) => (value ? 1 : 0),
          property: "sealed",
          type: "INTEGER",
        },
        { column: "tag", nullable: true, property: "tag", type: "TEXT" },
      ],
      database,
      getKey: (row) => row.id,
      id: "test-rows",
      initialSync: "all",
      schemaVersion: 1,
      tableName: "test_rows",
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "eager-runtime",
      sync: runtime.sync,
      syncMode: "eager",
      ...runtime.mutations,
    });

    await collection.preload();
    expect(collection.toArray.map(({ id }) => id)).toEqual(["row-1"]);
    const transaction = collection.insert({
      groupId: "b",
      id: "row-2",
      ordinal: 2,
      sealed: true,
      tag: null,
    });
    await transaction.isPersisted.promise;
    expect((await runtime.query({})).map(({ id }) => id).sort()).toEqual(["row-1", "row-2"]);
    const update = collection.update("row-2", (draft) => {
      draft.ordinal = 3;
    });
    await update.isPersisted.promise;
    expect((await runtime.query({})).find(({ id }) => id === "row-2")?.ordinal).toBe(3);
    const deletion = collection.delete("row-1");
    await deletion.isPersisted.promise;
    expect((await runtime.query({})).map(({ id }) => id)).toEqual(["row-2"]);

    await runtime.close();
    collection.cleanup();
  });

  it("keeps an eager collection mutation pending until its failed checkpoint becomes durable", async () => {
    const base = createDatabase();
    let failWrites = false;
    let observeFailure!: () => void;
    const failureObserved = new Promise<void>((resolve) => {
      observeFailure = resolve;
    });
    const database: SqliteDatabase = {
      execute: base.execute,
      async transaction<T>(operation: (executor: SqliteExecutor) => Promise<T>) {
        if (failWrites) {
          throw new Error("disk unavailable");
        }
        return base.transaction(operation);
      },
    };
    const runtime = createSqliteSyncRuntime<Row, string>({
      checkpointRetry: { maxAttempts: 1 },
      columns: [{ column: "ordinal", property: "ordinal", type: "INTEGER" }],
      database,
      getKey: (row) => row.id,
      id: "eager-mutation-retry",
      initialSync: "all",
      onBackgroundError: () => {
        observeFailure();
      },
      schemaVersion: 1,
      subsetRetry: { baseDelayMs: 10, maxDelayMs: 10 },
      tableName: "eager_mutation_retry_rows",
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "eager-mutation-retry",
      sync: runtime.sync,
      syncMode: "eager",
      ...runtime.mutations,
    });
    await collection.preload();
    failWrites = true;

    const transaction = collection.insert({ groupId: "a", id: "row", ordinal: 1, sealed: true });
    let persisted = false;
    void transaction.isPersisted.promise.then(() => {
      persisted = true;
    });
    await failureObserved;
    expect(persisted).toBe(false);
    expect(collection.get("row")?.ordinal).toBe(1);

    failWrites = false;
    await transaction.isPersisted.promise;
    expect((await runtime.query({})).map(({ id }) => id)).toEqual(["row"]);

    await runtime.close();
    collection.cleanup();
  });

  it("runs bootstrap exactly once before the first resident snapshot", async () => {
    const database = createDatabase();
    let bootstrapCalls = 0;
    const createBootstrappedRuntime = () =>
      createSqliteSyncRuntime<Row, string>({
        bootstrap: {
          id: "legacy-v1",
          load: async () => {
            bootstrapCalls += 1;
            return [{ groupId: "a", id: "legacy", ordinal: 1, sealed: true, tag: null }];
          },
        },
        columns: [
          { column: "group_id", property: "groupId", type: "TEXT" },
          { column: "ordinal", property: "ordinal", type: "INTEGER" },
          {
            column: "sealed",
            encode: (value) => (value ? 1 : 0),
            property: "sealed",
            type: "INTEGER",
          },
          { column: "tag", nullable: true, property: "tag", type: "TEXT" },
        ],
        database,
        getKey: (row) => row.id,
        id: "bootstrapped-rows",
        initialSync: "all",
        schemaVersion: 1,
        tableName: "bootstrapped_rows",
      });

    const firstRuntime = createBootstrappedRuntime();
    const firstCollection = createCollection({
      getKey: (row: Row) => row.id,
      id: "bootstrap-first",
      sync: firstRuntime.sync,
      syncMode: "eager",
    });
    await firstCollection.preload();
    expect(firstCollection.toArray.map(({ id }) => id)).toEqual(["legacy"]);
    await firstRuntime.close();
    firstCollection.cleanup();

    await database.execute("DELETE FROM bootstrapped_rows");
    const secondRuntime = createBootstrappedRuntime();
    const secondCollection = createCollection({
      getKey: (row: Row) => row.id,
      id: "bootstrap-second",
      sync: secondRuntime.sync,
      syncMode: "eager",
    });
    await secondCollection.preload();
    expect(secondCollection.toArray).toEqual([]);
    expect(bootstrapCalls).toBe(1);
    await secondRuntime.close();
    secondCollection.cleanup();
  });

  it("pushes filtering, ordering and pagination into SQLite", async () => {
    const selects: string[] = [];
    const runtime = createRuntime(createDatabase(selects));
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "sql-pushdown",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await runtime.prepare();
    await seed(
      runtime,
      Array.from({ length: 100 }, (_, ordinal) => ({
        groupId: ordinal % 2 === 0 ? "a" : "b",
        id: `row-${ordinal}`,
        ordinal,
        sealed: true,
        tag: null,
      })),
    );

    const rows = await runtime.query({
      where: new IR.Func("eq", [new IR.PropRef(["groupId"]), new IR.Value("a")]),
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
      limit: 5,
      offset: 3,
    });

    expect(rows.map(({ ordinal }) => ordinal)).toEqual([92, 90, 88, 86, 84]);
    expect(selects.at(-1)).toMatch(/WHERE .*group_id.* ORDER BY .*ordinal.* LIMIT \? OFFSET \?/);
    await runtime.close();
    collection.cleanup();
  });

  it("keeps the hot collection equal to the active subset union", async () => {
    const runtime = createRuntime(createDatabase());
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "resident-union",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(
      runtime,
      Array.from({ length: 12 }, (_, ordinal) => ({
        groupId: "a",
        id: `row-${ordinal}`,
        ordinal,
        sealed: true,
        tag: null,
      })),
    );
    const first = {
      limit: 4,
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
    } satisfies LoadSubsetOptions;
    const second = {
      where: new IR.Func("lte", [new IR.PropRef(["ordinal"]), new IR.Value(7)]),
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
      limit: 4,
    } satisfies LoadSubsetOptions;

    await collection._sync.loadSubset(first);
    expect(collection.toArray.map(({ ordinal }) => ordinal).sort((a, b) => b - a)).toEqual([
      11, 10, 9, 8,
    ]);
    await collection._sync.loadSubset(second);
    expect(collection.toArray.map(({ ordinal }) => ordinal).sort((a, b) => b - a)).toEqual([
      11, 10, 9, 8, 7, 6, 5, 4,
    ]);

    collection._sync.unloadSubset(first);
    await Promise.resolve();
    expect(collection.toArray.map(({ ordinal }) => ordinal).sort((a, b) => b - a)).toEqual([
      7, 6, 5, 4,
    ]);
    await runtime.close();
    collection.cleanup();
  });

  it("keeps independently requested pages from the same subscription resident", async () => {
    const runtime = createRuntime(createDatabase());
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "resident-pages",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(
      runtime,
      Array.from({ length: 8 }, (_, ordinal) => ({
        groupId: "a",
        id: `row-${ordinal}`,
        ordinal,
        sealed: true,
        tag: null,
      })),
    );
    const subscription = {} as NonNullable<LoadSubsetOptions["subscription"]>;
    const newest = {
      limit: 4,
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
      subscription,
    } satisfies LoadSubsetOptions;
    const older = {
      where: new IR.Func("lte", [new IR.PropRef(["ordinal"]), new IR.Value(3)]),
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
      limit: 4,
      subscription,
    } satisfies LoadSubsetOptions;

    await collection._sync.loadSubset(newest);
    await collection._sync.loadSubset(older);
    expect(collection.toArray.map(({ ordinal }) => ordinal).sort((a, b) => b - a)).toEqual([
      7, 6, 5, 4, 3, 2, 1, 0,
    ]);

    collection._sync.unloadSubset(older);
    await Promise.resolve();
    expect(collection.toArray.map(({ ordinal }) => ordinal).sort((a, b) => b - a)).toEqual([
      7, 6, 5, 4,
    ]);
    await runtime.close();
    collection.cleanup();
  });

  it("uses the column encoder for query values", async () => {
    const runtime = createRuntime(createDatabase());
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "encoded-filter",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(runtime, [
      { groupId: "a", id: "open", ordinal: 1, sealed: false, tag: null },
      { groupId: "a", id: "closed", ordinal: 2, sealed: true, tag: null },
    ]);

    const rows = await runtime.query({
      where: new IR.Func("eq", [new IR.PropRef(["sealed"]), new IR.Value(false)]),
    });

    expect(rows.map(({ id }) => id)).toEqual(["open"]);
    await runtime.close();
    collection.cleanup();
  });

  it("uses the encoded representation for hot predicate membership", async () => {
    const runtime = createSqliteSyncRuntime<Row, string>({
      id: "encoded-hot-membership",
      tableName: "encoded_hot_rows",
      schemaVersion: 1,
      database: createDatabase(),
      getKey: (row) => row.id,
      columns: [
        {
          column: "tag",
          encode: (value) => (typeof value === "string" ? value.toLowerCase() : (value ?? null)),
          property: "tag",
          type: "TEXT",
        },
      ],
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "encoded-hot-membership",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(runtime, [{ groupId: "a", id: "first", ordinal: 1, sealed: true, tag: "Apple" }]);
    const apples = {
      where: new IR.Func("eq", [new IR.PropRef(["tag"]), new IR.Value("apple")]),
    } satisfies LoadSubsetOptions;
    await collection._sync.loadSubset(apples);
    expect(collection.toArray.map(({ id }) => id)).toEqual(["first"]);

    runtime.begin();
    runtime.write({
      type: "insert",
      value: { groupId: "a", id: "second", ordinal: 2, sealed: true, tag: "APPLE" },
    });
    await runtime.commit({ durable: true });
    expect(collection.toArray.map(({ id }) => id).sort()).toEqual(["first", "second"]);

    await collection._sync.loadSubset(apples);
    expect(collection.toArray.map(({ id }) => id).sort()).toEqual(["first", "second"]);
    await runtime.close();
    collection.cleanup();
  });

  it("rejects encoders that violate the declared SQLite storage class", async () => {
    const numericRuntime = createSqliteSyncRuntime<Row, string>({
      id: "invalid-numeric-encoder",
      tableName: "invalid_numeric_encoder_rows",
      schemaVersion: 1,
      database: createDatabase(),
      getKey: (row) => row.id,
      columns: [{ column: "ordinal", encode: () => "1", property: "ordinal", type: "INTEGER" }],
    });
    numericRuntime.begin();
    expect(() => {
      numericRuntime.write({
        type: "insert",
        value: { groupId: "a", id: "numeric", ordinal: 1, sealed: true },
      });
    }).toThrow("must return a finite number");

    const binaryRuntime = createSqliteSyncRuntime<Row, string>({
      id: "invalid-binary-encoder",
      tableName: "invalid_binary_encoder_rows",
      schemaVersion: 1,
      database: createDatabase(),
      getKey: (row) => row.id,
      columns: [
        { column: "tag", encode: () => new Uint8Array([1, 2]), property: "tag", type: "TEXT" },
      ],
    });
    binaryRuntime.begin();
    expect(() => {
      binaryRuntime.write({
        type: "insert",
        value: { groupId: "a", id: "binary", ordinal: 1, sealed: true, tag: "value" },
      });
    }).toThrow("must return string or null");

    await numericRuntime.close();
    await binaryRuntime.close();
  });

  it("keeps SQL three-valued predicate membership stable before and after reload", async () => {
    const runtime = createRuntime(createDatabase());
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "nullish-filter",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(runtime, [
      { groupId: "a", id: "null", ordinal: 1, sealed: true, tag: null },
      { groupId: "a", id: "excluded", ordinal: 2, sealed: true, tag: "x" },
      { groupId: "a", id: "present", ordinal: 3, sealed: true, tag: "value" },
    ]);
    const notExcluded = {
      where: new IR.Func("not", [new IR.Func("eq", [new IR.PropRef(["tag"]), new IR.Value("x")])]),
    } satisfies LoadSubsetOptions;
    await collection._sync.loadSubset(notExcluded);
    expect(collection.toArray.map(({ id }) => id).sort()).toEqual(["present"]);

    runtime.begin();
    runtime.write({
      type: "insert",
      value: { groupId: "a", id: "later-null", ordinal: 4, sealed: true, tag: null },
    });
    await runtime.commit({ durable: true });
    // A new write remains briefly resident for optimistic consumers, but it
    // must not become a member of the active SQL subset.
    expect(collection.toArray.map(({ id }) => id).sort()).toEqual(["later-null", "present"]);
    await collection._sync.loadSubset(notExcluded);
    expect(collection.toArray.map(({ id }) => id).sort()).toEqual(["present"]);
    expect((await runtime.query(notExcluded)).map(({ id }) => id)).toEqual(["present"]);
    expect(
      (
        await runtime.query({
          where: new IR.Func("isNull", [new IR.PropRef(["tag"])]),
        })
      )
        .map(({ id }) => id)
        .sort(),
    ).toEqual(["later-null", "null"]);
    await expect(
      runtime.query({
        where: new IR.Func("isUndefined", [new IR.PropRef(["tag"])]),
      }),
    ).rejects.toThrow("explicit null");
    await expect(
      runtime.query({
        where: new IR.Func("in", [new IR.PropRef(["tag"]), new IR.Value([null, "value"])]),
      }),
    ).rejects.toThrow("does not support nullish values");

    runtime.begin();
    expect(() => {
      runtime.write({
        type: "insert",
        value: { groupId: "a", id: "missing", ordinal: 5, sealed: true },
      });
    }).toThrow("explicit null");
    await runtime.close();
    collection.cleanup();
  });

  it("rejects text operations whose SQLite collation differs from TanStack DB", async () => {
    const runtime = createRuntime(createDatabase());
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "text-collation",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(runtime, [
      { groupId: "a", id: "ascii", ordinal: 1, sealed: true, tag: "Apple" },
      { groupId: "a", id: "unicode", ordinal: 2, sealed: true, tag: "ä" },
    ]);

    const unsupportedLike = {
      where: new IR.Func("like", [new IR.PropRef(["tag"]), new IR.Value("a%")]),
    } satisfies LoadSubsetOptions;
    expect(() => collection._sync.loadSubset(unsupportedLike)).toThrow("case sensitivity differs");
    await expect(
      runtime.query({
        where: new IR.Func("lt", [new IR.PropRef(["tag"]), new IR.Value("z")]),
      }),
    ).rejects.toThrow("collation differs");
    await expect(
      runtime.query({
        limit: 1,
        orderBy: [
          {
            expression: new IR.PropRef(["tag"]),
            compareOptions: { direction: "asc", nulls: "last" },
          },
        ],
      }),
    ).rejects.toThrow("collation differs");

    const supported = {
      where: new IR.Func("eq", [new IR.PropRef(["tag"]), new IR.Value("Apple")]),
    } satisfies LoadSubsetOptions;
    await collection._sync.loadSubset(supported);
    runtime.begin();
    runtime.write({
      type: "insert",
      value: { groupId: "a", id: "later", ordinal: 3, sealed: true, tag: "Apple" },
    });
    await expect(runtime.commit({ durable: true })).resolves.toBeUndefined();
    expect(collection.toArray.map(({ id }) => id).sort()).toEqual(["ascii", "later"]);

    await runtime.close();
    collection.cleanup();
  });

  it("reloads a bounded page when an update changes its ordering", async () => {
    const runtime = createRuntime(createDatabase());
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "ordered-update",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(
      runtime,
      Array.from({ length: 5 }, (_, ordinal) => ({
        groupId: "a",
        id: `row-${ordinal}`,
        ordinal,
        sealed: true,
        tag: null,
      })),
    );
    const newest = {
      limit: 2,
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
    } satisfies LoadSubsetOptions;
    await collection._sync.loadSubset(newest);

    runtime.begin();
    runtime.write({
      type: "update",
      value: { groupId: "a", id: "row-4", ordinal: 0, sealed: true, tag: null },
    });
    await runtime.commit({ durable: true });
    await Promise.resolve();
    await Promise.resolve();

    expect(collection.toArray.map(({ id }) => id).sort()).toEqual(["row-2", "row-3"]);
    await runtime.close();
    collection.cleanup();
  });

  it("retries a failed bounded-page refresh before resolving the durable commit", async () => {
    const base = createDatabase();
    let failRefresh = false;
    let holdRecovery = false;
    let signalFailure!: () => void;
    let signalRecoveryStarted!: () => void;
    let releaseRecovery!: () => void;
    const failureObserved = new Promise<void>((resolve) => {
      signalFailure = resolve;
    });
    const recoveryStarted = new Promise<void>((resolve) => {
      signalRecoveryStarted = resolve;
    });
    const recoveryGate = new Promise<void>((resolve) => {
      releaseRecovery = resolve;
    });
    const database: SqliteDatabase = {
      async execute(sql, params) {
        if (sql.startsWith('SELECT "__payload"') && failRefresh) {
          failRefresh = false;
          throw new Error("refresh read failed");
        }
        const result = await base.execute(sql, params);
        if (sql.startsWith('SELECT "__payload"') && holdRecovery) {
          holdRecovery = false;
          signalRecoveryStarted();
          await recoveryGate;
        }
        return result;
      },
      transaction: base.transaction,
    };
    const runtime = createSqliteSyncRuntime<Row, string>({
      columns: [{ column: "ordinal", property: "ordinal", type: "INTEGER" }],
      database,
      getKey: (row) => row.id,
      id: "bounded-refresh-retry",
      onBackgroundError: () => {
        signalFailure();
      },
      schemaVersion: 1,
      subsetRetry: { baseDelayMs: 1, maxDelayMs: 1 },
      tableName: "bounded_refresh_retry_rows",
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "bounded-refresh-retry",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(
      runtime,
      Array.from({ length: 5 }, (_, ordinal) => ({
        groupId: "a",
        id: `row-${ordinal}`,
        ordinal,
        sealed: true,
      })),
    );
    const newest = {
      limit: 2,
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
    } satisfies LoadSubsetOptions;
    await collection._sync.loadSubset(newest);
    expect(collection.toArray.map(({ id }) => id).sort()).toEqual(["row-3", "row-4"]);

    failRefresh = true;
    holdRecovery = true;
    runtime.begin();
    runtime.write({
      type: "update",
      value: { groupId: "a", id: "row-4", ordinal: 0, sealed: true },
    });
    const committing = runtime.commit({ durable: true });
    let commitResolved = false;
    void committing.then(() => {
      commitResolved = true;
    });
    await failureObserved;
    await recoveryStarted;
    expect(commitResolved).toBe(false);
    releaseRecovery();
    await committing;

    expect(collection.toArray.map(({ id }) => id).sort()).toEqual(["row-2", "row-3"]);
    await runtime.close();
    collection.cleanup();
  });

  it("does not let an in-flight stale SELECT overwrite a newer commit", async () => {
    const base = createDatabase();
    let holdNextPayloadSelect = false;
    let releaseSelect!: () => void;
    let signalSelectStarted!: () => void;
    const selectGate = new Promise<void>((resolve) => {
      releaseSelect = resolve;
    });
    const selectStarted = new Promise<void>((resolve) => {
      signalSelectStarted = resolve;
    });
    const database: SqliteDatabase = {
      async execute(sql, params) {
        const result = await base.execute(sql, params);
        if (holdNextPayloadSelect && sql.startsWith('SELECT "__payload"')) {
          holdNextPayloadSelect = false;
          signalSelectStarted();
          await selectGate;
        }
        return result;
      },
      transaction: base.transaction,
    };
    const runtime = createSqliteSyncRuntime<Row, string>({
      columns: [{ column: "ordinal", property: "ordinal", type: "INTEGER" }],
      database,
      getKey: (row) => row.id,
      id: "stale-select",
      schemaVersion: 1,
      tableName: "stale_select_rows",
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "stale-select",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(runtime, [{ groupId: "a", id: "row", ordinal: 1, sealed: true }]);
    const subset = {
      limit: 1,
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
    } satisfies LoadSubsetOptions;
    holdNextPayloadSelect = true;
    const loading = collection._sync.loadSubset(subset);
    if (loading === true) {
      throw new Error("Expected asynchronous subset load");
    }
    await selectStarted;

    runtime.begin();
    runtime.write({ type: "update", value: { groupId: "a", id: "row", ordinal: 2, sealed: true } });
    await runtime.commit({ durable: true });
    releaseSelect();
    await loading;
    await Promise.resolve();
    await Promise.resolve();

    expect(collection.get("row")?.ordinal).toBe(2);
    await runtime.close();
    collection.cleanup();
  });

  it("does not restore an abandoned pending generation after a newer load fails", async () => {
    const base = createDatabase();
    let interceptedSelect = 0;
    let intercept = false;
    let signalFirstStarted!: () => void;
    let signalSecondStarted!: () => void;
    let signalRetryStarted!: () => void;
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    let releaseRetry!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      signalFirstStarted = resolve;
    });
    const secondStarted = new Promise<void>((resolve) => {
      signalSecondStarted = resolve;
    });
    const retryStarted = new Promise<void>((resolve) => {
      signalRetryStarted = resolve;
    });
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const retryGate = new Promise<void>((resolve) => {
      releaseRetry = resolve;
    });
    const failures: unknown[] = [];
    const database: SqliteDatabase = {
      async execute(sql, params) {
        const result = await base.execute(sql, params);
        if (!intercept || !sql.startsWith('SELECT "__payload"')) {
          return result;
        }
        interceptedSelect += 1;
        if (interceptedSelect === 1) {
          signalFirstStarted();
          await firstGate;
          return result;
        }
        if (interceptedSelect === 2) {
          signalSecondStarted();
          await secondGate;
          throw new Error("newer load failed");
        }
        if (interceptedSelect === 3) {
          signalRetryStarted();
          await retryGate;
        }
        return result;
      },
      transaction: base.transaction,
    };
    const runtime = createSqliteSyncRuntime<Row, string>({
      columns: [{ column: "ordinal", property: "ordinal", type: "INTEGER" }],
      database,
      getKey: (row) => row.id,
      id: "concurrent-load-rollback",
      onBackgroundError: (cause) => failures.push(cause),
      schemaVersion: 1,
      subsetRetry: { baseDelayMs: 0, maxDelayMs: 0 },
      tableName: "concurrent_load_rows",
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "concurrent-load-rollback",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await seed(runtime, [{ groupId: "a", id: "row-1", ordinal: 1, sealed: true }]);
    const subset = {
      limit: 1,
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
    } satisfies LoadSubsetOptions;

    intercept = true;
    const first = collection._sync.loadSubset(subset);
    if (first === true) {
      throw new Error("Expected first asynchronous subset load");
    }
    await firstStarted;
    const second = collection._sync.loadSubset(subset);
    if (second === true) {
      throw new Error("Expected second asynchronous subset load");
    }
    await secondStarted;
    releaseFirst();
    await first;
    let secondResolved = false;
    void second.then(() => {
      secondResolved = true;
    });
    releaseSecond();
    await retryStarted;
    expect(secondResolved).toBe(false);
    releaseRetry();
    await second;
    expect(failures).toHaveLength(1);

    runtime.begin();
    runtime.write({
      type: "insert",
      value: { groupId: "a", id: "row-2", ordinal: 2, sealed: true },
    });
    await runtime.commit({ durable: true });
    expect(collection.toArray.map(({ id }) => id)).toEqual(["row-2"]);
    await runtime.close();
    collection.cleanup();
  });

  it("automatically retries initial hydration after a transient schema failure", async () => {
    const base = createDatabase();
    let prepareAttempts = 0;
    const failures: unknown[] = [];
    const database: SqliteDatabase = {
      execute: base.execute,
      async transaction<T>(operation: (executor: SqliteExecutor) => Promise<T>) {
        prepareAttempts += 1;
        if (prepareAttempts === 1) {
          throw new Error("schema temporarily unavailable");
        }
        return base.transaction(operation);
      },
    };
    const runtime = createSqliteSyncRuntime<Row, string>({
      columns: [{ column: "ordinal", property: "ordinal", type: "INTEGER" }],
      database,
      getKey: (row) => row.id,
      id: "prepare-retry",
      onBackgroundError: (cause) => failures.push(cause),
      schemaVersion: 1,
      subsetRetry: { baseDelayMs: 0, maxDelayMs: 0 },
      tableName: "prepare_retry_rows",
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "prepare-retry",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    const subset = {
      limit: 1,
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
    } satisfies LoadSubsetOptions;

    await collection._sync.loadSubset(subset);
    expect(prepareAttempts).toBe(2);
    expect(failures).toHaveLength(1);

    runtime.begin();
    runtime.write({ type: "insert", value: { groupId: "a", id: "row", ordinal: 1, sealed: true } });
    await runtime.commit({ durable: true });
    expect(collection.toArray.map(({ id }) => id)).toEqual(["row"]);
    await runtime.close();
    collection.cleanup();
  });

  it("keeps the initial retry owner when a durable write lands during hydration failure", async () => {
    const base = createDatabase();
    let payloadSelects = 0;
    let signalFailure!: () => void;
    const failureObserved = new Promise<void>((resolve) => {
      signalFailure = resolve;
    });
    const database: SqliteDatabase = {
      async execute(sql, params) {
        if (sql.startsWith('SELECT "__payload"')) {
          payloadSelects += 1;
          if (payloadSelects === 1) {
            throw new Error("initial read failed");
          }
        }
        return base.execute(sql, params);
      },
      transaction: base.transaction,
    };
    const runtime = createSqliteSyncRuntime<Row, string>({
      columns: [{ column: "ordinal", property: "ordinal", type: "INTEGER" }],
      database,
      getKey: (row) => row.id,
      id: "write-during-subset-retry",
      onBackgroundError: () => {
        signalFailure();
      },
      schemaVersion: 1,
      subsetRetry: { baseDelayMs: 100, maxDelayMs: 100 },
      tableName: "write_during_subset_retry_rows",
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "write-during-subset-retry",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await runtime.prepare();
    const subset = {
      limit: 1,
      orderBy: [
        {
          expression: new IR.PropRef(["ordinal"]),
          compareOptions: { direction: "desc", nulls: "last" },
        },
      ],
    } satisfies LoadSubsetOptions;
    const loading = collection._sync.loadSubset(subset);
    if (loading === true) {
      throw new Error("Expected asynchronous subset load");
    }
    let loadResolved = false;
    void loading.then(() => {
      loadResolved = true;
    });
    await failureObserved;

    runtime.begin();
    runtime.write({ type: "insert", value: { groupId: "a", id: "row", ordinal: 1, sealed: true } });
    await runtime.commit({ durable: true });
    expect(loadResolved).toBe(false);
    expect(payloadSelects).toBe(1);

    await loading;
    expect(payloadSelects).toBe(2);
    expect(collection.toArray.map(({ id }) => id)).toEqual(["row"]);
    await runtime.close();
    collection.cleanup();
  });

  it("rejects nondeterministic bounded subsets", async () => {
    const runtime = createRuntime(createDatabase());
    await expect(runtime.query({ limit: 1 })).rejects.toThrow("require orderBy");
    await runtime.close();
  });

  it("coalesces writes while preserving immediate collection updates", async () => {
    let checkpoints = 0;
    let transactions = 0;
    const runtime = createSqliteSyncRuntime<Row, string>({
      id: "test-checkpoints",
      tableName: "checkpoint_rows",
      schemaVersion: 1,
      database: createDatabase(),
      getKey: (row) => row.id,
      columns: [{ column: "ordinal", property: "ordinal", type: "INTEGER" }],
      checkpointDelayMs: 100,
      onCheckpoint(sample) {
        checkpoints += 1;
        transactions += sample.transactions;
      },
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "checkpoint-runtime",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    runtime.begin();
    runtime.write({
      type: "insert",
      value: { groupId: "a", id: "row", ordinal: 1, sealed: false },
    });
    const first = runtime.commit();
    runtime.begin();
    runtime.write({ type: "update", value: { groupId: "a", id: "row", ordinal: 2, sealed: true } });
    const second = runtime.commit();

    expect(collection.get("row")?.ordinal).toBe(2);
    await runtime.flush();
    await Promise.all([first, second]);
    expect(checkpoints).toBe(1);
    expect(transactions).toBe(2);
    expect((await runtime.query({}))[0]?.ordinal).toBe(2);
    await runtime.close();
    collection.cleanup();
  });

  it("retries a transient SQLite checkpoint without losing the optimistic write", async () => {
    const base = createDatabase();
    let failNextTransaction = false;
    let failedAttempts = 0;
    const database: SqliteDatabase = {
      execute: base.execute,
      async transaction<T>(operation: (executor: SqliteExecutor) => Promise<T>) {
        if (failNextTransaction) {
          failNextTransaction = false;
          failedAttempts += 1;
          throw new Error("temporary busy");
        }
        return base.transaction(operation);
      },
    };
    const runtime = createSqliteSyncRuntime<Row, string>({
      checkpointRetry: { baseDelayMs: 0, maxAttempts: 2 },
      columns: [{ column: "ordinal", property: "ordinal", type: "INTEGER" }],
      database,
      getKey: (row) => row.id,
      id: "checkpoint-retry",
      schemaVersion: 1,
      tableName: "checkpoint_retry_rows",
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "checkpoint-retry",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await runtime.prepare();
    failNextTransaction = true;

    await seed(runtime, [{ groupId: "a", id: "row", ordinal: 1, sealed: true }]);

    expect(failedAttempts).toBe(1);
    expect(collection.get("row")?.ordinal).toBe(1);
    expect((await runtime.query({})).map(({ id }) => id)).toEqual(["row"]);
    await runtime.close();
    collection.cleanup();
  });

  it("keeps a terminally failed checkpoint for a no-diff retry", async () => {
    const base = createDatabase();
    let failTransactions = false;
    const database: SqliteDatabase = {
      execute: base.execute,
      async transaction<T>(operation: (executor: SqliteExecutor) => Promise<T>) {
        if (failTransactions) {
          throw new Error("disk unavailable");
        }
        return base.transaction(operation);
      },
    };
    const runtime = createSqliteSyncRuntime<Row, string>({
      checkpointRetry: { maxAttempts: 1 },
      columns: [{ column: "ordinal", property: "ordinal", type: "INTEGER" }],
      database,
      getKey: (row) => row.id,
      id: "checkpoint-requeue",
      schemaVersion: 1,
      tableName: "checkpoint_requeue_rows",
    });
    const collection = createCollection({
      getKey: (row: Row) => row.id,
      id: "checkpoint-requeue",
      sync: runtime.sync,
      syncMode: "on-demand",
    });
    collection.startSyncImmediate();
    await runtime.prepare();
    failTransactions = true;
    runtime.begin();
    runtime.write({ type: "insert", value: { groupId: "a", id: "row", ordinal: 1, sealed: true } });
    await expect(runtime.commit({ durable: true })).rejects.toThrow("disk unavailable");
    expect(collection.get("row")?.ordinal).toBe(1);

    failTransactions = false;
    runtime.begin();
    await runtime.commit();

    expect((await runtime.query({})).map(({ id }) => id)).toEqual(["row"]);
    await runtime.close();
    collection.cleanup();
  });
});
