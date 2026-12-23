
import {
    validatePincode
} from "../services/validationService.js";


// ==================== REQUIRED FIELDS ====================

const ADDRESS_FIELDS = [

    "line1",
    "landmark",
    "city",
    "pincode"

];


// ==================== INITIAL ADDRESS STATE ====================

export function createAddressState() {

    return {

        line1: null,

        landmark: null,

        city: null,

        pincode: null

    };

}


// ==================== FIND NEXT MISSING FIELD ====================

export function getNextAddressField(address) {

    return ADDRESS_FIELDS.find(

        field => !address[field]

    ) || null;

}


// ==================== CHECK COMPLETION ====================

export function isAddressComplete(address) {

    return getNextAddressField(address) === null;

}


// ==================== SAVE CUSTOMER INPUT ====================

export function collectAddressField(address, message) {

    const field = getNextAddressField(address);


    if (!field) {

        throw new Error("Address is already complete");

    }


    if (typeof message !== "string" || !message.trim()) {

        throw new Error("Address information cannot be empty");

    }


    const value = message.trim();


    if (value.length > 250) {

        throw new Error("Address information is too long");

    }


    if (field === "line1") {

        if (!/\p{Nd}/u.test(value)) {

            throw new Error("House or flat number is required");

        }

    }


    if (field === "pincode") {

        validatePincode(value);

    }


    const updatedAddress = {

        ...address,

        [field]: value

    };


    return {

        address: updatedAddress,

        collectedField: field,

        nextField: getNextAddressField(updatedAddress),

        complete: isAddressComplete(updatedAddress)

    };

}
