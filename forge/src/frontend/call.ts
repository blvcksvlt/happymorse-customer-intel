import { invoke } from "@forge/bridge";

/** Calls a resolver function (src/resolvers.ts) and types its result. */
export async function call<T>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  return (await invoke(name, payload)) as unknown as T;
}
