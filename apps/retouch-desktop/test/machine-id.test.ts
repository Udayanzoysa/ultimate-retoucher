import assert from "node:assert/strict";
import { test } from "node:test";
import { computerNameOf, machineId } from "../src/main/licence/machine-id.ts";
import { NO_MACHINE_ID } from "../src/main/licence/words.ts";

const REG_OUT = "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    6F1C2A9E-1111-4222-8333-944455556666\r\n";
const REG_ARGS = ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"];

test("Windows MachineGuid, from reg.exe by its full path in SystemRoot", async () => {
  const seen: { file: string; args: string[] }[] = [];
  const id = await machineId("win32", async (file, args) => {
    seen.push({ file, args });
    return REG_OUT;
  }, { SystemRoot: "D:\\WINNT" });
  assert.equal(id, "ur1-6f1c2a9e-1111-4222-8333-944455556666");
  assert.deepEqual(seen, [{ file: "D:\\WINNT\\System32\\reg.exe", args: REG_ARGS }]);
});

test("Windows without SystemRoot runs C:\\Windows\\System32\\reg.exe", async () => {
  const seen: string[] = [];
  await machineId("win32", async (file) => {
    seen.push(file);
    return REG_OUT;
  }, {});
  assert.deepEqual(seen, ["C:\\Windows\\System32\\reg.exe"]);
});

test("Mac IOPlatformUUID", async () => {
  const seen: { file: string; args: string[] }[] = [];
  const id = await machineId("darwin", async (file, args) => {
    seen.push({ file, args });
    return '+-o Root  <class IORegistryEntry>\n    {\n      "IOPlatformUUID" = "ABCD1234-0000-4000-8000-AABBCCDDEEFF"\n    }\n';
  });
  assert.equal(id, "ur1-abcd1234-0000-4000-8000-aabbccddeeff");
  assert.deepEqual(seen, [{ file: "/usr/sbin/ioreg", args: ["-rd1", "-c", "IOPlatformExpertDevice"] }]);
});

test("no id refuses with the message", async () => {
  await assert.rejects(machineId("win32", async () => ""), { code: "no_machine_id", message: NO_MACHINE_ID });
  await assert.rejects(machineId("darwin", async () => "nothing here"), { code: "no_machine_id" });
  await assert.rejects(machineId("win32", async () => { throw new Error("reg failed"); }), { code: "no_machine_id" });
  await assert.rejects(machineId("linux", async () => "x"), { code: "no_machine_id" });
});

test("computer names lose control and format characters", () => {
  assert.equal(computerNameOf("Studio\u200DPC\n"), "StudioPC");
  assert.equal(computerNameOf("\u0007"), "This computer");
  assert.equal([...computerNameOf("x".repeat(150))].length, 100);
  assert.equal(computerNameOf("  Desk  "), "Desk");
});
