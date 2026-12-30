import assert from "node:assert/strict";
import { test } from "node:test";
import { drawnOf, elementsIn, textOf } from "./drawn.ts";

const QUESTION = "Remove this session? Its retouching is deleted and can’t be brought back. Exports that are not finished are stopped. The photos stay on your disk.";

test("Remove asks first and says that the retouching is lost; the words stand under the name, so the buttons keep their place", async () => {
  const row = await drawnOf("src/renderer/sessions-screen.tsx", "SessionRow");
  const removed: string[] = [];
  const session = { id: "s1", name: "Wedding", kind: "folder", photoCount: 12 };
  const { tree, act } = row({ session, act: (call: unknown) => call }, { removeSession: (id: string) => removed.push(id) });
  const press = (words: string) => act(() => elementsIn(tree(), "button").find((one) => textOf(one) === words)!.props.onClick());
  const buttons = () => elementsIn(tree(), "button").map(textOf);

  assert.ok(!textOf(tree()).includes("Remove this session?"));
  press("Remove");
  assert.deepEqual(removed, []);
  assert.deepEqual(buttons(), ["Remove", "Cancel"]);
  // The question can break into lines only in the text part; the group beside it holds the two buttons alone.
  const text = elementsIn(tree(), "div").find((one) => one.props.className === "session-text")!;
  assert.deepEqual([...elementsIn(text, "h3"), ...elementsIn(text, "p")].map(textOf), ["Wedding", "12 photos", QUESTION]);
  const group = elementsIn(tree(), "div").find((one) => one.props.role === "group")!;
  assert.equal(textOf(group), "RemoveCancel");
  // A screen reader hears the question with the buttons.
  assert.equal(group.props["aria-label"], "Remove this session");
  assert.equal(textOf(elementsIn(text, "p").find((one) => one.props.id === group.props["aria-describedby"])), QUESTION);

  press("Cancel");
  assert.deepEqual(buttons(), ["Open", "Rename", "Remove"]);
  assert.ok(!textOf(tree()).includes("Remove this session?"));
  press("Remove");
  press("Remove");
  assert.deepEqual(removed, ["s1"]);
});
