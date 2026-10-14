// `pg` is CommonJS that vitest-pool-workers cannot load; tests use an in-memory `Db` instead.
export class Client {
  connect(): Promise<never> {
    return Promise.reject(new Error("pg is stubbed in tests"));
  }
}
export class Pool extends Client {}
export const types = { setTypeParser: () => undefined, getTypeParser: () => undefined };
export default { Client, Pool, types };
