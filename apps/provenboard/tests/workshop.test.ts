import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clampChat, formatTimer, liveRemainingMs, parseTimer } from "../src/workshop.ts";

describe("workshop timer and chat helpers", () => {
  it("uses endsAt for a running timer so late joiners share remaining time", () => {
    const timer = parseTimer({ running: true, endsAt: 5_000, remainingMs: 5_000, startedBy: "a" });
    assert.equal(liveRemainingMs(timer, 2_000), 3_000);
    assert.equal(liveRemainingMs({ ...timer, running: false, remainingMs: 1_200 }, 9_000), 1_200);
    assert.equal(formatTimer(65_000), "1:05");
    assert.equal(clampChat("n".repeat(100)).length, 80);
  });
});
