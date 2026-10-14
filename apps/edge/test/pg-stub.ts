/** Stand-in for `pg` in tests: the `Db` service is faked, and pg's CJS build does not load in workerd under Vitest. */
const unavailable = () => {
  throw new Error("pg is stubbed in tests");
};

export const Client = unavailable;
export const Pool = unavailable;

export const types = { getTypeParser: unavailable, setTypeParser: unavailable, builtins: {} };

export default { Client, Pool, types };
