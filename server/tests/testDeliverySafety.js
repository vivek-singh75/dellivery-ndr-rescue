import assert from "node:assert/strict";
import { validateReattempt, getAvailableDeliverySlots, isAllowedAddressCity } from "../src/services/validationService.js";

const day = "2026-12-26";
const tenPm = new Date("2026-12-26T16:30:00Z");
const onePm = new Date("2026-12-26T07:30:00Z");
for (const slot of ["morning", "afternoon", "evening"]) {
    assert.throws(() => validateReattempt(day, slot, tenPm));
}
assert.deepEqual(getAvailableDeliverySlots(day, onePm), ["afternoon", "evening"]);
// 4:59 PM IST: evening booking still permitted. 5 PM cutoff is strict.
const beforeEveningCutoff = new Date("2026-12-26T11:29:00Z");
const eveningCutoff = new Date("2026-12-26T11:30:00Z");
const atReportedTime = new Date("2026-12-26T12:22:00Z"); // 5:52 PM IST
assert.deepEqual(getAvailableDeliverySlots(day, beforeEveningCutoff), ["evening"]);
assert.deepEqual(getAvailableDeliverySlots(day, eveningCutoff), []);
assert.deepEqual(getAvailableDeliverySlots(day, atReportedTime), []);
assert.throws(() => validateReattempt(day, "evening", atReportedTime), /booking.*closed/i);
assert.equal(validateReattempt("2026-12-28", "morning", atReportedTime), true);
assert.deepEqual(getAvailableDeliverySlots(day, new Date("2026-12-26T04:30:00Z")), ["afternoon", "evening"]); // 10 AM IST
assert.deepEqual(getAvailableDeliverySlots(day, new Date("2026-12-26T08:30:00Z")), ["evening"]); // 2 PM IST
console.log("Same-day booking cutoffs and reported 5:52 PM case: PASSED");
assert.throws(() => validateReattempt("2026-12-27", "morning", tenPm));
assert.equal(validateReattempt("2026-12-28", "morning", tenPm), true);
process.env.ADDRESS_SAME_CITY_ONLY = "true";
assert.equal(isAllowedAddressCity(" lucknow ", "Lucknow"), true); 
assert.equal(isAllowedAddressCity("Mumbai", "Lucknow"), false); 
console.log("All delivery time and city safety tests passed.");
  