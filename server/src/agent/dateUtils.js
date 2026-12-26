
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


// Full weekday names only; avoid interpreting unrelated short words as dates.
// IST "today" comes from the existing validation service.
const WEEKDAYS = [
    ["sunday", "ravivar", "raviwar", "रविवार", "ஞாயிறு", "ஞாயிற்றுக்கிழமை"],
    ["monday", "somvar", "somwar", "सोमवार", "திங்கள்", "திங்கட்கிழமை"],
    ["tuesday", "mangalvar", "mangalwar", "मंगलवार", "செவ்வாய்", "செவ்வாய்க்கிழமை"],
    ["wednesday", "budhvar", "budhwar", "बुधवार", "புதன்", "புதன்கிழமை"],
    ["thursday", "guruvar", "guruwar", "गुरुवार", "बृहस्पतिवार", "வியாழன்", "வியாழக்கிழமை"],
    ["friday", "shukravar", "shukrawar", "शुक्रवार", "வெள்ளி", "வெள்ளிக்கிழமை"],
    ["saturday", "shanivar", "shaniwar", "शनिवार", "சனி", "சனிக்கிழமை"]
];
const WEEKDAY_LOOKUP = new Map(WEEKDAYS.flatMap((names, day) => names.map(name => [name, day])));
const WEEKDAY_PATTERN = new RegExp(
    "(?<![\\p{L}\\p{M}])(?:" + [...WEEKDAY_LOOKUP.keys()].sort((a,b) => b.length - a.length).join("|") +
    ")(?![\\p{L}\\p{M}])", "giu"
);

export function withoutWeekdayNames(text) {
    return String(text).normalize("NFKC").toLowerCase().replace(WEEKDAY_PATTERN, " ");
}

export function getRequestedWeekday(text, today = getTodayDate()) {
    const value = String(text).normalize("NFKC").toLowerCase();
    const days = [...new Set([...value.matchAll(WEEKDAY_PATTERN)].map(m => WEEKDAY_LOOKUP.get(m[0])))];
    if (!days.length) return null;
    // Don't turn a rejected, conflicting or explicitly ambiguous day into an
    // approved date. Ask again instead of guessing whether "next" means next week.
    if (days.length !== 1 ||
        /\b(?:next|last|previous|this|not|no|nahi|nhi|mat|never|today|tomorrow|yesterday|aaj|aj|kal|parso|parson|parsu)\b|अगले|पिछले|नहीं|मत|आज|कल|परसों|அடுத்த|கடந்த|வேண்டாம்|இன்று|நாளை/iu.test(value)) {
        return { offset: null };
    }
    const reference = new Date(today + "T00:00:00.000Z");
    if (!Number.isFinite(reference.getTime())) return { offset: null };
    return { offset: (days[0] - reference.getUTCDay() + 7) % 7 };
}

// ==================== RESOLVE DELIVERY DATE ====================

export function resolveDeliveryDate(dayOffset) {

    const date = dayOffsetToDate(dayOffset);


    // Existing Day 1 validation

    validateDeliveryDate(date);


    return date;

}
