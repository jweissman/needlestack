// Second-hand acceptance tests for wave A (NS-487..NS-491), written from the register items' words,
// not from the implementation. They drive the real CLI (bin/hs) in a throwaway git copy of examples/orchard.

import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = new URL("..", import.meta.url).pathname;
const HS = join(REPO, "bin/hs");
const made: string[] = [];

interface R {
  code: number;
  out: string;
  err: string;
  all: string;
}

async function hs(cwd: string, ...args: string[]): Promise<R> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), HAYSTACK_RUNNER: "local:test", NO_COLOR: "1", TZ: "UTC" };
  const p = Bun.spawn(["bun", HS, ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err, all: out + err };
}

function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", "-c", "user.email=acc@example.invalid", "-c", "user.name=acc", ...args], { cwd });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

/** A git repository copied from examples/orchard; optional extra .haystack text; optional bare origin. */
function repo(opts: { haystack?: string; remote?: boolean } = {}): { root: string; remote: string; base: string } {
  const base = mkdtempSync(join(tmpdir(), "wave-a-acc-"));
  made.push(base);
  const root = join(base, "orchard");
  cpSync(join(REPO, "examples/orchard"), root, { recursive: true });
  if (opts.haystack) {
    const f = join(root, ".haystack");
    Bun.spawnSync(["sh", "-c", `printf '%s' "$1" >> "$2"`, "sh", "\n" + opts.haystack + "\n", f]);
  }
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "fixture");
  const remote = join(base, "remote.git");
  if (opts.remote) {
    git(base, "init", "-q", "--bare", remote);
    git(root, "remote", "add", "origin", remote);
    git(root, "push", "-q", "-u", "origin", "main");
  }
  return { root, remote, base };
}

afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const lines = (s: string) => s.split("\n").filter((l) => l.trim() !== "");

describe("NS-487: the porcelain is obvious", () => {
  const { root } = repo();

  test("bare hs is a short status then one line naming the porcelain", async () => {
    const r = await hs(root);
    expect(r.code).toBe(0);
    const ls = lines(r.out);
    expect(ls.length).toBeLessThanOrEqual(8);
    expect(ls.length).toBeGreaterThanOrEqual(2);
    const last = ls[ls.length - 1]!;
    for (const w of ["init", "verify", "next", "register", "atlas", "repo", "lane", "land", "sprint", "mission"]) expect(last).toContain(w);
    // the status is what hs stats prints (its first line, the repo and trunk, is shared)
    const stats = await hs(root, "stats");
    expect(ls[0]).toBe(lines(stats.out)[0]!);
  });

  test("hs help lists the porcelain first, before every other command", async () => {
    const r = await hs(root, "help");
    expect(r.code).toBe(0);
    const text = r.out;
    const pos = (name: string) => {
      const m = new RegExp(`^\\s+${name}\\s`, "m").exec(text);
      return m ? m.index : -1;
    };
    const porcelain = ["init", "verify", "next", "register", "atlas", "repo", "lane", "land", "sprint", "mission"];
    let prev = -1;
    for (const c of porcelain) {
      const p = pos(c);
      expect(p, `${c} listed`).toBeGreaterThan(-1);
      expect(p, `${c} after the previous porcelain command`).toBeGreaterThan(prev);
      prev = p;
    }
    // some well-known non-porcelain command appears only after the porcelain block
    const stats = text.search(/^\s+stats\b/m);
    expect(stats).toBeGreaterThan(prev);
  });

  test("hs help does not list the frozen intake or publish commands", async () => {
    const r = await hs(root, "help");
    expect(r.out).not.toMatch(/^\s+intake\s/m);
    expect(r.out).not.toMatch(/^\s+publish\s/m);
    expect(r.out).not.toMatch(/^\s+hs (intake|publish)\b/m);
  });

  test("frozen commands are hidden yet still answer by name", async () => {
    for (const name of ["intake", "publish"]) {
      const a = await hs(root, name, "--help");
      expect(a.code, `hs ${name} --help`).toBe(0);
      expect(a.out).toContain(`hs ${name}`);
      expect(a.all).not.toMatch(/no command or support task/);
      const b = await hs(root, "help", name);
      expect(b.code, `hs help ${name}`).toBe(0);
      expect(b.out).toContain(`hs ${name}`);
      expect(b.all).not.toMatch(/no command or support task/);
    }
  });
});

