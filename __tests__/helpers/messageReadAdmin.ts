export type Recorded = {
  table: string;
  op: "select" | "update" | "insert" | "upsert" | "delete" | "rpc";
  filters: Array<[string, ...unknown[]]>;
  limit?: number;
  single?: boolean;
};

type ReadState = {
  queries: Recorded[];
  answer: (query: Recorded) => { data: unknown; error: { code?: string; message: string } | null };
};

export function createMessageReadAdmin(state: ReadState) {
  function builder(table: string) {
    const query: Recorded = { table, op: "select", filters: [] };
    const chain: Record<string, unknown> = {};
    const record = (name: string) => (...args: unknown[]) => {
      query.filters.push([name, ...args]);
      return chain;
    };
    chain.select = (...args: unknown[]) => {
      if (query.op === "select") query.filters.push(["select", ...args]);
      else query.filters.push(["returning", ...args]);
      return chain;
    };
    chain.update = (...args: unknown[]) => {
      query.op = "update";
      query.filters.push(["update", ...args]);
      return chain;
    };
    chain.insert = (...args: unknown[]) => {
      query.op = "insert";
      query.filters.push(["insert", ...args]);
      return chain;
    };
    chain.upsert = (...args: unknown[]) => {
      query.op = "upsert";
      query.filters.push(["upsert", ...args]);
      return chain;
    };
    chain.delete = () => {
      query.op = "delete";
      return chain;
    };
    for (const name of ["eq", "neq", "is", "in", "or", "order", "gt", "lt", "not", "range"]) chain[name] = record(name);
    chain.limit = (n: number) => {
      query.limit = n;
      return chain;
    };
    chain.maybeSingle = () => {
      query.single = true;
      return chain;
    };
    chain.single = () => {
      query.single = true;
      return chain;
    };
    chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
      state.queries.push(query);
      return Promise.resolve(state.answer(query)).then(resolve, reject);
    };
    return chain;
  }

  return {
    from: (table: string) => builder(table),
    rpc: (name: string, args: Record<string, unknown>) => {
      const query: Recorded = { table: name, op: "rpc", filters: [["rpc", args]] };
      state.queries.push(query);
      return Promise.resolve(state.answer(query));
    },
  };
}
