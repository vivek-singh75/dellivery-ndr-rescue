import {
    hasHouseNumber,
    normalizeAddressDigits,
    validatePincode
} from "../services/validationService.js";


const ADDRESS_FIELDS = [
    "line1",
    "landmark",
    "city",
    "pincode"
];


// Address extraction patterns

const PIN_LABEL =
    /(?:\bpincode\b|\bpin\s*code\b|\bpostal\s*code\b|\bpin\b|पिन\s*कोड|पिन|பின்கோடு|அஞ்சல்\s*குறியீடு)\s*[:=-]?\s*(\d{1,10})(?!\d)/iu;

const HOUSE_MARKER =
    /(?:\b(?:flat|house|plot|room|door|building|makaan|makan|ghar)\b|मकान|घर|फ्लैट|வீட்டு\s*எண்|கதவு\s*எண்)\s*(?:no\.?|number|नंबर)?\s*[:#-]?\s*(?:[a-z]{1,4}\s*[-/]\s*)?\d/iu;


const ALPHA_HOUSE_MARKER =
    /\b[a-z]{1,4}\s*[-/]\s*\d{1,5}[a-z]?(?=$|[\s,;:.])/iu;


const LANDMARK_PREFIX =
    /(?:\b(?:near|opposite|behind|next to|landmark)\b|लैंडमार्क|நில அடையாளம்)\s*[:=-]?\s*(.+)$/iu;

const LANDMARK_SUFFIX =
    /^(.+?)\s+(?:ke\s+(?:paas|pass|saamne|samne|peeche)|के\s+(?:पास|सामने|पीछे)|அருகில்|எதிரில்|பக்கத்தில்)\s*$/iu;

const CITY_LABEL =
    /^(?:city|shahar|शहर|நகரம்)\s*[:=-]\s*(.+)$/iu;


// Initial state

export function createAddressState() {

    return {
        line1: null,
        landmark: null,
        city: null,
        pincode: null
    };
}


// Find missing field

export function getNextAddressField(address) {

    return ADDRESS_FIELDS.find(
        field => !address?.[field]
    ) || null;
}


// Check completion

export function isAddressComplete(address) {

    return getNextAddressField(address) === null;
}


// Check address intent

export function hasAddressIntent(text) {

    return /\b(?:address|addr|pata)\b|पता|पते|முகவரி/iu.test(
        String(text)
    );
}


// A narrow whole-message time expression, not a general PII bypass.
// Explicit address/landmark/pincode patterns below still take precedence.
export function isClockTimeRequest(text) {
    const value = normalizeAddressDigits(text).trim().toLowerCase()
        .replace(/[\s.!?।\p{Extended_Pictographic}\uFE0F]+$/gu, "");
    return /^(?:(?:aaj|aj|kal|parso|today|tomorrow|आज|कल|இன்று|நாளை)\s+)?(?:(?:(?:raat|rat|night|subah|shaam|sham|saam|रात|सुबह|शाम|இரவு)\s+)?(?:[01]?\d|2[0-3])(?::[0-5]\d)?\s*(?:bje|baje|bajey|am|pm|बजे|மணி)(?:\s+(?:raat|rat|night|subah|shaam|sham|saam|रात|सुबह|शाम|இரவு))?|raat|rat|night|रात|இரவு)(?:\s+(?:me|mein|mai|ko|ka|par|krdo|kardo|kro|kar\s+do|tab|please|bhi|hi|में|को|कर\s+दो))*$/iu.test(value);
}

// Detect private address details before AI call

export function looksLikeAddressDetails(text) {

    const value = normalizeAddressDigits(text);

    return (
        HOUSE_MARKER.test(value) ||

        ALPHA_HOUSE_MARKER.test(value) ||

        (
            /^\d{1,5}[a-z]?(?:[-/]\d{1,5}[a-z]?)?\s+.+/iu.test(value) &&

            !/^\d+\s*(?:days?|din|hours?|ghante|minutes?|min|pm|am|baje)\b/iu.test(value) &&
            !isClockTimeRequest(value)
        ) ||

        PIN_LABEL.test(value) ||

        /(?<!\d)\d{6}(?!\d)/u.test(value) ||

        LANDMARK_PREFIX.test(value) ||

        LANDMARK_SUFFIX.test(value) ||

        /\b(?:street|road|lane|colony|sector|apartments?)\b|காலனி|தெரு|कॉलोनी|सड़क/iu.test(value)
    );
}


// Customer wants to exit address collection

export function isAddressExitRequest(text) {

    const value = String(text).trim();

    return (

        /^(?:no|nahi|nhi|cancel|cancel it|cancel it please|leave it|not interested|not ordered|return it|i never ordered this|नहीं|रद्द करो|வேண்டாம்|ரத்து செய்)[.!?।\s]*$/iu.test(value)

        ||

        /\b(?:cancel order|cancel delivery|don't want|do not want|never ordered|not ordered|human agent|speak to a human|idiot|shut up|pagal|bewakoof)\b|इंसान से बात|नहीं चाहिए|மனிதரிடம் பேச/iu.test(value)

    );
}


// Language detection for private address messages

export function detectAddressLanguage(text, fallback = "HINGLISH") {

    if (/[\u0B80-\u0BFF]/u.test(text)) {
        return "TAMIL";
    }

    if (/[\u0900-\u097F]/u.test(text)) {
        return "HINDI";
    }

    if (/\b(?:galat|mera|meri|hai|ke paas|ke pass|bhejo|pata|haan|nahi)\b/iu.test(text)) {
        return "HINGLISH";
    }

    if (/\b(?:the address|my address|correct address|please update|it is|i live|near|opposite)\b/iu.test(text)) {
        return "ENGLISH";
    }

    return fallback;
}


// Remove unnecessary starting words



function stripIntro(text) {

    const cleaned = text

        .replace(

            /^(?:the\s+)?(?:my\s+)?(?:correct\s+|new\s+|delivery\s+)?address\s*(?:is\s+wrong|galat\s+hai)?\s*[.,:!-]*\s*(?:it\s+is|is|hai|the\s+correct\s+address\s+is)?\s*[:.-]?\s*/iu,

            ""

        )

        .replace(

            /^(?:please\s+)?(?:update|change|correct)\s+(?:my\s+)?(?:delivery\s+)?address\s*(?:to|as)?\s*[:.-]?\s*/iu,

            ""

        )

        .trim();


    // Preserve addresses starting with numeric house numbers

    if (

        /^\d{1,5}[a-z]?(?:[-/]\d{1,5}[a-z]?)?(?=$|[\s,;])/iu.test(cleaned)

    ) {

        return cleaned;

    }


    // Find the earliest actual house number

    const markers = [

        HOUSE_MARKER.exec(cleaned),

        ALPHA_HOUSE_MARKER.exec(cleaned)

    ]

        .filter(Boolean)

        .sort((a, b) => a.index - b.index);


    if (

        markers.length > 0 &&

        markers[0].index > 0

    ) {

        return cleaned.slice(

            markers[0].index

        ).trim();

    }


    return cleaned;

}


// Extract multiple address fields

export function extractAddressFields(message, defaultCity = null) {

    let text = normalizeAddressDigits(message).trim();

    const fields = {};

    let invalidPincode = false;

    let ambiguousCity = false;


    // Extract pincode

    const labelledPin = PIN_LABEL.exec(text);

    const barePin = /(?<!\d)([1-9]\d{5})(?!\d)/u.exec(text);

    const pin = labelledPin || barePin;

    if (pin) {

        const value = pin[1];

        if (/^[1-9]\d{5}$/.test(value)) {

            fields.pincode = value;

        } else {

            invalidPincode = true;
        }

        text =
            text.slice(0, pin.index) +
            " " +
            text.slice(pin.index + pin[0].length);
    }


    text = stripIntro(text);


    // Separate address parts

    const parts = text
        .split(/[,;\n]+/)
        .map(part => part.trim())
        .filter(Boolean);

    const lineParts = [];

    let afterLandmark = false;


    for (const part of parts) {

        // Explicit city

        const city = CITY_LABEL.exec(part);

        if (city) {

            if (/\d/.test(city[1])) {
                ambiguousCity = true;
            } else {
                fields.city = city[1].trim();
            }

            continue;
        }


        // Existing shipment city

        if (
            defaultCity &&
            part.toLowerCase() === String(defaultCity).toLowerCase()
        ) {

            fields.city = String(defaultCity);

            continue;
        }


        // Landmark: SBI ATM ke paas

        const suffix = LANDMARK_SUFFIX.exec(part);

        if (suffix) {

            fields.landmark = suffix[1].trim();

            afterLandmark = true;

            continue;
        }


        // Landmark: near SBI ATM

        const prefix = LANDMARK_PREFIX.exec(part);

        if (prefix) {

            const before = part.slice(0, prefix.index).trim();

            if (before) {
                lineParts.push(before);
            }

            fields.landmark = prefix[1].trim();

            afterLandmark = true;

            continue;
        }


        // Remaining address

        if (!afterLandmark) {

            lineParts.push(part);

        } else {

            ambiguousCity = true;
        }

    }


    const line1 = lineParts
        .join(", ")
        .replace(/[,.\s]+$/u, "")
        .trim();


    if (hasHouseNumber(line1)) {

        fields.line1 = line1;

    }


    return {
        fields,
        invalidPincode,
        ambiguousCity
    };

}


// Main address collector

export function collectAddressField(address, message, options = {}) {

    if (typeof message !== "string" || !message.trim()) {

        throw new Error("Address information cannot be empty");
    }

    if (message.length > 1000) {

        throw new Error("Address information is too long");
    }


    const updatedAddress = {
        ...createAddressState(),
        ...address
    };


    const originalField = getNextAddressField(updatedAddress);


    const {
        fields,
        invalidPincode,
        ambiguousCity
    } = extractAddressFields(message, options.defaultCity);


    // Multiple fields available

    if (
        Object.keys(fields).length > 0 ||
        invalidPincode ||
        ambiguousCity
    ) {

        // New house address requires fresh details

        if (
            fields.line1 &&
            updatedAddress.line1 &&
            fields.line1 !== updatedAddress.line1
        ) {

            Object.assign(
                updatedAddress,
                createAddressState()
            );
        }


        Object.assign(updatedAddress, fields);


        if (invalidPincode) {

            updatedAddress.pincode = null;
        }

        if (ambiguousCity && !fields.city) {

            updatedAddress.city = null;
        }

    } else {

        // Collect one field at a time

        const value = normalizeAddressDigits(message).trim();

        if (!originalField) {

            throw new Error(
                "Specify which address field to change"
            );
        }

        if (
            originalField === "line1" &&
            !hasHouseNumber(value)
        ) {
            throw new Error("House or flat number is required");
        }

        if (originalField === "pincode") {

            validatePincode(value);
        }

        if (originalField === "city" && /\d/.test(value)) {

            throw new Error("Please enter a city name");
        }

        if (value.length > 250) {

            throw new Error("Address information is too long");
        }

        updatedAddress[originalField] = value;

    }


    // Reuse known city only when full address omits it

    if (
        !ambiguousCity &&
        options.useDefaultCity !== false &&
        !updatedAddress.city &&
        fields.line1 &&
        fields.landmark &&
        (fields.pincode || invalidPincode) &&
        options.defaultCity
    ) {

        updatedAddress.city = String(options.defaultCity);
    }


    for (const field of ADDRESS_FIELDS) {

        if (updatedAddress[field]?.length > 250) {

            throw new Error("Address field is too long");
        }
    }


    return {

        address: updatedAddress,

        collectedField:
            Object.keys(fields).join(", ") || originalField,

        nextField: getNextAddressField(updatedAddress),

        complete: isAddressComplete(updatedAddress),

        invalidPincode

    };

}


// Safe confirmation message for database

export function addressConfirmationPrompt(language) {

    const messages = {

        ENGLISH:
            "Please confirm the corrected address shown in this chat.",

        HINGLISH:
            "Kripya chat mein dikhaye gaye corrected address ko confirm karein.",

        HINDI:
            "कृपया चैट में दिखाए गए सही पते की पुष्टि करें।",

        TAMIL:
            "இந்த உரையாடலில் காட்டப்பட்டுள்ள திருத்தப்பட்ட முகவரியை உறுதிப்படுத்தவும்."

    };

    return messages[language] || messages.HINGLISH;
}


// Full address confirmation for authorized customer only

export function formatAddressConfirmation(
    address,
    language = "HINGLISH"
) {

    const normalized = {

        en: "ENGLISH",
        hi: "HINDI",
        hinglish: "HINGLISH",
        ta: "TAMIL"

    }[language] || language;


    const labels = {

        ENGLISH: [
            "Address",
            "Landmark",
            "City",
            "Pincode"
        ],

        HINGLISH: [
            "Address",
            "Landmark",
            "City",
            "Pincode"
        ],

        HINDI: [
            "पता",
            "नज़दीकी स्थान",
            "शहर",
            "पिन कोड"
        ],

        TAMIL: [
            "முகவரி",
            "அடையாளம்",
            "நகரம்",
            "அஞ்சல் குறியீடு"
        ]

    }[normalized] || [
        "Address",
        "Landmark",
        "City",
        "Pincode"
    ];


    return [

        addressConfirmationPrompt(normalized),

        ...ADDRESS_FIELDS.map(
            (field, index) => `${labels[index]}: ${address[field]}`
        )

    ].join("\n");

}