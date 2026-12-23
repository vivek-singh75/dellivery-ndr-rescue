
import {

    getTodayDate,

    validateDeliveryDate

} from "../services/validationService.js";

import ValidationError from "../errors/ValidationError.js";


// ==================== CONVERT OFFSET TO DATE ====================

export function dayOffsetToDate(

    dayOffset,

    today = getTodayDate()

) {

    // Validate day offset

    if (!Number.isInteger(dayOffset)) {

        throw new ValidationError(
            "Day offset must be an integer"
        );

    }


    if (dayOffset < 0 || dayOffset > 3) {

        throw new ValidationError(
            "Delivery must be within 0 to 3 days"
        );

    }


    // Create date using UTC to avoid timezone shifts

    const date = new Date(
        `${today}T00:00:00.000Z`
    );


    if (

        !Number.isFinite(date.getTime()) ||

        date.toISOString().slice(0, 10) !== today

    ) {

        throw new ValidationError(
            "Invalid reference date"
        );

    }


    // Add requested number of days

    date.setUTCDate(

        date.getUTCDate() + dayOffset

    );


    return date.toISOString().slice(0, 10);

}


// ==================== RESOLVE DELIVERY DATE ====================

export function resolveDeliveryDate(dayOffset) {

    const date = dayOffsetToDate(dayOffset);


    // Existing Day 1 validation

    validateDeliveryDate(date);


    return date;

}
