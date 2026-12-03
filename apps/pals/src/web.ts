// A guard for small local web services (pals serve, needle serve): refuse what
// a browser could be tricked into sending — a foreign Host (DNS rebinding), a
// foreign Origin (CSRF), or a write that is not JSON.

export function localGuard(req: Request, port: number): Response | null {
  const host = req.headers.get("host") ?? "";
  if (!new RegExp(`^(127\\.0\\.0\\.1|localhost|\\[::1\\]):${port}$`).test(host)) return Response.json({ error: "unexpected Host" }, { status: 403 });
  if (req.method === "GET" || req.method === "HEAD") return null;
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== host) return Response.json({ error: "cross-origin write refused" }, { status: 403 });
  if (!req.headers.get("content-type")?.startsWith("application/json")) return Response.json({ error: "writes must be application/json" }, { status: 415 });
  return null;
}
