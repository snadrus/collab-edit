import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { roleForToken } from "../../packages/core/src/access.ts";
import {
  ensureTokens,
  freshTokens,
  joinRoomFragment,
  liveShareLink,
  permitsRole,
  rejectReason,
  roleShareLinks,
  rotateToken,
  splitRoomFragment,
  stripTokens,
  withRoleToken,
} from "../src/roles.ts";

describe("role links", () => {
  it("reads &r= from the fragment and leaves the room secret alone", () => {
    assert.deepEqual(splitRoomFragment("#roomsecret"), { secret: "roomsecret", token: "", fp: "" });
    assert.deepEqual(splitRoomFragment("#roomsecret&r=EditTok_1"), { secret: "roomsecret", token: "EditTok_1", fp: "" });
    const fp = "v=pf1&d=abc";
    const split = splitRoomFragment("#roomsecret&r=ViewTok_9&fp=" + encodeURIComponent(fp));
    assert.equal(split.secret, "roomsecret");
    assert.equal(split.token, "ViewTok_9");
    assert.equal(split.fp, fp);
    assert.equal(joinRoomFragment(split).includes("r=ViewTok_9"), true);
  });

  it("a live link with no token keeps default edit access", () => {
    const tokens = freshTokens();
    assert.equal(roleForToken("edit", tokens, ""), "edit");
    assert.equal(roleForToken("edit", tokens, tokens.comment), "comment");
    assert.equal(roleForToken("edit", tokens, tokens.view), "view");
    assert.equal(roleForToken("edit", tokens, tokens.edit), "edit");
    assert.equal(roleForToken("view", tokens, "no-such"), "view");
  });

  it("builds Edit, Comment, and View links and strips the role token from the live link", () => {
    const tokens = { edit: "editTok1", comment: "commTok1", view: "viewTok1" };
    const href = "https://example.test/provendeck/d/abc?wire=test#roomsecret";
    const links = roleShareLinks(href, tokens);
    assert.equal(new URL(links.live).hash, "#roomsecret");
    assert.equal(new URL(links.edit).hash, "#roomsecret&r=editTok1");
    assert.equal(new URL(links.comment).hash, "#roomsecret&r=commTok1");
    assert.equal(new URL(links.view).hash, "#roomsecret&r=viewTok1");
    assert.equal(new URL(liveShareLink(links.comment)).hash, "#roomsecret");
    assert.equal(new URL(withRoleToken(href, tokens.view)).hash.includes("r=viewTok1"), true);
  });

  it("rotating a token invalidates the previous link of that role", () => {
    const tokens = freshTokens();
    const oldComment = tokens.comment;
    const next = rotateToken(tokens, "comment");
    assert.notEqual(next.comment, oldComment);
    assert.equal(roleForToken("edit", next, oldComment), "edit");
    assert.equal(roleForToken("edit", next, next.comment), "comment");
    assert.equal(next.edit, tokens.edit);
    assert.equal(next.view, tokens.view);
  });

  it("strips tokens from guest copies and fills missing owner tokens once", () => {
    const tokens = freshTokens();
    const guest = stripTokens({ title: "Deck", tokens, rev: 1 });
    assert.equal("tokens" in guest, false);
    const filled = ensureTokens({ edit: tokens.edit });
    assert.equal(filled.edit, tokens.edit);
    assert.equal(filled.comment.length >= 6, true);
    assert.equal(filled.view.length >= 6, true);
  });

  it("enforces comment and view permissions", () => {
    assert.equal(permitsRole("edit", "op"), true);
    assert.equal(permitsRole("comment", "op"), false);
    assert.equal(permitsRole("comment", "comment:add"), true);
    assert.equal(permitsRole("comment", "thread"), true);
    assert.equal(permitsRole("comment", "sel"), true);
    assert.equal(permitsRole("view", "sel"), true);
    assert.equal(permitsRole("view", "comment:add"), false);
    assert.equal(permitsRole("view", "op"), false);
    assert.equal(permitsRole("view", "qa:ask"), true);
    assert.equal(permitsRole("comment", "qa:vote"), true);
    assert.equal(rejectReason("comment"), "comment only");
  });
});
