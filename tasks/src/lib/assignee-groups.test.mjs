import test from "node:test";
import assert from "node:assert/strict";
import { groupTasksByAssignee } from "./assignee-groups.ts";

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
