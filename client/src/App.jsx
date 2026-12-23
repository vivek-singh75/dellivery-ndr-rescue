import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { Routes, Route, Link, NavLink, useParams } from "react-router-dom";
import CustomerSimulator from "./pages/CustomerSimulator.jsx";
import {
    Package,
    MessageSquare,
    ChartNoAxesCombined,
    Search,
    RefreshCw,
    ArrowUpRight,
    Clock3,
    CheckCircle2,
    UsersRound,
    TriangleAlert,
    Menu,
    X,
    ExternalLink,
    Send,
    ShieldCheck,
    Bot,
    UserRound,
    Inbox,
    ChevronRight,
    ArrowLeft,
    SlidersHorizontal,
} from "lucide-react";
import {
    demoMode,
    listConversations,
    getConversation,
    takeover,
    sendOpsMessage,
    sendCustomerMessage,
} from "./services/api";
import { reasonNames, statusNames, terminal } from "./services/demoData";
import { Avatar, Status, Reason, Messages, Timeline, relative } from "./components/Shared";

function Logo() {
    return (
        <div className="brand">
            <div className="brand-mark">
                <Package size={23} strokeWidth={2.2} />
            </div>
            <div>
                <strong>
                    dellivery<span>.</span>
                </strong>
                <small>NDR RESCUE</small>
            </div>
        </div>
    );
}

