import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getPhotoJobs, getUnbatchedJobs, type EditingJob } from "./api.ts";
import { newestMask, photoVersions } from "./masks.ts";

const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });

const job = (id: number, photoId = "photo", operationCode = "DODGE_BURN") =>
  ({ id: `job-${id}`, operationCode, status: "completed", createdAt: "2026-12-27T00:00:00Z", original: { id: photoId } }) as EditingJob;

/** A server that answers `/jobs/` from a list, a page at a time. `filters`: whether it knows `imageId`. */
function serve(jobs: EditingJob[], { filters = true } = {}) {
  const asked: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost");
    asked.push(url.pathname + url.search);
    const imageId = filters ? url.searchParams.get("imageId") : null;
    const found = imageId ? jobs.filter((entry) => entry.original.id === imageId) : jobs;
    const page = Number(url.searchParams.get("page"));
    const size = Number(url.searchParams.get("pageSize"));
    const results = found.slice((page - 1) * size, page * size);
    return Response.json({ count: found.length, next: page * size < found.length ? "more" : null, previous: null, results });
  };
  return asked;
}

test("All jobs and History ask for the jobs that belong to no batch", async () => {
  const asked = serve([job(1)]);
  await getUnbatchedJobs(3);
  assert.deepEqual(asked, ["/api/v1/jobs/?batch=none&page=3&pageSize=24"]);
});

test("a photo's page asks for that photo's jobs, every page of them", async () => {
  const jobs = [...Array.from({ length: 249 }, (_, index) => job(index)), job(249, "photo", "SKIN_MASK"), job(250, "other")];
  const asked = serve(jobs);
  const found = await getPhotoJobs("photo");
  assert.deepEqual(asked, [1, 2, 3].map((page) => `/api/v1/jobs/?imageId=photo&page=${page}&pageSize=100`));
  assert.equal(photoVersions(found, "photo").length, 249, "the version strip has the versions past the first page");
  assert.equal(newestMask(found, "photo")?.id, "job-249", "and the saved mask is found");
});

test("a server that does not know the filter is asked for one page, not for every job of the account", async () => {
  const asked = serve(Array.from({ length: 500 }, (_, index) => job(index, index % 2 ? "photo" : "other")), { filters: false });
  const found = await getPhotoJobs("photo");
  assert.equal(asked.length, 1);
  assert.equal(found.length, 100);
});

test("a job that moved to the next page meanwhile is listed once", async () => {
  serve([...Array.from({ length: 100 }, (_, index) => job(index)), job(99)]);
  assert.equal((await getPhotoJobs("photo")).length, 100);
});
