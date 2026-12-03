import { expect, test } from "bun:test";
import type { NeedleConfig } from "../../../packages/protocol/src/index.ts";
import type { Coordinator } from "./coordinator.ts";
import { fresh, refreshGitHub } from "./github.ts";
import { orient, render } from "./orient.ts";
import { Store } from "./store.ts";

const API: Record<string, unknown> = {
  "/repos/t/p/pulls?state=open&per_page=30": [
    { number: 7, title: "Add widget", html_url: "https://github.com/t/p/pull/7", user: { login: "ann" }, head: { sha: "aaa" }, updated_at: "2026-01-01T00:00:00Z" },
    { number: 8, title: "Fix gizmo", html_url: "https://github.com/t/p/pull/8", draft: true, user: { login: "bo" }, head: { sha: "bbb" }, updated_at: "2026-01-01T00:00:00Z" },
  ],
  "/repos/t/p/pulls/7/reviews?per_page=100": [
    { user: { login: "cy" }, state: "CHANGES_REQUESTED", submitted_at: "2026-01-01T00:01:00Z" },
    { user: { login: "cy" }, state: "APPROVED", submitted_at: "2026-01-01T00:02:00Z" },
  ],
  "/repos/t/p/commits/aaa/check-runs?per_page=100": { check_runs: [{ name: "test", status: "completed", conclusion: "success" }] },
  "/repos/t/p/pulls/8/reviews?per_page=100": [],
  "/repos/t/p/commits/bbb/check-runs?per_page=100": { check_runs: [{ name: "test", status: "completed", conclusion: "failure" }] },
};

const fakeFetch = async (url: string, init: { headers: Record<string, string> }) => {
  expect(init.headers.authorization).toBe("Bearer tok");
  const path = url.replace("https://api.github.com", "");
  return path in API ? Response.json(API[path]) : new Response("not found", { status: 404 });
};

test("GitHub observer records PRs, checks and reviews as a sourced snapshot that goes stale", async () => {
  const store = new Store(":memory:");
  const config: NeedleConfig = { repository: { id: "t/p" } };
  const c: Coordinator = { root: process.cwd(), config, store };
  const observed = new Date("2026-01-01T00:10:00Z");

  const snap = await refreshGitHub(store, "t/p", { token: "tok", fetch: fakeFetch, now: () => observed });
  expect(snap.source).toBe("github:t/p");
  expect(snap.observed_at).toBe(observed.toISOString());
  expect(snap.pulls[0]!.reviews).toEqual([{ by: "cy", state: "APPROVED", at: "2026-01-01T00:02:00Z" }]);
  expect(snap.pulls[1]!.checks[0]!.conclusion).toBe("failure");

  const soon = new Date(observed.getTime() + 60_000);
  const view = orient(c, soon);
  expect(view.github?.fresh).toBe(true);
  expect(view.attention.filter((f) => f.source === "github:t/p").map((f) => f.ref)).toEqual(["https://github.com/t/p/pull/8"]);
  expect(render(view, soon)).toContain("#8     Fix gizmo");

  const later = new Date(observed.getTime() + 60 * 60_000);
  expect(fresh(snap, later)).toBe(false);
  const stale = orient(c, later);
  expect(stale.github?.fresh).toBe(false);
  expect(render(stale, later)).toContain("stale");
  expect(stale.attention.find((f) => f.source === "github:t/p")?.text).toContain("(stale)");
});

test("GitHub observer surfaces provider errors instead of recording a partial snapshot", async () => {
  const store = new Store(":memory:");
  await expect(refreshGitHub(store, "x/y", { token: "tok", fetch: fakeFetch })).rejects.toThrow("404");
  expect(store.observation("github:x/y")).toBeNull();
});
