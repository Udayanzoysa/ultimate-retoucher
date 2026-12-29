import assert from "node:assert/strict";
import { test } from "node:test";
import { ENGINE_WORDS, engineProblem } from "../src/renderer/engine-words.ts";

test("the banner says whether the engine couldn’t start or keeps stopping", () => {
  assert.equal(engineProblem({ engine: "failed", engineMessage: "The frozen engine is missing." }),
    "The image engine couldn’t start. The frozen engine is missing.");
  assert.equal(engineProblem({ engine: "failed", engineMessage: null }), "The image engine couldn’t start.");
  assert.equal(engineProblem({ engine: "crashed", engineMessage: "The image engine keeps stopping. Restart Ultimate Retoucher." }),
    "The image engine keeps stopping. Restart Ultimate Retoucher.");
  assert.equal(engineProblem({ engine: "ready", engineMessage: null }), null);
  assert.equal(engineProblem({ engine: "starting", engineMessage: null }), null);
  assert.equal(ENGINE_WORDS.crashed, "The image engine keeps stopping.");
  assert.equal(ENGINE_WORDS.failed, "The image engine couldn’t start.");
});