// Load and refresh live conversations
function useConversations() {
    const [rows, setRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const refresh = useCallback(async () => {
        try {
            const result = await listConversations();
            setRows(Array.isArray(result) ? result : result.conversations || []);
            setError("");
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    }, []);
    useEffect(() => {
        refresh();
        const timer = setInterval(refresh, 10000);
        const sync = () => refresh();
        window.addEventListener("storage", sync);
        return () => {
            clearInterval(timer);
            window.removeEventListener("storage", sync);
        };
    }, [refresh]);
    return { rows, loading, error, refresh };
}

// Dashboard navigation
function Sidebar({ open, onClose, previewId }) {
    return (
        <>
            <div className={"overlay " + (open ? "show" : "")} onClick={onClose} />
            <aside className={"sidebar " + (open ? "mobile-open" : "")}>
                <Logo />
                <div className="workspace-label">WORKSPACE</div>
                <nav>
                    <NavLink to="/" end onClick={onClose}>
                        <Inbox size={19} /> NDR Inbox
                    </NavLink>
                    <NavLink to="/analytics" onClick={onClose}>
                        <ChartNoAxesCombined size={19} /> Analytics
                    </NavLink>
                    {previewId && (
                        <Link to={"/chat/" + previewId} onClick={onClose}>
                            <MessageSquare size={19} /> Customer chat{" "}
                            <ExternalLink size={13} className="ml-auto opacity-50" />
                        </Link>
                    )}
                </nav>
                <div className="sidebar-bottom">
                    <div className="connection">
                        <span className="online-dot" />
                        <div>
                            <strong>{demoMode ? "Demo workspace" : "API workspace"}</strong>
                            <small>
                                {demoMode ? "Sample data · TMS offline" : "Backend configured"}
                            </small>
                        </div>
                    </div>
                    <div className="profile">
                        <Avatar name="NDR Desk" />
                        <div>
                            <strong>NDR Desk</strong>
                            <small>Operations</small>
                        </div>
                    </div>
                </div>
            </aside>
        </>
    );
}

// Calculate the dashboard metrics
function metrics(rows) {
    const contacted = rows.filter((c) => c.contacted).length;
    const resolved = rows.filter(
        (c) => terminal.includes(c.status) && c.status !== "OPTED_OUT" && c.status !== "CLOSED",
    ).length;
    const rescued = rows.filter((c) => c.status === "RESOLVED").length;
    const times = rows
        .filter((c) => c.resolvedAt && ["RESOLVED", "RTO"].includes(c.status))
        .map((c) => (new Date(c.resolvedAt) - new Date(c.createdAt)) / 60000)
        .filter((v) => v >= 0)
        .sort((a, b) => a - b);
    const median = times.length
        ? (times[Math.floor((times.length - 1) / 2)] + times[Math.ceil((times.length - 1) / 2)]) / 2
        : null;
    return {
        contacted,
        resolved,
        rescued,
        percent: contacted ? Math.round((100 * rescued) / contacted) : 0,
        median,
        attention: rows.filter((c) => c.status === "HUMAN_HANDOFF").length,
    };
}
function Metrics({ rows }) {
    const m = metrics(rows);
    const list = [
        {
            name: "Contacted",
            val: m.contacted,
            sub: "Opening messages recorded",
            icon: UsersRound,
            class: "blue",
        },
        {
            name: "Resolved",
            val: m.resolved,
            sub: "Rescue or confirmed RTO",
            icon: CheckCircle2,
            class: "green",
        },
        {
            name: "Rescued",
            val: m.percent + "%",
            sub: m.rescued + " of " + m.contacted + " contacted",
            icon: ArrowUpRight,
            class: "teal",
        },
        {
            name: "Median resolution",
            val: m.median === null ? "—" : Math.round(m.median) + "m",
            sub: "Pilot target: under 2h",
            icon: Clock3,
            class: "amber",
        },
    ];
    return (
        <div className="metric-grid">
            {list.map(({ name, val, sub, icon: Icon, class: color }) => (
                <div className="metric-card" key={name}>
                    <div className="metric-top">
                        <span>{name}</span>
                        <span className={"metric-icon " + color}>
                            <Icon size={19} />
                        </span>
                    </div>
                    <div className="metric-value">{val}</div>
                    <div className="metric-sub">{sub}</div>
                </div>
            ))}
        </div>
    );
}

function Header({ title, subtitle, refresh, onMenu }) {
    return (
        <header className="page-header">
            <div className="flex items-start gap-3">
                <button
                    className="icon-button menu-button"
                    aria-label="Open navigation"
                    onClick={onMenu}
                >
                    <Menu size={22} />
                </button>
                <div>
                    <div className="breadcrumb">
                        Operations <ChevronRight size={13} /> {title}
                    </div>
                    <h1>{title}</h1>
                    <p>{subtitle}</p>
                </div>
            </div>
            <button className="button secondary refresh-button" onClick={refresh}>
                <RefreshCw size={16} /> Refresh
            </button>
        </header>
    );
}

// Conversation details and human takeover
function ConversationPanel({ conversation, onChange, onClose }) {
    const [tab, setTab] = useState("chat");
    const [draft, setDraft] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const bottom = useRef(null);
    useEffect(() => {
        setTab("chat");
        setDraft("");
        setError("");
    }, [conversation?.id]);
    useEffect(() => {
        bottom.current?.scrollIntoView({ block: "nearest" });
    }, [conversation?.messages?.length, tab]);
    if (!conversation)
        return (
            <div className="panel empty-panel">
                <MessageSquare size={35} />
                <h3>Select a shipment</h3>
                <p>View the conversation and shipment timeline here.</p>
            </div>
        );
    const closed = conversation.optOut || terminal.includes(conversation.status);
    async function action(fn) {
        setBusy(true);
        setError("");
        try {
            await fn();
            await onChange();
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    }
    async function submit(e) {
        e.preventDefault();
        if (!draft.trim() || busy) return;
        await action(async () => {
            await sendOpsMessage(conversation.id, draft.trim());
            setDraft("");
        });
    }
    return (
        <section className="panel detail-panel">
            <div className="detail-header">
                <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={conversation.customer} />
                    <div className="min-w-0">
                        <strong>{conversation.customer || "Customer"}</strong>
                        <div className="detail-meta">
                            {conversation.awb} · {conversation.language}
                        </div>
                    </div>
                </div>
                <button
                    className="icon-button mobile-close"
                    aria-label="Close conversation"
                    onClick={onClose}
                >
                    <X size={20} />
                </button>
                <Link
                    className="icon-button chat-link"
                    title="Open customer chat"
                    to={"/chat/" + (conversation.customerToken || conversation.id)}
                >
                    <ExternalLink size={17} />
                </Link>
            </div>
            <div className="shipment-strip">
                <div>
                    <small>Brand</small>
                    <strong>{conversation.brand}</strong>
                </div>
                <div>
                    <small>Payment</small>
                    <strong>
                        {conversation.paymentMode}{" "}
                        <span className="muted">₹{conversation.amount}</span>
                    </strong>
                </div>
                <div>
                    <small>Attempt</small>
                    <strong>#{conversation.attempt}</strong>
                </div>
            </div>
            <div className="detail-status">
                <Status value={conversation.status} />
                <span className="owner">
                    <span className="online-dot" />
                    {conversation.owner === "human"
                        ? "Human managed"
                        : conversation.status === "HUMAN_HANDOFF"
                          ? "Waiting for operator"
                          : "AI managed"}
                </span>
            </div>
            <div className="detail-tabs">
                {[
                    ["chat", "Conversation"],
                    ["timeline", "Timeline"],
                ].map(([key, label]) => (
                    <button
                        key={key}
                        className={tab === key ? "selected" : ""}
                        onClick={() => setTab(key)}
                    >
                        {label}
                        {key === "chat" && <span>{conversation.messages?.length || 0}</span>}
                    </button>
                ))}
            </div>
            {tab === "chat" ? (
                <div className="conversation-scroll">
                    <div className="conversation-date">
                        Customer conversation ·{" "}
                        {new Date(conversation.createdAt).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                        })}
                    </div>
                    <Messages messages={conversation.messages} />
                    <div ref={bottom} />
                </div>
            ) : (
                <div className="conversation-scroll timeline-scroll">
                    <Timeline items={conversation.timeline} />
                </div>
            )}
            <div className="detail-footer">
                {error && (
                    <p className="error-text" role="alert">
                        {error}
                    </p>
                )}
                {closed ? (
                    <div className="footer-note">
                        <ShieldCheck size={17} /> Conversation closed. Messaging disabled.
                    </div>
                ) : conversation.status === "EXECUTING" ? (
                    <div className="footer-note">
                        <Clock3 size={17} /> TMS operation pending. Please wait.
                    </div>
                ) : conversation.owner === "human" ? (
                    <>
                        <form onSubmit={submit} className="compose">
                            <input
                                aria-label="Operator message"
                                placeholder="Type a message..."
                                value={draft}
                                onChange={(e) => setDraft(e.target.value)}
                                disabled={busy}
                            />
                            <button
                                disabled={!draft.trim() || busy}
                                title="Send message"
                                className="send-button"
                            >
                                <Send size={18} />
                            </button>
                        </form>
                        <button
                            className="button secondary w-full"
                            disabled={busy}
                            onClick={() => action(() => takeover(conversation.id, "ai"))}
                        >
                            <Bot size={16} /> Return to AI
                        </button>
                    </>
                ) : (
                    <>
                        <div className="footer-note">
                            <Bot size={17} /> AI is handling this conversation.
                        </div>
                        <button
                            className="button primary w-full"
                            disabled={busy}
                            onClick={() => action(() => takeover(conversation.id, "human"))}
                        >
                            <UserRound size={16} /> Take over conversation
                        </button>
                    </>
                )}
            </div>
        </section>
    );
}

// NDR inbox and shipment filters
function InboxPage({ rows, loading, error, refresh, onMenu, selected, setSelected }) {
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("all");
    const [reason, setReason] = useState("all");
    const [brand, setBrand] = useState("all");
    const [mobileDetail, setMobileDetail] = useState(false);
    const shown = useMemo(
        () =>
            rows
                .filter(
                    (c) =>
                        (status === "all" ||
                            (status === "open"
                                ? !terminal.includes(c.status)
                                : c.status === status)) &&
                        (reason === "all" || c.reasonCode === reason) &&
                        (brand === "all" || c.brand === brand) &&
                        [c.awb, c.customer, c.brand].some((v) =>
                            String(v || "")
                                .toLowerCase()
                                .includes(search.toLowerCase().trim()),
                        ),
                )
                .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)),
        [rows, status, reason, brand, search],
    );
    const current = shown.find((c) => c.id === selected) || shown[0];
    return (
        <>
            <Header
                title="NDR Inbox"
                subtitle="Monitor failed deliveries and manage customer conversations."
                refresh={refresh}
                onMenu={onMenu}
            />
            <Metrics rows={rows} />
            {error && (
                <div className="alert" role="alert">
                    <TriangleAlert size={17} /> {error} <button onClick={refresh}>Retry</button>
                </div>
            )}
            <div className="section-heading">
                <h2>
                    Conversations <span>{rows.length}</span>
                </h2>
                <button className="attention-link" onClick={() => setStatus("HUMAN_HANDOFF")}>
                    <TriangleAlert size={15} />
                    {metrics(rows).attention} need attention
                </button>
            </div>
            <div className={"inbox-grid " + (mobileDetail ? "mobile-detail-active" : "")}>
                <section className="panel list-panel">
                    <div className="filters">
                        <div className="search-box">
                            <Search size={18} />
                            <input
                                placeholder="Search AWB, customer or brand"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                            />
                            {search && (
                                <button aria-label="Clear search" onClick={() => setSearch("")}>
                                    <X size={15} />
                                </button>
                            )}
                        </div>
                        <div className="filter-row">
                            <label>
                                <SlidersHorizontal size={15} />
                                <select
                                    aria-label="Filter status"
                                    value={status}
                                    onChange={(e) => setStatus(e.target.value)}
                                >
                                    <option value="all">All statuses</option>
                                    <option value="open">Open only</option>
                                    {Object.entries(statusNames).map(([v, label]) => (
                                        <option key={v} value={v}>
                                            {label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                <select
                                    aria-label="Filter reason"
                                    value={reason}
                                    onChange={(e) => setReason(e.target.value)}
                                >
                                    <option value="all">All reasons</option>
                                    {Object.entries(reasonNames).map(([v, label]) => (
                                        <option key={v} value={v}>
                                            {label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                <select
                                    aria-label="Filter brand"
                                    value={brand}
                                    onChange={(e) => setBrand(e.target.value)}
                                >
                                    <option value="all">All brands</option>
                                    {[...new Set(rows.map((c) => c.brand))].sort().map((b) => (
                                        <option key={b}>{b}</option>
                                    ))}
                                </select>
                            </label>
                        </div>
                    </div>
                    <div className="table-scroll">
                        <table>
                            <thead>
                                <tr>
                                    <th>Shipment</th>
                                    <th>Failure reason</th>
                                    <th>Status</th>
                                    <th>Updated</th>
                                </tr>
                            </thead>
                            <tbody>
                                {shown.map((c) => (
                                    <tr
                                        key={c.id}
                                        className={current?.id === c.id ? "active-row" : ""}
                                        onClick={() => {
                                            setSelected(c.id);
                                            setMobileDetail(true);
                                        }}
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter" || e.key === " ") {
                                                e.preventDefault();
                                                setSelected(c.id);
                                                setMobileDetail(true);
                                            }
                                        }}
                                    >
                                        <td>
                                            <div className="shipment-cell">
                                                <Avatar name={c.customer} size="small" />
                                                <div>
                                                    <strong>{c.awb}</strong>
                                                    <small>
                                                        {c.brand} · {c.customer}
                                                    </small>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <Reason value={c.reasonCode} />
                                            <small>{c.language}</small>
                                        </td>
                                        <td>
                                            <Status value={c.status} />
                                        </td>
                                        <td className="updated">{relative(c.updatedAt)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {!shown.length && (
                            <div className="empty-list">
                                <Inbox size={32} />
                                <h3>
                                    {loading ? "Loading shipments…" : "No matching conversations"}
                                </h3>
                                <p>
                                    {loading
                                        ? "Fetching NDR data."
                                        : "Try another search or filter."}
                                </p>
                            </div>
                        )}
                    </div>
                    <div className="list-footer">
                        Showing {shown.length} of {rows.length} conversations{" "}
                        <span>
                            <span className="online-dot" /> Auto-refresh every 10s
                        </span>
                    </div>
                </section>
                <ConversationPanel
                    conversation={current}
                    onChange={refresh}
                    onClose={() => setMobileDetail(false)}
                />
            </div>
        </>
    );
}

// Analytics page
function Analytics({ rows, refresh, onMenu }) {
    const m = metrics(rows),
        counts = Object.entries(reasonNames).map(([code, label]) => ({
            label,
            count: rows.filter((c) => c.reasonCode === code).length,
        }));
    const statusCounts = Object.entries(statusNames)
        .map(([code, label]) => ({
            code,
            label,
            count: rows.filter((c) => c.status === code).length,
        }))
        .filter((v) => v.count);
    return (
        <>
            <Header
                title="Analytics"
                subtitle="Track pilot outcomes and monitor the NDR desk."
                refresh={refresh}
                onMenu={onMenu}
            />
            <Metrics rows={rows} />
            <div className="analytics-grid">
                <section className="panel analytics-panel">
                    <h2>Failure reasons</h2>
                    <p className="muted">NDR conversation count by reason</p>
                    {counts.map(({ label, count }) => (
                        <div className="bar-row" key={label}>
                            <div>
                                <span>{label}</span>
                                <strong>{count}</strong>
                            </div>
                            <div className="bar-track">
                                <span
                                    style={{
                                        width:
                                            (rows.length ? (count / rows.length) * 100 : 0) + "%",
                                    }}
                                />
                            </div>
                        </div>
                    ))}
                </section>
                <section className="panel analytics-panel">
                    <h2>Conversation outcomes</h2>
                    <p className="muted">Current status of pilot shipments</p>
                    {statusCounts.map(({ code, count }) => (
                        <div className="outcome-row" key={code}>
                            <Status value={code} />
                            <strong>{count}</strong>
                        </div>
                    ))}
                </section>
                <section className="panel analytics-panel">
                    <h2>Pilot performance</h2>
                    <div className="target-row">
                        <div>
                            <strong>RTO rate</strong>
                            <p>Target: below 24%</p>
                        </div>
                        <span>
                            {rows.length
                                ? Math.round(
                                      (rows.filter((c) => c.status === "RTO").length /
                                          rows.length) *
                                          100,
                                  ) + "%"
                                : "—"}
                        </span>
                    </div>
                    <div className="target-row">
                        <div>
                            <strong>Median resolution time</strong>
                            <p>Target: under 2 hours</p>
                        </div>
                        <span>{m.median === null ? "—" : Math.round(m.median) + "m"}</span>
                    </div>
                    <div className="target-row">
                        <div>
                            <strong>Re-attempt success</strong>
                            <p>Target: above 70%</p>
                        </div>
                        <span>Not available</span>
                    </div>
                    <p className="muted text-xs mt-4">
                        RTO rate shown is confirmed RTO / displayed conversations, not final
                        delivery RTO. Re-attempt success requires actual TMS delivery results.
                    </p>
                </section>
            </div>
        </>
    );
}

// Customer chat using the signed conversation link
function CustomerChat() {
    const { id } = useParams();
    const [conversation, setConversation] = useState(null);
    const [draft, setDraft] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(true);
    const bottom = useRef(null);
    const refresh = useCallback(async () => {
        try {
            setConversation(await getConversation(id));
            setError("");
        } catch (e) {
            setConversation(null);
            setError(e.message);
        } finally {
            setLoading(false);
        }
    }, [id]);
    useEffect(() => {
        refresh();
        const t = setInterval(refresh, 5000);
        const handler = () => refresh();
        window.addEventListener("storage", handler);
        return () => {
            clearInterval(t);
            window.removeEventListener("storage", handler);
        };
    }, [refresh]);
    useEffect(() => {
        bottom.current?.scrollIntoView({ block: "nearest" });
    }, [conversation?.messages?.length]);
    async function submit(e) {
        e.preventDefault();
        if (!draft.trim() || busy) return;
        setBusy(true);
        setError("");
        try {
            setConversation(await sendCustomerMessage(id, draft.trim()));
            setDraft("");
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    }
    return (
        <main className="customer-page">
            <div className="chat-top">
                {(demoMode || sessionStorage.getItem("opsToken")) && (
                    <Link to="/" className="back-link">
                        <ArrowLeft size={17} /> Ops dashboard
                    </Link>
                )}
                {demoMode && <span className="demo-chip">Demo preview</span>}
            </div>
            <div className="phone-chat">
                <header className="customer-header">
                    <div className="customer-logo">
                        <Package size={25} />
                    </div>
                    <div>
                        <h1>Dellivery Support</h1>
                        <p>
                            <span className="online-dot" />{" "}
                            {conversation?.owner === "human" ? "NDR desk" : "Delivery assistance"}
                        </p>
                    </div>
                    <ShieldCheck size={23} className="ml-auto opacity-80" />
                </header>
                <div className="customer-order">
                    <Package size={20} />
                    <div>
                        <strong>
                            {conversation?.brand || "Shipment"}
                            {conversation?.awb ? " · " + conversation.awb : ""}
                        </strong>
                        <p>
                            {conversation
                                ? "₹" + conversation.amount + " · " + conversation.paymentMode
                                : "Loading delivery details"}
                        </p>
                    </div>
                    {conversation && <Status value={conversation.status} />}
                </div>
                <div className="customer-chat-body">
                    <div className="secure-note">
                        <ShieldCheck size={15} /> Delivery support chat. Never share OTPs or payment
                        credentials.
                    </div>
                    {loading ? (
                        <p className="text-center muted">Loading…</p>
                    ) : conversation ? (
                        <Messages messages={conversation.messages} customerView />
                    ) : null}
                    <div ref={bottom} />
                </div>
                {error && <div className="alert">{error}</div>}
                {conversation && (conversation.optOut || terminal.includes(conversation.status)) ? (
                    <div className="customer-closed">This conversation has ended.</div>
                ) : (
                    <form className="customer-compose" onSubmit={submit}>
                        <input
                            aria-label="Customer message"
                            placeholder="Type a message"
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            disabled={!conversation || busy}
                        />
                        <button
                            className="send-button"
                            aria-label="Send message"
                            disabled={!conversation || !draft.trim() || busy}
                        >
                            <Send size={20} />
                        </button>
                    </form>
                )}
            </div>
            <p className="chat-footnote">
                Dellivery NDR Rescue ·{" "}
                {demoMode ? "Simulated customer channel" : "Customer channel"}
            </p>
        </main>
    );
}

// Operations dashboard layout
function OpsLayout() {
    const { rows, loading, error, refresh } = useConversations();
    const [selected, setSelected] = useState(null);
    const [open, setOpen] = useState(false);
    const previewConversation =
        rows.find((conversation) => conversation.id === selected) || rows[0];
    return (
        <div className="app-shell">
            <Sidebar
                open={open}
                onClose={() => setOpen(false)}
                previewId={previewConversation?.customerToken || previewConversation?.id}
            />
            <main className="main-content">
                <Routes>
                    <Route
                        path="/"
                        element={
                            <InboxPage
                                rows={rows}
                                loading={loading}
                                error={error}
                                refresh={refresh}
                                selected={selected}
                                setSelected={setSelected}
                                onMenu={() => setOpen(true)}
                            />
                        }
                    />
                    <Route
                        path="/analytics"
                        element={
                            <Analytics rows={rows} refresh={refresh} onMenu={() => setOpen(true)} />
                        }
                    />
                    <Route path="*" element={<Link to="/">Return to NDR Inbox</Link>} />
                </Routes>
            </main>
        </div>
    );
}

export default function App() {

    return (

        <Routes>

            <Route

                path="/simulator"

                element={<CustomerSimulator />}

            />

            <Route

                path="/chat/:id"

                element={<CustomerChat />}

            />

            <Route

                path="/*"

                element={<OpsLayout />}

            />

        </Routes>

    );

}