import { test } from "node:test";
import assert from "node:assert/strict";
import {
  welcomeContactFields,
  missingWelcomeDetails,
  toggleWelcomeIntention,
  hasFlyingIntent,
} from "./memberWelcome.ts";
test("only complete contacts qualify for the short returning member path", () => {
  const profile = Object.fromEntries(
    welcomeContactFields.map(([k]) => [k, "Present"]),
  );
  assert.deepEqual(missingWelcomeDetails(profile), []);
  profile.mobile_phone = "  ";
  assert.deepEqual(missingWelcomeDetails(profile), ["Mobile"]);
  assert.deepEqual(missingWelcomeDetails({ ...profile, home_phone: "03 5550 0000" }), []);
});
test("club-only skips flying and cannot coexist with flying intentions", () => {
  assert.deepEqual(toggleWelcomeIntention(["hire", "review"], "club"), [
    "club",
  ]);
  assert.deepEqual(toggleWelcomeIntention(["club"], "continue"), ["continue"]);
  assert.equal(hasFlyingIntent(["club"]), false);
  assert.equal(hasFlyingIntent(["hire"]), true);
});
