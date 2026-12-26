import assert from "node:assert/strict";
import { validateReattempt, getAvailableDeliverySlots, isAllowedAddressCity } from "../src/services/validationService.js";

const day = "2026-12-26";
const tenPm = new Date("2026-12-26T16:30:00Z");
const onePm = new Date("2026-12-26T07:30:00Z");
for (const slot of ["morning", "afternoon", "evening"]) {
    assert.throws(() => validateReattempt(day, slot, tenPm));
}
assert.deepEqual(getAvailableDeliverySlots(day, onePm), ["afternoon", "evening"]);
assert.throws(() => validateReattempt("2026-12-27", "morning", tenPm));
assert.equal(validateReattempt("2026-12-28", "morning", tenPm), true);
process.env.ADDRESS_SAME_CITY_ONLY = "true";
assert.equal(isAllowedAddressCity(" lucknow ", "Lucknow"), true);
assert.equal(isAllowedAddressCity("Mumbai", "Lucknow"), false);
console.log("All delivery time and city safety tests passed.");
