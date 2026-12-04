import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readConfig } from "../../src/config";

describe("config", () => {
  it("uses defaults and strips trailing slashes", () => {
    expect(readConfig({})).toEqual({ apiBaseUrl: "http://localhost:8000", socketUrl: "http://localhost:8000" });
    expect(readConfig({ VITE_API_BASE_URL: "https://api.x.io//", VITE_SOCKET_URL: "wss://s.x.io/" })).toEqual({
      apiBaseUrl: "https://api.x.io",
      socketUrl: "wss://s.x.io",
    });
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("no service credentials in frontend source (Req 34.2)", () => {
  it("contains no service_role / service key / postgres URL usage", () => {
    const files = [...walk("src"), ".env.example"];
    const forbidden = /service_role|SUPABASE_SERVICE|SERVICE_KEY|postgres(ql)?:\/\//i;
    for (const f of files) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(forbidden);
    }
  });
});