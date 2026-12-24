import assert from "node:assert/strict";
import { test } from "node:test";
import { splitPrivateFragment, withPrivateFragment } from "../src/private-link.ts";
import { joinRoomFragment, splitRoomFragment } from "../src/roles.ts";

test("private fragment splits from the room secret", () => {
  const fp = "v=pf1&d=abc&k=def&piece=bafk&cid=bafy&iv=x&fk=y&name=a.fipen";
  const url = withPrivateFragment("https://x.example/fipen/?cid=1#roomsecret", fp);
  const hash = new URL(url).hash;
  assert.deepEqual(splitPrivateFragment(hash), { secret: "roomsecret", fp });
  assert.deepEqual(splitPrivateFragment(new URL(withPrivateFragment("https://x.example/fipen/", fp)).hash), { secret: "", fp });
  assert.deepEqual(splitPrivateFragment("#roomsecret"), { secret: "roomsecret", fp: "" });
  assert.equal(new URL(url).search, "?cid=1");
});

test("ProvenSign private fragments keep the room secret and role token out of fp=", () => {
  const fp = "v=pf1&d=abc&k=def&piece=bafk&cid=bafy&iv=x&fk=y&name=lease.pdf";
  const hash = "#" + joinRoomFragment({ secret: "roomsecret", token: "signerTok", fp });
  assert.deepEqual(splitPrivateFragment(hash), { secret: "roomsecret&r=signerTok", fp });
  assert.deepEqual(splitRoomFragment(hash), { secret: "roomsecret", token: "signerTok", fp });
  assert.deepEqual(splitRoomFragment("#fp=" + encodeURIComponent(fp)), { secret: "", token: "", fp });
  const onlyFp = withPrivateFragment("https://x.example/provensign/", fp);
  assert.equal(new URL(onlyFp).hash.startsWith("#fp="), true);
  assert.equal(splitPrivateFragment(new URL(onlyFp).hash).fp, fp);
});