describe("NS-488: every bare command does something", () => {
  const { root } = repo();

  for (const cmd of ["pin", "ratchet", "trend", "validate", "adopt", "provider", "explain", "support", "mission"]) {
    test(`bare hs ${cmd} shows an overview`, async () => {
      const r = await hs(root, cmd);
      expect(r.all).not.toContain("not a use of");
      expect(r.code).toBe(0);
      expect(r.out.trim().length).toBeGreaterThan(0);
    });
  }

  for (const cmd of ["profile"]) {
    test(`bare hs ${cmd} says what it is`, async () => {
      const r = await hs(root, cmd);
      expect(r.all).not.toContain("not a use of");
      expect(r.code).toBe(0);
      expect(r.out.trim().split(/\s+/).length).toBeGreaterThan(1);
    });
  }

  test("hs support lists the declared tasks", async () => {
    const r = await hs(root, "support");
    expect(r.out).toContain("test");
  });

  test("hs pin lists the pins", async () => {
    const r = await hs(root, "pin");
    expect(r.out).toContain("basket/a-basket-counts-what-is-added");
  });

  test("a gate inventory: the porcelain reading commands run bare on every example, never refusing", async () => {
    const cmds = ["stats", "next", "repo", "register", "atlas", "lane", "mission", "pin", "ratchet", "support", "adopt"];
    for (const ex of ["orchard", "kestrel", "ledger", "magpie", "widget-repo"]) {
      const base = mkdtempSync(join(tmpdir(), "wave-a-inv-"));
      made.push(base);
      const dir = join(base, ex);
      cpSync(join(REPO, "examples", ex), dir, { recursive: true });
      git(dir, "init", "-q", "-b", "main");
      git(dir, "add", "-A");
      git(dir, "commit", "-qm", "fixture");
      for (const c of cmds) {
        const r = await hs(dir, c);
        expect(r.all, `${ex}: hs ${c}`).not.toContain("not a use of");
        expect(r.code, `${ex}: hs ${c}\n${r.all}`).toBe(0);
      }
    }
  }, 120000);
});

describe("NS-489: hs repo", () => {
  const task = `[support.hello]\ndescription = "Say hello"\ncommand = "touch hello.marker"\npermissions = ["repository:read"]\n`;

  test("bare hs repo is a portrait of at most ten lines", async () => {
    const { root } = repo({ remote: true });
    const r = await hs(root, "repo");
    expect(r.code).toBe(0);
    const ls = lines(r.out);
    expect(ls.length).toBeLessThanOrEqual(10);
    expect(ls.length).toBeGreaterThanOrEqual(4);
    expect(r.all).not.toMatch(/no command or support task/);
    const text = r.out.toLowerCase();
    for (const w of ["test", "largest", "hotspot", "domain", "boundar", "trunk", "origin"]) expect(text, w).toContain(w);
  });

  test("hs repo tasks lists a declared task, and hs repo TASK runs it", async () => {
    const { root } = repo({ haystack: task });
    const list = await hs(root, "repo", "tasks");
    expect(list.code).toBe(0);
    expect(list.out).toContain("hello");
    const run = await hs(root, "repo", "hello");
    expect(run.code, run.all).toBe(0);
    expect(existsSync(join(root, "hello.marker"))).toBe(true);
  });

  test("hs repo push is a dry run without --apply and pushes with it", async () => {
    const { root, remote } = repo({ remote: true });
    await Bun.write(join(root, "more.txt"), "more\n");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "ahead");
    const head = git(root, "rev-parse", "HEAD");
    const before = git(root, "ls-remote", remote, "refs/heads/main");
    const dry = await hs(root, "repo", "push");
    expect(dry.code, dry.all).toBe(0);
    expect(git(root, "ls-remote", remote, "refs/heads/main")).toBe(before);
    expect(before).not.toContain(head);
    const real = await hs(root, "repo", "push", "--apply");
    expect(real.code, real.all).toBe(0);
    expect(git(root, "ls-remote", remote, "refs/heads/main")).toContain(head);
  });
});

