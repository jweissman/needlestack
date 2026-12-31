Default to using Bun instead of Node.js.

- Use `bun <file>` instead of `node <file>` or `ts-node <file>`
- Use `bun test` instead of `jest` or `vitest`
- Use `bun check` instead of `tsc --noEmit`
- Use `bun build <file.html|file.ts|file.css>` instead of `webpack` or `esbuild`
- Use `bun install` instead of `npm install` or `yarn install` or `pnpm install`
- Use `bun run <script>` instead of `npm run <script>` or `yarn run <script>` or `pnpm run <script>`
- Use `bunx <package> <command>` instead of `npx <package> <command>`
- Bun automatically loads .env, so don't use dotenv.

## APIs

- `Bun.serve()` supports WebSockets, HTTPS, and routes. Don't use `express`.
- `bun:sqlite` for SQLite. Don't use `better-sqlite3`.
- `Bun.redis` for Redis. Don't use `ioredis`.
- `Bun.sql` for Postgres. Don't use `pg` or `postgres.js`.
- `WebSocket` is built-in. Don't use `ws`.
- Prefer `Bun.file` over `node:fs`'s readFile/writeFile
- Bun.$`ls` instead of execa.

## Testing

Use `bun test` to run tests.

```ts#index.test.ts
import { test, expect } from "bun:test";

test("hello world", () => {
  expect(1).toBe(1);
});
```

## Type checking

Use `bun check` to type check the project. It reads `tsconfig.json` and reports the same errors as `tsc`.

- `bun check src/index.ts` checks one file and what it imports
- `bun --check src/index.ts`, `bun test --check` and `bun build --check` type check first, and do nothing else if there is an error

## Frontend

Use HTML imports with `Bun.serve()`. Don't use `vite`. HTML imports fully support React, CSS, Tailwind.

Server:

```ts#index.ts
import index from "./index.html"

Bun.serve({
  routes: {
    "/": index,
    "/api/users/:id": {
      GET: (req) => {
        return new Response(JSON.stringify({ id: req.params.id }));
      },
    },
  },
  // optional websocket support
  websocket: {
    open: (ws) => {
      ws.send("Hello, world!");
    },
    message: (ws, message) => {
      ws.send(message);
    },
    close: (ws) => {
      // handle close
    }
  },
  development: {
    hmr: true,
    console: true,
  }
})
```

HTML files can import .tsx, .jsx or .js files directly and Bun's bundler will transpile & bundle automatically. `<link>` tags can point to stylesheets and Bun's CSS bundler will bundle.

```html#index.html
<html>
  <body>
    <h1>Hello, world!</h1>
    <script type="module" src="./frontend.tsx"></script>
  </body>
</html>
```

With the following `frontend.tsx`:

```tsx#frontend.tsx
import React from "react";
import { createRoot } from "react-dom/client";

// import .css files directly and it works
import './index.css';

const root = createRoot(document.body);

export default function Frontend() {
  return <h1>Hello, world!</h1>;
}

root.render(<Frontend />);
```

Then, run index.ts

```sh
bun --hot ./index.ts
```

For more information, read the Bun API docs in `node_modules/.bun/bun-types@*/node_modules/bun-types/docs/**.mdx` (bun's isolated install keeps packages under `node_modules/.bun/`; a lane's `node_modules` links to the main checkout's, so the same path works there).

## Working in needlestack (read this first if you arrive cold)

Needlestack builds itself. The backlog, the plan and the gates live in this repo:

- `docs/register.md`: the register, the backlog. **Agents on a lane do not edit it**; the landing closes items when a patch is applied.
- `docs/atlas.md`: the feature map, with pins (claims → specs) under capabilities.
- `docs/ontology.md`: what measures, ratchets, pins and gates mean. Follow it exactly.
- `docs/vision.md` and `docs/design/`: direction. `docs/decisions/`: what was decided and why.
- `docs/operating.md`: how a sprint is run here (plan, lanes, review, land, retro, release, cold trial).
- When documents disagree: newest decision record > ontology > vision > accepted design > the rest ([docs/index.md#precedence](docs/index.md#precedence)).

Commands (`bun bin/haystack …` or `bun bin/hs …`):

| To | Run |
| --- | --- |
| see where things stand | `haystack stats` |
| see the feature map, defects, next work | `haystack atlas --open`, `haystack punchlist --why`, `haystack next` |
| start on an item, a file or an idea | `haystack context NS-n`, `haystack context PATH`, `haystack context some words`: what is known of it, each line with its source |
| check your work | `bun test`, `bun check`, `haystack verify` (all three are the gates a patch must pass) |
| know in a minute what a landing would refuse | `bun run ready` in the lane (`--quick`: some seven seconds): run it before a lane is given to a landing |
| run the whole suite (agents do) | `bun run test:slot`: takes the machine's one heavy slot, so lanes' suites queue instead of starving a landing's (`haystack support slots` shows who holds it; `bun test` itself is unchanged and takes no slot) |
| write down friction you hit | `haystack note -m "…"` (raw intake; a person triages it) |

Rules:

- Make the smallest complete change, with tests. Tier-0 tests never use the network.
- needle and pals were retired ([needle](docs/decisions/2026-12-17-retire-needle.md), [pals](docs/decisions/2026-12-17-retire-pals.md)); the `needle-final` and `pals-final` tags hold them. Work on hs.
- If a test fails and you suspect it was already failing, say so. Don't hide it.
- A defect you file carries its reproduction: the command you ran and what it printed. P0 and P1 work gets its acceptance tests from a second agent ([docs/decisions/2026-12-10-retro-m1-and-nouns.md](docs/decisions/2026-12-10-retro-m1-and-nouns.md)).
- Never add a "run any command" path to workers. Capabilities are named.
