// The words for a command that ended in an error.

/** What went wrong, and for a write that was not allowed (a sandboxed agent often may not write to .git) where, and what to do (NS-585). */
export function said(error: unknown): string {
  const { message = String(error), code = "", path } = (error ?? {}) as { message?: string; code?: string; path?: string };
  const denied = ["EACCES", "EPERM", "EROFS"].includes(code);
  if (denied && path && /(^|[/\\])\.git([/\\]|$)/.test(path)) return `cannot write haystack's state at ${path}: ${message}\n  next: run this where that directory may be written; hs next, hs stats and hs register only read`;
  if (/\.git\/|worktree|lock ref/.test(message) && /permission denied|read-only file system|operation not permitted|unable to create directory/i.test(message))
    return `git may not write to this repository: ${message}\n  next: run this where its .git directory may be written; hs next, hs stats and hs register only read`;
  return message;
}
