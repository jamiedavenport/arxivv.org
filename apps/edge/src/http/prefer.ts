export const MAX_WAIT_SECONDS = 60;

export interface Preferences {
  readonly wait?: number;
  readonly async: boolean;
}

const parseWait = (value: string | null | undefined): number | undefined => {
  if (value === null || value === undefined || !/^\d+$/u.test(value.trim())) return undefined;
  return Math.min(MAX_WAIT_SECONDS, Number(value.trim()));
};

const FALSE = new Set(["0", "false", "no"]);

/** RFC 7240 `Prefer` (`wait=N`, `respond-async`) plus the `?wait=N` / `?async` query forms. */
export const parsePreferences = (
  header: string | undefined,
  query: URLSearchParams,
): Preferences => {
  let wait = parseWait(query.get("wait"));
  const asyncParam = query.get("async");
  let async = asyncParam !== null && !FALSE.has(asyncParam.toLowerCase());
  for (const token of (header ?? "").split(",")) {
    const [pref = ""] = token.split(";");
    const [name = "", value] = pref.split("=", 2).map((part) => part.trim().replace(/^"|"$/gu, ""));
    const key = name.toLowerCase();
    if (key === "respond-async") async = true;
    else if (key === "wait") wait = parseWait(value) ?? wait;
  }
  return wait === undefined ? { async } : { wait, async };
};
