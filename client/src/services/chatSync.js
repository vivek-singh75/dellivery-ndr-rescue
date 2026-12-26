// Pure helpers: only server-acknowledged messages may be marked as sent.
export function messageId(message) {
    return String(message?.id || message?._id || "");
}

export function getAcknowledgement(conversation, pending) {
    if (!pending?.clientMessageId) return null;
    return (conversation?.messages || []).find(message =>
        message.role === pending.role &&
        message.clientMessageId === pending.clientMessageId &&
        messageId(message)
    ) || null;
}

export function mergeConversation(current, incoming) {
    if (!incoming || !Array.isArray(incoming.messages)) {
        throw new Error("Invalid conversation response");
    }
    if (!current || current.id !== incoming.id) return incoming;

    // A delayed POST/GET must not remove messages already observed by polling.
    const oldTime = new Date(current.updatedAt || 0).getTime();
    const newTime = new Date(incoming.updatedAt || 0).getTime();
    const stale = Number.isFinite(oldTime) && Number.isFinite(newTime) && newTime < oldTime;
    const preferred = stale ? current : incoming;
    const other = stale ? incoming : current;
    const messages = new Map();
    for (const message of [...other.messages, ...preferred.messages]) {
        const id = messageId(message);
        if (id) messages.set(id, message);
    }
    return {
        ...preferred,
        messages: [...messages.values()].sort((a, b) =>
            (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) ||
            messageId(a).localeCompare(messageId(b))
        )
    };
}

export function visibleChatMessages(conversation, pending, originalTexts, customerView) {
    const messages = (conversation?.messages || []).map(message =>
        // Original private customer text is never written into the shared
        // conversation snapshot, sent back to the API, or stored on disk.
        customerView && message.role === "customer" && originalTexts.has(messageId(message))
            ? { ...message, text: originalTexts.get(messageId(message)) }
            : message
    );
    if (pending && !getAcknowledgement(conversation, pending)) messages.push(pending);
    return messages;
}
