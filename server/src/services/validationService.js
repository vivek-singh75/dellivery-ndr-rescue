
import { checkPincode } from "./tmsClient.js";

import ValidationError from "../errors/ValidationError.js";


// ==================== VALID SLOTS ====================

const VALID_SLOTS = [
    "morning",
    "afternoon",
    "evening"
];
 

// ==================== INDIAN DATE ====================

export function getTodayDate() {

    const parts = new Intl.DateTimeFormat("en-GB", {

        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"

    }).formatToParts(new Date());

    const year = parts.find(p => p.type === "year").value;

    const month = parts.find(p => p.type === "month").value;

    const day = parts.find(p => p.type === "day").value;

    return `${year}-${month}-${day}`;

}


// ==================== DELIVERY DATE ====================

export function validateDeliveryDate(date) {

    if (
        typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {

        throw new ValidationError(
            "Date must be in YYYY-MM-DD format"
        );

    }

    const selectedDate = new Date(`${date}T00:00:00Z`);

    if (
        Number.isNaN(selectedDate.getTime()) ||
        selectedDate.toISOString().slice(0, 10) !== date
    ) {

        throw new ValidationError("Invalid delivery date");

    }

    const today = new Date(
        `${getTodayDate()}T00:00:00Z`
    );

    const maxDate = new Date(today);

    maxDate.setUTCDate(
        maxDate.getUTCDate() + 3
    );

    if (selectedDate < today) {

        throw new ValidationError(
            "Delivery cannot be scheduled in the past"
        );

    }

    if (selectedDate > maxDate) {

        throw new ValidationError(
            "Delivery can only be scheduled up to 3 days ahead"
        );

    }

    if (selectedDate.getUTCDay() === 0) {

        throw new ValidationError(
            "Delivery is not available on Sunday"
        );

    }

    return true;

}


// ==================== DELIVERY SLOT ====================

export function validateDeliverySlot(slot) {

    if (!VALID_SLOTS.includes(slot)) {

        throw new ValidationError(
            "Delivery slot must be morning, afternoon or evening"
        );

    }

    return true;

}


// ==================== REATTEMPT ====================

export function validateReattempt(date, slot) {

    validateDeliveryDate(date);

    validateDeliverySlot(slot);

    return true;

}


// ==================== PINCODE FORMAT ====================

export function validatePincode(pincode) {

    if (!/^[1-9]\d{5}$/.test(String(pincode))) {

        throw new ValidationError(
            "Pincode must be a valid 6-digit Indian pincode"
        );

    }

    return true;

}


// ==================== ADDRESS ====================

export function validateAddress({

    line1,
    landmark,
    city,
    pincode

}) {

    if (
        typeof line1 !== "string" ||
        !line1.trim()
    ) {

        throw new ValidationError(
            "House address is required"
        );

    }

    // Basic house number presence check

    if (!/\p{Nd}/u.test(line1)) {

        throw new ValidationError(
            "House or flat number is required"
        );

    }

    if (
        typeof landmark !== "string" ||
        !landmark.trim()
    ) {

        throw new ValidationError(
            "Landmark is required"
        );

    }

    if (
        typeof city !== "string" ||
        !city.trim()
    ) {

        throw new ValidationError(
            "City is required"
        );

    }

    validatePincode(pincode);

    return true;

}


// ==================== PINCODE API ====================

export async function getPincodeServiceability(

    pincode,
    apiKey

) {

    validatePincode(pincode);

    return checkPincode(
        pincode,
        apiKey
    );

}


// ==================== SERVICEABILITY VALIDATION ====================

export async function validatePincodeServiceability(

    pincode,
    apiKey

) {

    const result = await getPincodeServiceability(

        pincode,
        apiKey

    );

    if (result.valid === false) {

        throw new ValidationError(
            "Invalid pincode"
        );

    }

    if (result.serviceable === false) {

        throw new ValidationError(
            "Delivery is not available at this pincode"
        );

    }

    if (
        result.valid !== true ||
        result.serviceable !== true
    ) {

        throw new Error(
            "Unexpected pincode API response"
        );

    }

    return true;

}
