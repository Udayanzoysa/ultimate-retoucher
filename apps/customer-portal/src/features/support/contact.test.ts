import assert from "node:assert/strict";
import { test } from "node:test";
import { supportEmail, whatsappLink } from "./contact.ts";

test("whatsappLink keeps digits only", () => {
  assert.equal(whatsappLink("+94 77 123 4567"), "https://wa.me/94771234567");
  assert.equal(whatsappLink("(+94) 77-123-4567"), "https://wa.me/94771234567");
  assert.equal(whatsappLink("call me"), null);
  assert.equal(whatsappLink("1234567"), null);
  assert.equal(whatsappLink("1234567890123456"), null);
  assert.equal(whatsappLink(""), null);
  assert.equal(whatsappLink(undefined), null);
});

test("supportEmail accepts one good address", () => {
  assert.equal(supportEmail("help@example.com"), "help@example.com");
  assert.equal(supportEmail(" help@example.com "), "help@example.com");
  assert.equal(supportEmail("help.example.com"), null);
  assert.equal(supportEmail("help me@example.com"), null);
  assert.equal(supportEmail("a@b@example.com"), null);
  assert.equal(supportEmail("help@example"), null);
  assert.equal(supportEmail(undefined), null);
});
