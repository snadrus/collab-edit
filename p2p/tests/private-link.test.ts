import assert from "node:assert/strict";
import { test } from "node:test";
import { splitPrivateFragment, withPrivateFragment } from "../src/private-link.ts";

test("private fragment splits from the room secret", () => {
  const fp = "v=pf1&d=abc&k=def&piece=bafk&cid=bafy&iv=x&fk=y&name=a.fipen";
  const url = withPrivateFragment("https://x.example/fipen/?cid=1#roomsecret", fp);
  const hash = new URL(url).hash;
  assert.deepEqual(splitPrivateFragment(hash), { secret: "roomsecret", fp });
  assert.deepEqual(splitPrivateFragment(new URL(withPrivateFragment("https://x.example/fipen/", fp)).hash), { secret: "", fp });
  assert.deepEqual(splitPrivateFragment("#roomsecret"), { secret: "roomsecret", fp: "" });
  assert.equal(new URL(url).search, "?cid=1");
});
