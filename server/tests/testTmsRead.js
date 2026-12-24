import "dotenv/config";
import assert from "node:assert/strict";

import {

    getNdrEvents,
    getShipment,
    checkPincode

} from "../src/services/tmsClient.js";


const apiKey = process.env.TMS_API_KEY;


try {

    // ================= PAGE ONE =================

    const pageOne = await getNdrEvents(

        1,

        5,

        apiKey

    );


    assert.ok(Array.isArray(pageOne.data));

    assert.ok(pageOne.data.length > 0);


    console.log("NDR Fetch: PASSED");

    console.log("Total NDR Events:", pageOne.total);


    // ================= PAGINATION =================

    if (pageOne.next_page) {

        const pageTwo = await getNdrEvents(

            pageOne.next_page,

            5,

            apiKey

        );


        const firstIds = new Set(

            pageOne.data.map(item => item.awb)

        );


        const duplicate = pageTwo.data.some(

            item => firstIds.has(item.awb)

        );


        assert.equal(duplicate, false);

        console.log("Pagination: PASSED");

    } else {

        console.log("Pagination: SKIPPED (only one page)");

    }


    // ================= SHIPMENT =================

    const awb = pageOne.data[0].awb;


    const shipment = await getShipment(

        awb,

        apiKey

    );


    assert.equal(shipment.awb, awb);

    console.log("Shipment Fetch: PASSED");


    // ================= PINCODE =================

    const pincode = await checkPincode(

        "226010",

        apiKey

    );


    assert.equal(typeof pincode.valid, "boolean");

    assert.equal(typeof pincode.serviceable, "boolean");


    console.log("Pincode API: PASSED");


    console.log("\nAll TMS Read Tests Passed: true");


} catch (error) {

    console.log("Test Failed:", error.message);

    process.exitCode = 1;

}