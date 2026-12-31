import assert from "node:assert/strict";
import { test } from "node:test";
import { keptHeights, missingRoom, movedBy, otherHeight, otherSize, outOfSight, placeToHold, takenBack, type Place } from "./mode-place.ts";

/** The panel’s numbers at 1366x640 with Heal open in Standard, on the photo page. */
const heal: Place = { y: 331, top: 218, tools: 28, below: 253 };
const place = (over: Partial<Place>): Place => ({ ...heal, ...over });

test("the scroll is how far the selector left its place, down or up", () => {
  assert.equal(movedBy(heal, place({ y: 381 })), 50);
  assert.equal(movedBy(heal, place({ y: 273 })), -58);
  assert.equal(movedBy(heal, heal), 0);
});

test("a part of a pixel is no move, so nothing is kept or scrolled for it", () => {
  assert.equal(movedBy(heal, place({ y: 331.4 })), 0);
  assert.equal(movedBy(heal, place({ y: 330.6 })), 0);
  assert.equal(movedBy(heal, place({ y: 331.6 })) > 0, true);
});

test("a press that finds the selector a part of a pixel beside its place holds it in that same place", () => {
  // At 125% half a pixel of the screen was missing after the last choice. All but the place is as it is now.
  const now = place({ y: 330.6, top: 268 });
  assert.deepEqual(placeToHold(heal, now), { ...now, y: 331 });
});

test("a selector that stands elsewhere is held from where it is, and so is the first one that is pressed", () => {
  assert.deepEqual(placeToHold(null, heal), heal);
  // The customer scrolled in between. Half a pixel is a move here too.
  for (const y of [271, 330.5, 331.5]) assert.deepEqual(placeToHold(heal, place({ y })), place({ y }));
});

test("where the scale of the screen is not a whole number, the parts of a pixel do not add up, however many choices", () => {
  for (const scale of [1.25, 1.75, 2.25, 2.625, 2.75]) {
    let [held, y]: [Place | null, number] = [null, heal.y];
    for (let turn = 0; turn < 30; turn += 1) {
      held = placeToHold(held, place({ y }));
      // The browser scrolls by whole pixels of the screen, and half of one can be missing each time, always on the same side.
      y = held.y - 0.5 / scale;
    }
    assert.equal(held?.y, heal.y);
  }
});

test("a place held against itself gives the heights it has", () => {
  assert.deepEqual(keptHeights(heal, heal), { top: heal.top, foot: heal.tools + heal.below });
});

test("a top part that got shorter keeps the height it had", () => {
  assert.deepEqual(keptHeights(heal, place({ y: 273, top: 160 })), { top: 218, foot: 281 });
});

test("the list of tools that are on got shorter: the top part takes over what it lost", () => {
  const now = place({ y: 243, top: 160, tools: 0 });
  const kept = keptHeights(heal, now);
  assert.equal(kept.top + now.tools, heal.top + heal.tools);
});

test("the list got longer: the top part gives that much back, and never less than nothing", () => {
  assert.equal(keptHeights(heal, place({ tools: 58 })).top, 188);
  assert.equal(keptHeights(place({ top: 20, tools: 0 }), place({ top: 20, tools: 90 })).top, 0);
});

test("free space above the foot is not counted: two places that differ only by it keep the same heights", () => {
  // In a tall panel the foot stands at the bottom, so the free space shows only in where the selector is.
  assert.deepEqual(keptHeights(place({ y: 700 }), place({ y: 640, top: 160 })), keptHeights(heal, place({ y: 273, top: 160 })));
});

test("what went away below the selector is kept too, or a foot at the bottom would sink", () => {
  // The line that said why no price came is gone with the change: the foot was 45 taller.
  const now = place({ y: 376, below: 208 });
  assert.equal(keptHeights(heal, now).foot, now.tools + heal.below);
});

test("choosing one mode after the other keeps the same heights each time", () => {
  const standard = heal;
  const premium = place({ y: 273, top: 160, tools: 12 });
  let before = standard;
  for (let turn = 0; turn < 10; turn += 1) {
    const now = turn % 2 ? standard : premium;
    const kept = keptHeights(before, now);
    before = { ...now, y: standard.y, top: Math.max(now.top, kept.top), below: Math.max(now.below, kept.foot - now.tools) };
    assert.equal(before.top + before.tools, standard.top + standard.tools);
    assert.equal(before.below, standard.below);
  }
});

test("a page that cannot scroll as far as the selector sank gets that much room at its end", () => {
  // It ends at the window’s end already: only the way itself is missing.
  assert.equal(missingRoom(74, 844, 844), 74);
  // It ends 175 above the window’s end: that is not scrolled either.
  assert.equal(missingRoom(74, 1133, 958), 249);
  // It goes on below the window, further than the way.
  assert.equal(missingRoom(74, 844, 1000), 0);
});

test("a page that got shorter than it was scrolled: the browser took its scroll back", () => {
  // At 390x844 with Heal open, at the page’s end: Premium has 100 less above the selector, which stands in its place by chance.
  assert.equal(takenBack(405, 305), true);
  assert.equal(takenBack(405, 405), false);
  assert.equal(takenBack(0, 0), false);
  // A part of a pixel is no move here either.
  assert.equal(takenBack(405.3, 405), false);
});

test("a page that is scrolled further than before was not taken back", () => {
  // Some browsers scroll along by themselves when something above gets taller, and then nothing has to be put back.
  assert.equal(takenBack(305, 405), false);
});

test("a panel that got taller or shorter has another height, and the photo beside it would move with it", () => {
  // At 1280x600 with Heal open: it was held at the 523 of Premium, and Standard takes all there is.
  assert.equal(otherHeight(523, 600), true);
  // At 1024x600: the line that said why no price came is gone with the change.
  assert.equal(otherHeight(596.3, 537.9), true);
  assert.equal(otherHeight(523, 523), false);
  // A part of a pixel is no move here either.
  assert.equal(otherHeight(537.9, 538), false);
});

test("on a phone all else is out of sight as long as the panel starts behind the pinned photo", () => {
  // At 390x664 with Heal open, at the page’s end: the panel starts at 60, with Premium at 160, and the photo ends at 298.
  assert.equal(outOfSight(60, 298), true);
  assert.equal(outOfSight(160, 298), true);
  assert.equal(outOfSight(298, 298), true);
  // At 430x820, a little above the page’s end: Premium would bring the tools out from behind the photo.
  assert.equal(outOfSight(394, 369), false);
});

test("where no photo is pinned, all else is out of sight as long as the panel starts above the window", () => {
  // New batch has no photo.
  assert.equal(outOfSight(-94, 0), true);
  assert.equal(outOfSight(0, 0), true);
  assert.equal(outOfSight(71, 0), false);
  // A phone held sideways, at 667x375: the photo goes with the page, and the versions and the tools stand between it and the panel.
  assert.equal(outOfSight(-51, -196), true);
  assert.equal(outOfSight(93, -52), false);
  assert.equal(outOfSight(245, 100), false);
});

test("a window that got wider, narrower, higher or lower, or was turned, has another size", () => {
  const kept = { width: 390, height: 844 };
  for (const now of [{ width: 430, height: 844 }, { width: 360, height: 844 }, { width: 390, height: 900 }, { width: 390, height: 700 }, { width: 844, height: 390 }]) {
    assert.equal(otherSize(kept, now), true);
  }
});

test("the same layout is no other size, whatever the bars of the browser do", () => {
  assert.equal(otherSize({ width: 390, height: 844 }, { width: 390, height: 844 }), false);
});
