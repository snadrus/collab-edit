import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeThread } from "../packages/core/src/threads.ts";

const base = {
  id: "thread01",
  sid: "session01",
  name: "Ada",
  color: "#2196f3",
  text: "Please check",
  ts: 1,
  quote: "hello",
  resolved: false,
  replies: [],
};

test("sanitize keeps one reaction per person per emoji", () => {
  const kept = sanitizeThread({
    ...base,
    reactions: [
      { emoji: "👍", sid: "session01", name: "Ada" },
      { emoji: "👍", sid: "session01", name: "Ada" },
      { emoji: "nope", sid: "session01", name: "Ada" },
      { emoji: "🎉", sid: "other01", name: "Grace" },
    ],
  });
  assert.deepEqual(kept?.reactions, [
    { emoji: "👍", sid: "session01", name: "Ada" },
    { emoji: "🎉", sid: "other01", name: "Grace" },
  ]);
});

test("sanitize keeps a short assignee and drops an empty one", () => {
  const kept = sanitizeThread({ ...base, assignee: "  Grace Hopper " });
  assert.equal(kept?.assignee, "Grace Hopper");
  const cleared = sanitizeThread({ ...base, assignee: "   " });
  assert.equal(cleared?.assignee, undefined);
  const long = sanitizeThread({ ...base, assignee: "x".repeat(80) });
  assert.equal(long?.assignee?.length, 40);
});
