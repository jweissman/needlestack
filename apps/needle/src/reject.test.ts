import { expect, test } from "bun:test";
import { Store } from "./store.ts";

test("a rejected attempt reads as rejected until a person clears it, and its reason is kept verbatim (NS-203)", () => {
  const store = new Store(":memory:");
  const job = store.createJob({ goal: "NS-1", kind: "agent", origin: "test", subject: "NS-1", agentProfile: "agent:local" });
  store.updateJob(job.id, { status: "done" });
  store.trace(job.id, "joe", "reject", "added no test; did not meet the item");
  expect(store.workBySubject().get("NS-1")?.status).toBe("rejected");
  expect(store.rejectionsOf("NS-1")).toEqual([{ job: job.id, actor: "joe", body: "added no test; did not meet the item" }]);
  store.trace(job.id, "joe", "clear", "retry");
  expect(store.workBySubject().get("NS-1")?.status).toBe("cleared");
  expect(store.rejectionsOf("NS-1")).toHaveLength(1);
});
