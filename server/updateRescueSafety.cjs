const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const changes = new Map();

function edit(file, pattern, replacement) {
    const code = changes.get(file) ??
        fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const global = new RegExp(pattern.source, pattern.flags.replace(/g/g, "") + "g");
    if ([...code.matchAll(global)].length !== 1) {
        throw new Error("Unexpected source: " + file);
    }
    changes.set(file, code.replace(pattern, replacement));
}

// Do not use an expired morning slot in reliability tests.
for (const [file, name] of [
    ["tests/testLostResponse.js", "deliveryDate"],
    ["tests/testPendingRecovery.js", "date"]
]) {
    edit(file, new RegExp("    if \\("+name+"\\.getUTCDay\\(\\) === 0\\) \\{"),
        "    "+name+".setUTCDate("+name+".getUTCDate() + 1);\n\n$&");
}

// Preserve the original proven reminder query.
// Check the fresh cycle again inside the locked transaction.
const B = "src/services/backgroundService.js";
edit(B, /        \$and: \[\{\s+\$or: \[\s+\{ reminderCycleStartedAt: \{ \$type: "date", \$lte: reminderCutoff \} \},\s+\{\s+reminderCycleStartedAt: null,\s+"metrics\.firstContactAt": \{ \$type: "date", \$lte: reminderCutoff \}\s+\}\s+\]\s+\}\],/,
`        "metrics.firstContactAt": {
            $type: "date",
            $lte: reminderCutoff
        },`);

edit(B, /        \.sort\(\{ "metrics\.firstContactAt": 1 \}\)/,
`        .sort({ reminderCycleStartedAt: 1, "metrics.firstContactAt": 1 })`);

edit(B, /                if \(!current\) \{\s+return null;\s+\}/,
`                if (!current) {
                    return null;
                }

                // A resumed AI conversation must receive a fresh waiting period.
                if (current.reminderCycleStartedAt &&
                    new Date(current.reminderCycleStartedAt).getTime() >
                    reminderCutoff.getTime()) {
                    return null;
                }`);

// Add an actual regression test for the new AI-resume timer.
const T = "tests/testReminderTenant.js";
edit(T, /    \/\/ ==================== FINAL RESULT ====================/,
`    const resumedAt = futureTime;

    await Conversation.updateOne(
        { _id: conversation1._id, tenantId: tenant1 },
        { $set: {
            status: "ACTIVE",
            humanTakeover: false,
            reminderSent: false,
            reminderSentAt: null,
            nextReminderAt: null,
            reminderCycleStartedAt: resumedAt
        } }
    );

    const early = await processRemindersOnce({
        conversationId: conversation1._id,
        now: resumedAt
    });

    assert.equal(early.reminded, 0);
    assert.equal(early.handedOff, 0);
    assert.equal(
        await Message.countDocuments({ conversationId: conversation1._id }),
        1
    );

    const later = await processRemindersOnce({
        conversationId: conversation1._id,
        now: new Date(resumedAt.getTime() + reminderDelay + 1000)
    });

    assert.equal(later.reminded, 1);
    assert.equal(
        await Message.countDocuments({ conversationId: conversation1._id }),
        2
    );
    console.log("AI Resume Fresh Timer: PASSED");

    // ==================== FINAL RESULT ====================`);

edit(T, /console\.log\("Total Tests: 7"\);/, 'console.log("Total Tests: 8");');

// Useful assertion locations without dumping Axios configs or secrets.
for (const file of [
    "tests/testLostResponse.js",
    "tests/testPendingRecovery.js",
    "tests/testReminderTenant.js"
]) {
    edit(file, /console\.error\("Test Failed:", error.message\);/,
        'console.error("Test Failed:", error.stack || error.message);');
}

const backup = fs.mkdtempSync(path.join(os.tmpdir(), "ndr-regression-"));

for (const [file, code] of changes) {
    const check = path.join(backup, file.replace(/[^a-z0-9]/gi, "_") + ".mjs");
    fs.writeFileSync(check, code);
    execFileSync(process.execPath, ["--check", check], { stdio: "inherit" });
}

for (const [file, code] of changes) {
    fs.copyFileSync(file, path.join(backup, file.replace(/[^a-z0-9]/gi, "_") + ".bak"));
    fs.writeFileSync(file, code);
    console.log("Updated:", file);
}

console.log("Backups:", backup);
console.log("Syntax checks passed. Run the regression tests.");
