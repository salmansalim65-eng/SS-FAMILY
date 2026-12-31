import test from "node:test";
import assert from "node:assert/strict";
import { groupTasksByAssignee, saraBucketsFirst } from "./assignee-groups.ts";

const tasks = [
  { id: "one", people: ["farhan"] },
  { id: "two", people: ["ahsan", "farhan", "ahsan"] },
  { id: "three", people: [] },
];
const ids = (task) => task.people;
const compact = (groups) => Object.fromEntries(groups.map((g) => [g.id ?? "unassigned", g.tasks.map((t) => t.id)]));
test("groups tasks under each actual assignee, with unassigned separately", () => {
  assert.deepEqual(compact(groupTasksByAssignee(tasks, ids)), {
    farhan: ["one", "two"], ahsan: ["two"], unassigned: ["three"],
  });
});
test("a selected assignee does not show co-assignees or unassigned tasks", () => {
  assert.deepEqual(compact(groupTasksByAssignee(tasks, ids, "ahsan")), { ahsan: ["two"] });
});
test("empty results and unknown assignees produce no groups", () => {
  assert.deepEqual(groupTasksByAssignee([], ids), []);
  assert.deepEqual(groupTasksByAssignee(tasks, ids, "missing"), []);
});

test("moves the actual Sara bucket first without changing other order or source", () => {
  const buckets = [{ id: "a", name: "To do" }, { id: "b", name: "Sara (AI)" }, { id: "c", name: "Hifz" }, { id: "d", name: "Sara (AI)" }];
  assert.deepEqual(saraBucketsFirst(buckets, new Set(["d"])).map(b => b.id), ["d", "a", "b", "c"]);
  assert.deepEqual(buckets.map(b => b.id), ["a", "b", "c", "d"]);
  assert.deepEqual(saraBucketsFirst([{ id: "a", name: "To do" }, { id: "c", name: "Hifz" }]).map(b => b.id), ["a", "c"]);
  assert.deepEqual(saraBucketsFirst(buckets).map(b => b.id), ["b", "d", "a", "c"]);
});