describe("NS-490: hs landing run publishes and tidies", () => {
  async function lane(root: string, id: string, file: string) {
    const j = (await hs(root, "lane", "new", id, "--json")).out;
    const path = JSON.parse(j).path as string;
    mkdirSync(join(path, "src/core"), { recursive: true });
    await Bun.write(join(path, file), "export const x = 1;\n");
    git(path, "add", "-A");
    git(path, "commit", "-qm", `add ${file}`);
    return path;
  }

  test("[land] publish = push and tidy = true: the run pushes trunk and removes the lane", async () => {
    const { root, remote } = repo({ remote: true, haystack: `[land]\npublish = "push"\ntidy = true` });
    const path = await lane(root, "alpha", "src/core/extra.ts");
    const enq = await hs(root, "landing", "enqueue", "alpha", "--apply");
    expect(enq.code, enq.all).toBe(0);
    const run = await hs(root, "landing", "run", "--apply");
    expect(run.code, run.all).toBe(0);
    const head = git(root, "rev-parse", "main");
    expect(git(root, "ls-remote", remote, "refs/heads/main")).toContain(head);
    expect(git(root, "log", "--format=%s", "-3")).toContain("add src/core/extra.ts");
    expect(existsSync(path)).toBe(false);
    expect((await hs(root, "lane", "list")).out).not.toContain("alpha");
  }, 60000);

  test("without publish, the run lands but pushes nothing", async () => {
    const { root, remote } = repo({ remote: true });
    await lane(root, "beta", "src/core/beta.ts");
    await hs(root, "landing", "enqueue", "beta", "--apply");
    const before = git(root, "ls-remote", remote, "refs/heads/main");
    const run = await hs(root, "landing", "run", "--apply");
    expect(run.code, run.all).toBe(0);
    expect(git(root, "ls-remote", remote, "refs/heads/main")).toBe(before);
  }, 60000);

  test("any publish value other than push is refused, never run as a command", async () => {
    const { root } = repo({ remote: true, haystack: `[land]\npublish = "touch pwned.marker"` });
    await lane(root, "gamma", "src/core/gamma.ts");
    await hs(root, "landing", "enqueue", "gamma", "--apply");
    const run = await hs(root, "landing", "run", "--apply");
    expect(run.code).not.toBe(0);
    expect(existsSync(join(root, "pwned.marker"))).toBe(false);
  }, 60000);

  test("enqueue --accept-config without --reason is refused", async () => {
    const { root } = repo();
    await lane(root, "delta", "src/core/delta.ts");
    const r = await hs(root, "landing", "enqueue", "delta", "--accept-config", "--apply");
    expect(r.code).not.toBe(0);
    expect(r.all.toLowerCase()).toContain("reason");
    const q = await hs(root, "landing", "queue");
    expect(q.out).not.toContain("delta@");
  });

  test("enqueue --accept-config --reason records the approval with the entry", async () => {
    const { root } = repo();
    await lane(root, "eps", "src/core/eps.ts");
    const r = await hs(root, "landing", "enqueue", "eps", "--accept-config", "--reason", "loosening approved", "--apply");
    expect(r.code, r.all).toBe(0);
    const q = await hs(root, "landing", "queue");
    expect(q.out).toContain("loosening approved");
  });
});

describe("NS-491: hs next", () => {
  const INTENTS = ["fix", "ship", "decide", "learn"];

  test("at most four lines, each a different intent, each naming a command", async () => {
    const { root } = repo();
    const r = await hs(root, "next");
    expect(r.code).toBe(0);
    const ls = lines(r.out);
    expect(ls.length).toBeGreaterThanOrEqual(1);
    expect(ls.length).toBeLessThanOrEqual(4);
    const seen = ls.map((l) => l.trim().split(/\s+/)[0]!);
    for (const s of seen) expect(INTENTS).toContain(s);
    expect(new Set(seen).size).toBe(seen.length);
    for (const l of ls) expect(l).toContain("hs ");
  });

  test("--json is [{intent, command, why}] under options, commands start with hs", async () => {
    const { root } = repo();
    const r = await hs(root, "next", "--json");
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out);
    const opts = Array.isArray(j) ? j : j.options;
    expect(Array.isArray(opts)).toBe(true);
    expect(opts.length).toBeGreaterThanOrEqual(1);
    expect(opts.length).toBeLessThanOrEqual(4);
    const intents = opts.map((o: any) => o.intent);
    expect(new Set(intents).size).toBe(intents.length);
    for (const o of opts) {
      expect(INTENTS).toContain(o.intent);
      expect(typeof o.command).toBe("string");
      expect(o.command.startsWith("hs ")).toBe(true);
      expect(typeof o.why).toBe("string");
      expect(o.why.length).toBeGreaterThan(0);
    }
  });

  test("it reads only: it runs no support task and writes nothing", async () => {
    const { root } = repo({
      haystack: `[support.canary]\ndescription = "canary"\ncommand = "touch canary.marker"\npermissions = ["repository:read"]\n\n[gate.verify]\ndescription = "canary gate"\nrequires = ["canary"]`,
    });
    await hs(root, "next");
    await hs(root, "next", "--json");
    expect(existsSync(join(root, "canary.marker"))).toBe(false);
    expect(git(root, "status", "--porcelain")).toBe("");
  });
});
