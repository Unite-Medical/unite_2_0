import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the mobile pick action forwards the picker's session headers to the pick scan route", () => {
  const source = readFileSync(new URL("../api/wms/mobile.js", import.meta.url), "utf8");
  // An IncomingMessage exposes headers through a prototype getter, so `{...req}` loses the session cookie.
  assert.doesNotMatch(source, /pickScan\(\s*\{\s*\.\.\.req\b/);
  assert.match(source, /pickScan\(\s*\{[^}]*headers:\s*req\.headers/);
});
