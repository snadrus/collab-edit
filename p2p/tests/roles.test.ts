import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { roleForToken } from "../../packages/core/src/access.ts";
import {
  ensurePdfTokens,
  ensureTokens,
  freshPdfTokens,
  freshTokens,
  permitsPdfRole,
  permitsBoardRole,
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
    assert.equal("signer" in tokens, false);
  });

  it("matches a ProvenSign signer token without changing Pen, Grid, or Deck tokens", () => {
    const tokens = { edit: "editTok1", comment: "commTok1", view: "viewTok1", signer: "signTok1" };
    assert.equal(roleForToken("edit", tokens, tokens.signer), "signer");
    assert.equal(roleForToken("edit", { edit: tokens.edit, comment: tokens.comment, view: tokens.view }, tokens.signer), "edit");
    const href = "https://example.test/provensign/d/abc?wire=test#roomsecret";
    const links = roleShareLinks(href, tokens);
    assert.equal(new URL(links.signer || "").hash, "#roomsecret&r=signTok1");
    const deck = roleShareLinks("https://example.test/provendeck/d/abc#roomsecret", { edit: "editTok1", comment: "commTok1", view: "viewTok1" });
    assert.equal(deck.signer, undefined);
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
    assert.equal(permitsRole("signer", "op"), false);
    assert.equal(permitsRole("signer", "sel"), true);
    assert.equal(rejectReason("signer"), "signer only");
  });

  it("fills ProvenSign signer tokens and leaves Pen tokens without a signer field", () => {
    const pdf = freshPdfTokens();
    assert.equal(typeof pdf.signer, "string");
    assert.equal((pdf.signer || "").length >= 6, true);
    const filled = ensurePdfTokens({ edit: pdf.edit, comment: pdf.comment, view: pdf.view });
    assert.equal(typeof filled.signer, "string");
    const pen = ensureTokens({ edit: pdf.edit });
    assert.equal("signer" in pen, false);
  });

  it("enforces ProvenSign signer permissions and the post-signature lock", () => {
    assert.equal(permitsPdfRole("edit", "annot:add", false).ok, true);
    assert.equal(permitsPdfRole("comment", "annot:add", false).ok, false);
    assert.equal(permitsPdfRole("comment", "comment:add", false).ok, true);
    assert.equal(permitsPdfRole("view", "comment:add", false).reason, "view only");
    assert.equal(permitsPdfRole("signer", "annot:add", false).reason, "signer only");
    assert.equal(permitsPdfRole("signer", "field:complete", false).ok, true);
    assert.equal(permitsPdfRole("signer", "comment:add", false).reason, "signer only");
    assert.equal(permitsPdfRole("edit", "annot:add", true).reason, "locked after signing");
    assert.equal(permitsPdfRole("edit", "field:update", true).reason, "locked after signing");
    assert.equal(permitsPdfRole("comment", "comment:add", true).reason, "locked after signing");
    assert.equal(permitsPdfRole("signer", "sig:append", true).ok, true);
    assert.equal(permitsPdfRole("signer", "field:complete", true).ok, true);
  });

  it("enforces ProvenBoard edit, comment, and view permissions", () => {
    assert.equal(permitsBoardRole("edit", "obj:add"), true);
    assert.equal(permitsBoardRole("comment", "obj:add"), false);
    assert.equal(permitsBoardRole("comment", "comment:add"), true);
    assert.equal(permitsBoardRole("comment", "comment:resolve"), false);
    assert.equal(permitsBoardRole("view", "comment:add"), false);
    assert.equal(permitsBoardRole("view", "sel"), true);
    assert.equal(permitsBoardRole("view", "laser"), true);
    assert.equal(permitsBoardRole("edit", "follow"), true);
    assert.equal(permitsBoardRole("comment", "chat"), true);
    assert.equal(permitsBoardRole("view", "react"), true);
    assert.equal(permitsBoardRole("edit", "spotlight"), true);
    assert.equal(permitsBoardRole("comment", "spotlight"), false);
    assert.equal(permitsBoardRole("view", "timer:start"), false);
    assert.equal(permitsBoardRole("edit", "timer:pause"), true);
    assert.equal(permitsBoardRole("edit", "vote:start"), true);
    assert.equal(permitsBoardRole("edit", "vote:cast"), true);
    assert.equal(permitsBoardRole("edit", "vote:end"), true);
    assert.equal(permitsBoardRole("comment", "vote:cast"), false);
    assert.equal(permitsBoardRole("view", "vote:start"), false);
    assert.equal(permitsBoardRole("comment", "vote:end"), false);
  });
});
