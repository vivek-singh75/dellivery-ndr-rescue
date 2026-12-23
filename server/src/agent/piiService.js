
export function maskPII(text, sensitiveValues = []) {

    let maskedText = text;

    const mapping = {};

    const counters = {};


    // ==================== CREATE PLACEHOLDER ====================

    function createPlaceholder(type, value) {

        counters[type] = (counters[type] || 0) + 1;

        const placeholder = `[${type}_${counters[type]}]`;

        mapping[placeholder] = value;

        return placeholder;

    }


    // ==================== KNOWN SENSITIVE VALUES ====================

    const sortedValues = [...sensitiveValues].sort(
        (a, b) => b.value.length - a.value.length
    );

    for (const item of sortedValues) {

        if (!item.value || !item.value.trim()) continue;

        if (maskedText.includes(item.value)) {

            const placeholder = createPlaceholder(
                item.type,
                item.value
            );

            maskedText = maskedText
                .split(item.value)
                .join(placeholder);

        }

    }


    // ==================== EMAIL MASKING ====================

    const emailRegex =
        /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

    maskedText = maskedText.replace(

        emailRegex,

        value => createPlaceholder("EMAIL", value)

    );


    // ==================== PHONE MASKING ====================

    const phoneRegex =
        /(?<!\d)(?:(?:\+91|91|0)[ -]?)?[6-9](?:[ -]?\d){9}(?!\d)/g;

    maskedText = maskedText.replace(

        phoneRegex,

        value => createPlaceholder("PHONE", value)

    );


    return {

        maskedText,

        mapping

    };

}


// ==================== RESTORE PII ====================

export function restorePII(text, mapping) {

    return text.replace(

        /\[[A-Z]+_\d+\]/g,

        placeholder => mapping[placeholder] ?? placeholder

    );

}
