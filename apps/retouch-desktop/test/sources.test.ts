import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { awaitingDevelopment, hasPicture, mediaVersion, screenOf, sourceOf, WORKING_COPY } from "../src/main/sources.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, type RawSettings, type RawState } from "../src/shared/raw.ts";

const ID = "11111111-1111-4111-8111-111111111111";
const SHA = "abcdef0123456789".repeat(4);
const KEY = "0123456789abcdef";
const CACHE = join("cache");

const raw = (state: RawState, recipeKey: string | null = state === "ready" ? KEY : null): RawSettings => ({
  ...NOTHING_REPORTED, recipe: structuredClone(DEFAULT_RECIPE), recipeKey, camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [], state, message: null,
});
const rawPhoto = (state: RawState, recipeKey?: string | null) => ({
  id: ID, format: "raw", snapshotPath: null, path: join("photos", "IMG_1.CR3"), status: "ready" as const, sha256: SHA, message: null,
  settings: { raw: raw(state, recipeKey) },
});
const jpegPhoto = { id: ID, format: "jpeg", snapshotPath: null, path: join("photos", "a.jpg"), status: "ready" as const, sha256: SHA, message: null, settings: {} };

test("sourceOf: a RAW reads its working copy, a Lightroom photo its snapshot, any other its original", () => {
  assert.equal(WORKING_COPY, "developed.tif");
  assert.equal(sourceOf(rawPhoto("ready"), CACHE), join(CACHE, ID, "developed.tif"));
  assert.equal(sourceOf(rawPhoto("provisional"), CACHE), join(CACHE, ID, "developed.tif"));
  const snapshot = join("snapshots", ID, "a.tif");
  assert.equal(sourceOf({ ...jpegPhoto, format: "tiff", snapshotPath: snapshot }, CACHE), snapshot);
  assert.equal(sourceOf(jpegPhoto, CACHE), jpegPhoto.path);
});

test("sourceOf: a .urxm photo reads its decrypted TIFF, never the .urxm", () => {
  const urxm = { ...jpegPhoto, format: "urxm", path: join("photos", "a.urxm") };
  assert.equal(sourceOf(urxm, CACHE), join(CACHE, ID, "opened.tif"));
  assert.equal(sourceOf({ ...urxm, snapshotPath: join("snapshots", ID, "a.urxm") }, CACHE), join(CACHE, ID, "opened.tif"));
});

test("awaitingDevelopment: provisional and developing wait; ready, failed and a JPEG do not", () => {
  assert.equal(awaitingDevelopment(rawPhoto("provisional")), true);
  assert.equal(awaitingDevelopment(rawPhoto("developing")), true);
  assert.equal(awaitingDevelopment(rawPhoto("ready")), false);
  assert.equal(awaitingDevelopment(rawPhoto("failed")), false);
  assert.equal(awaitingDevelopment(jpegPhoto), false);
});

test("screenOf changes with the recipe key and the state", () => {
  const ready = screenOf(rawPhoto("ready"));
  assert.notEqual(screenOf(rawPhoto("ready", "fedcba9876543210")), ready);
  assert.notEqual(screenOf(rawPhoto("developing", KEY)), ready);
  assert.notEqual(screenOf(rawPhoto("provisional", null)), screenOf(rawPhoto("developing", null)));
  assert.equal(screenOf(rawPhoto("ready")), ready);
  assert.equal(screenOf(jpegPhoto), `ready ${SHA}   `);
});

test("mediaVersion: the SHA-256's start, and for a RAW its recipe key or state", () => {
  assert.equal(mediaVersion(jpegPhoto), SHA.slice(0, 8));
  assert.equal(mediaVersion(rawPhoto("ready")), `${SHA.slice(0, 8)}-${KEY.slice(0, 8)}`);
  assert.equal(mediaVersion(rawPhoto("provisional")), `${SHA.slice(0, 8)}-provisional`);
  assert.equal(mediaVersion(rawPhoto("developing")), `${SHA.slice(0, 8)}-developing`);
  assert.equal(mediaVersion(rawPhoto("developing", KEY)), `${SHA.slice(0, 8)}-developing`);
});

test("hasPicture is true for other formats and only with the screen file for a RAW", () => {
  const none = () => false;
  const only = (...names: string[]) => (path: string) => names.some((name) => path === join(CACHE, ID, name));
  assert.equal(hasPicture(jpegPhoto, CACHE, none), true);
  assert.equal(hasPicture(rawPhoto("provisional"), CACHE, none), false);
  assert.equal(hasPicture(rawPhoto("provisional"), CACHE, only("screen.jpg")), false);
  assert.equal(hasPicture(rawPhoto("provisional"), CACHE, only("screen.jpg", "thumb.jpg")), true);
  assert.equal(hasPicture(rawPhoto("ready"), CACHE, only("thumb.jpg")), false);
});
