import assert from "node:assert/strict";
import { test } from "node:test";
import { canChange, canChangePlan, canGiveFreeLicence, canReconcile, canSee, menuFor, roleLabel, staffRole, type Area, type StaffRole } from "./roles.ts";

const O = "owner", F = "finance", S = "support";
// A literal copy of the table in the database plan (section 6): area → [see, change].
const table: Record<Area, [StaffRole[], StaffRole[]]> = {
  overview: [[O, F, S], []],
  customers: [[O, F, S], [O, S]],
  payments: [[O, F], [O, F]],
  credits: [[O, F], [O, F]],
  licences: [[O, S], [O, S]],
  prices: [[O, F], [O]],
  reports: [[O, F], []],
  usage: [[O, F], []],
  releases: [[O], [O]],
  notices: [[O, S], [O, S]],
  errorReports: [[O, S], [O, S]],
  staff: [[O], [O]],
  audit: [[O], []],
  jobs: [[O, S], [O, S]],
};

test("the role table matches the database plan", () => {
  for (const [area, [see, change]] of Object.entries(table) as [Area, [StaffRole[], StaffRole[]]][]) {
    for (const role of [O, F, S] as StaffRole[]) {
      assert.equal(canSee(role, area), see.includes(role), `see ${role} ${area}`);
      assert.equal(canChange(role, area), change.includes(role), `change ${role} ${area}`);
    }
  }
  assert.equal(canGiveFreeLicence("owner"), true);
  assert.equal(canGiveFreeLicence("finance"), false);
  assert.equal(canGiveFreeLicence("support"), false);
});

test("menuFor keeps the order and drops what the role can’t open", () => {
  const labels = (role: StaffRole) => menuFor(role).map((item) => item.label);
  assert.deepEqual(labels("finance"), ["Overview", "Customers", "Payments", "Credits", "Prices", "Reports", "Usage"]);
  assert.deepEqual(labels("support"), ["Overview", "Customers", "Licences & computers", "Notices", "Error reports", "Website editor jobs"]);
  assert.deepEqual(labels("owner"), ["Overview", "Customers", "Payments", "Credits", "Licences & computers", "Prices", "Reports", "Usage",
    "App releases", "Notices", "Error reports", "Staff", "Audit log", "Website editor jobs"]);
  assert.deepEqual(menuFor("owner").map((item) => item.to), ["/", "/customers", "/payments", "/credits", "/licences", "/prices", "/reports",
    "/usage", "/releases", "/notices", "/error-reports", "/staff", "/audit", "/jobs"]);
});

test("finance cannot see jobs", () => {
  assert.equal(canSee("finance", "jobs"), false);
  assert.equal(canReconcile("finance"), false);
});

test("support may reconcile and may not change a plan", () => {
  assert.equal(canReconcile("support"), true);
  assert.equal(canReconcile("owner"), true);
  assert.equal(canChangePlan("support"), false);
  assert.equal(canChangePlan("finance"), false);
  assert.equal(canChangePlan("owner"), true);
});

test("staffRole lowercases and refuses customers", () => {
  assert.equal(staffRole("OWNER"), "owner");
  assert.equal(staffRole("Finance"), "finance");
  assert.equal(staffRole("support"), "support");
  assert.equal(staffRole("customer"), null);
  assert.equal(staffRole("administrator"), null);
  assert.equal(staffRole(null), null);
  assert.equal(staffRole(undefined), null);
});

test("roleLabel", () => {
  assert.equal(roleLabel("owner"), "Owner");
  assert.equal(roleLabel("FINANCE"), "Finance");
  assert.equal(roleLabel("Support"), "Support");
  assert.equal(roleLabel("customer"), "—");
  assert.equal(roleLabel(""), "—");
});
