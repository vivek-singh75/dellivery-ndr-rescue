import { useCallback, useEffect, useRef, useState } from "react";
import { getAcknowledgement, mergeConversation, messageId, visibleChatMessages } from "./chatSync.js";

const CHAT_REFRESH_MS = 2000;

// Used by both chat views. Only the selected conversation is polled quickly;
// the full operations list and metrics keep their existing slower refresh.
export function useLiveChat(id, loadConversation, role, fallback = null) {
    const [snapshot, setSnapshot] = useState(null);
    const [loading, setLoading] = useState(Boolean(id));
    const [refreshError, setRefreshError] = useState("");
    const [sendError, setSendError] = useState("");
    const [busy, setBusy] = useState(false);
    const [pendingMessage, setPendingMessage] = useState(null);
    const [originalTexts, setOriginalTexts] = useState(() => new Map());

    const snapshotRef = useRef(null);
    const pendingRef = useRef(null);
    const activeRef = useRef(false);
    const sendingRef = useRef(false);
    const pollingRef = useRef(null);
    const readVersion = useRef(0);

    const applySnapshot = useCallback(result => {
        if (!activeRef.current) return;
        const merged = mergeConversation(snapshotRef.current, result);

        const pending = pendingRef.current;
        const saved = getAcknowledgement(merged, pending);
        if (saved) {
            if (role === "customer") {
                setOriginalTexts(previous => new Map(previous).set(messageId(saved), pending.text));
            }
            pendingRef.current = null;
            setPendingMessage(null);
            setSendError("");
        }

        snapshotRef.current = merged;
        setSnapshot(merged);
        setRefreshError("");
        setLoading(false);
    }, [role]);

    const refresh = useCallback(async () => {
        if (!id || !activeRef.current || pollingRef.current !== null) return;
        const version = ++readVersion.current;
        pollingRef.current = version;
        try {
            const result = await loadConversation(id);
            if (activeRef.current && readVersion.current === version) applySnapshot(result);
        } catch (error) {
            if (activeRef.current && readVersion.current === version) {
                setRefreshError(error.message);
                setLoading(false);
            }
        } finally {
            if (pollingRef.current === version) pollingRef.current = null;
        }
    }, [id, loadConversation, applySnapshot]);

    useEffect(() => {
        activeRef.current = true;
        refresh();
        const timer = id ? setInterval(refresh, CHAT_REFRESH_MS) : null;
        return () => {
            activeRef.current = false;
            readVersion.current++;
            pollingRef.current = null;
            if (timer !== null) clearInterval(timer);
        };
    }, [id, refresh]);

    // POST responses are authoritative, too. Ignore GETs that were already
    // in flight before a successful mutation; merge preserves known messages.
    const applyWriteResponse = useCallback(result => {
        if (!activeRef.current) return;
        readVersion.current++;
        applySnapshot(result);
    }, [applySnapshot]);

    async function send(text, sendRequest) {
        if (!activeRef.current || !id || !text || sendingRef.current || pendingRef.current) return false;

        const clientMessageId = crypto.randomUUID();
        const outgoing = {
            id: "local-" + clientMessageId,
            clientMessageId, role, text,
            createdAt: new Date().toISOString(),
            deliveryStatus: "sending"
        };
        pendingRef.current = outgoing;
        setPendingMessage(outgoing);
        sendingRef.current = true;
        setSendError("");
        setBusy(true);

        try {
            // Polling continues while this request awaits AI/TMS work.
            const result = await sendRequest(id, text, clientMessageId);
            if (!activeRef.current) return false;
            applyWriteResponse(result);
            if (pendingRef.current?.clientMessageId === clientMessageId) {
                throw new Error("Server did not acknowledge this message");
            }
            return true;
        } catch (error) {
            if (!activeRef.current) return false;
            if (pendingRef.current?.clientMessageId === clientMessageId) {
                const uncertain = { ...outgoing, deliveryStatus: "unconfirmed" };
                pendingRef.current = uncertain;
                setPendingMessage(uncertain);
                setSendError("Message delivery could not be confirmed. Check the conversation before retrying. " + error.message);
            } else {
                setSendError("Message saved. The response could not be confirmed; the conversation will keep refreshing.");
            }
            return false;
        } finally {
            if (activeRef.current) {
                sendingRef.current = false;
                setBusy(false);
                refresh();
            }
        }
    }

    function editUnconfirmed() {
        if (sendingRef.current || pendingRef.current?.deliveryStatus !== "unconfirmed") return null;
        const text = pendingRef.current.text;
        pendingRef.current = null;
        setPendingMessage(null);
        setSendError("");
        // User must deliberately send again. Never silently retry an uncertain POST.
        return text;
    }

    const conversation = snapshot || fallback;
    const messages = visibleChatMessages(conversation, pendingMessage, originalTexts, role === "customer");
    return { conversation, messages, loading, refreshError, sendError, busy, pendingMessage,
        send, editUnconfirmed, refresh, applyWriteResponse };
}
