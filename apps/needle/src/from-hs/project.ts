import { basename } from "node:path";
import { readNeedleConfig } from "../../../../packages/protocol/src/index.ts";

/** The project's id for the lobby and the runner: the needle config's, else the directory's name. */
export async function projectId(root: string): Promise<string> {
  try {
    return (await readNeedleConfig(root)).repository.id;
  } catch {
    return basename(root);
  }
}
