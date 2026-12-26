import {
    useState,
    useEffect,
    useMemo,
    useRef,
    useCallback
} from "react";

import {
    Routes,
    Route,
    Link,
    NavLink,
    useParams
} from "react-router-dom";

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
    SlidersHorizontal
} from "lucide-react";

import CustomerSimulator from "./pages/CustomerSimulator.jsx";

import {
    demoMode,
    listConversations,
    getMetrics,
    getConversation,
    takeover,
    sendOpsMessage,
    sendCustomerMessage
} from "./services/api";

import {
    reasonNames,
    statusNames,
    terminal
} from "./services/demoData";

import {
    Avatar,
    Status,
    Reason,
    Messages,
    Timeline,
    relative
} from "./components/Shared";


// ==================== LOGO ====================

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


// ==================== FETCH DATA ====================

function useConversations() {

    const [rows, setRows] = useState([]);
    const [metricsData, setMetricsData] = useState(null);
    const [metricsError, setMetricsError] = useState("");

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    const refresh = useCallback(async () => {

        try {

            const [conversationsResult, metricsResult] =
                await Promise.allSettled([
                    listConversations(),
                    getMetrics()
                ]);

            if (conversationsResult.status === "fulfilled") {

                const result = conversationsResult.value;

                setRows(
                    Array.isArray(result)
                        ? result
                        : result.conversations || []
                );

                setError("");

            } else {

                setError(conversationsResult.reason.message);

            }

            if (metricsResult.status === "fulfilled") {

                setMetricsData(metricsResult.value);
                setMetricsError("");

            } else {

                setMetricsData(null);
                setMetricsError(metricsResult.reason.message);

            }

        } finally {

            setLoading(false);

        }

    }, []);


    useEffect(() => {

        refresh();

        const timer = setInterval(refresh, 10000);

        return () => clearInterval(timer);

    }, [refresh]);


    return {
        rows,
        metricsData,
        metricsError,
        loading,
        error,
        refresh
    };

}


// ==================== SIDEBAR ====================

function Sidebar({ open, onClose, previewId }) {

    return (

        <>

            <div
                className={"overlay " + (open ? "show" : "")}
                onClick={onClose}
            />

            <aside
                className={"sidebar " + (open ? "mobile-open" : "")}
            >

                <Logo />

                <div className="workspace-label">
                    WORKSPACE
                </div>

                <nav>

                    <NavLink to="/" end onClick={onClose}>

                        <Inbox size={19} />
                        NDR Inbox

                    </NavLink>


                    <NavLink to="/analytics" onClick={onClose}>

                        <ChartNoAxesCombined size={19} />
                        Analytics

                    </NavLink>


                    <NavLink to="/simulator" onClick={onClose}>

                        <MessageSquare size={19} />
                        Customer Inbox

                    </NavLink>


                    {previewId && (

                        <Link
                            to={`/chat/${encodeURIComponent(previewId)}`}
                            onClick={onClose}
                        >

                            <MessageSquare size={19} />

                            Customer chat

                            <ExternalLink
                                size={13}
                                className="ml-auto opacity-50"
                            />

                        </Link>

                    )}

                </nav>


                <div className="sidebar-bottom">

                    <div className="connection">

                        <span className="online-dot" />

                        <div>

                            <strong>
                                {demoMode
                                    ? "Demo workspace"
                                    : "API workspace"}
                            </strong>

                            <small>

                                {demoMode
                                    ? "Sample data · TMS offline"
                                    : "Backend configured"}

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


// ==================== DASHBOARD METRICS ====================

function Metrics({ data, error }) {

    const list = [

        {
            name: "Contacted",
            val: data?.contacted ?? "—",
            sub: "Opening messages recorded",
            icon: UsersRound,
            color: "blue"
        },

        {
            name: "Resolved",
            val: data?.resolved ?? "—",
            sub: "Rescue or confirmed RTO",
            icon: CheckCircle2,
            color: "green"
        },

        {
            name: "Rescued",

            val: data
                ? `${data.rescuedPercentage}%`
                : "—",

            sub: data
                ? `${data.rescued} of ${data.contacted} contacted`
                : "Rescue actions completed",

            icon: ArrowUpRight,
            color: "teal"
        },

        {
            name: "Median resolution",

            val: data?.medianResolutionMinutes != null
                ? `${data.medianResolutionMinutes.toFixed(2)}m`
                : "—",

            sub: "Pilot target: under 2h",

            icon: Clock3,
            color: "amber"
        }

    ];


    return (

        <>

            {error && (

                <div className="alert" role="alert">

                    Metrics unavailable: {error}

                </div>

            )}


            <div className="metric-grid">

                {list.map(({ name, val, sub, icon: Icon, color }) => (

                    <div className="metric-card" key={name}>

                        <div className="metric-top">

                            <span>{name}</span>

                            <span className={`metric-icon ${color}`}>

                                <Icon size={19} />

                            </span>

                        </div>

                        <div className="metric-value">

                            {val}

                        </div>

                        <div className="metric-sub">

                            {sub}

                        </div>

                    </div>

                ))}

            </div>

        </>

    );

}


// ==================== HEADER ====================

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

                        Operations

                        <ChevronRight size={13} />

                        {title}

                    </div>

                    <h1>{title}</h1>

                    <p>{subtitle}</p>

                </div>

            </div>


            <button
                className="button secondary refresh-button"
                onClick={refresh}
            >

                <RefreshCw size={16} />

                Refresh

            </button>

        </header>

    );

}


// ==================== CONVERSATION PANEL ====================

function ConversationPanel({
    conversation,
    onChange,
    onClose
}) {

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

        bottom.current?.scrollIntoView({
            block: "nearest"
        });

    }, [conversation?.messages?.length, tab]);


    if (!conversation) {

        return (

            <div className="panel empty-panel">

                <MessageSquare size={35} />

                <h3>Select a shipment</h3>

                <p>
                    View the conversation and shipment timeline here.
                </p>

            </div>

        );

    }


    const closed =
        conversation.optOut ||
        terminal.includes(conversation.status);


    async function action(fn) {

        setBusy(true);
        setError("");

        try {

            await fn();

            await onChange();

        } catch (error) {

            setError(error.message);

        } finally {

            setBusy(false);

        }

    }


    async function submit(event) {

        event.preventDefault();

        if (!draft.trim() || busy) {
            return;
        }

        await action(async () => {

            await sendOpsMessage(
                conversation.id,
                draft.trim()
            );

            setDraft("");

        });

    }


    return (

        <section className="panel detail-panel">

            {/* Header */}

            <div className="detail-header">

                <div className="flex items-center gap-3 min-w-0">

                    <Avatar name={conversation.customer} />

                    <div className="min-w-0">

                        <strong>
                            {conversation.customer || "Customer"}
                        </strong>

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


                {conversation.customerToken && (

                    <Link
                        className="icon-button chat-link"
                        title="Open customer chat"
                        to={`/chat/${encodeURIComponent(
                            conversation.customerToken
                        )}`}
                    >

                        <ExternalLink size={17} />

                    </Link>

                )}

            </div>


            {/* Shipment details */}

            <div className="shipment-strip">

                <div>

                    <small>Brand</small>

                    <strong>{conversation.brand}</strong>

                </div>


                <div>

                    <small>Payment</small>

                    <strong>

                        {conversation.paymentMode}

                        <span className="muted">
                            {" "}₹{conversation.amount}
                        </span>

                    </strong>

                </div>


                <div>

                    <small>Attempt</small>

                    <strong>#{conversation.attempt}</strong>

                </div>

            </div>


            {/* Status */}

            <div className="detail-status">

                <Status value={conversation.status} />

                <span className="owner">

                    <span className="online-dot" />

                    {conversation.owner === "human"

                        ? "Human managed"

                        : conversation.status === "HUMAN_HANDOFF"

                            ? "Waiting for operator"

                            : "AI managed"

                    }

                </span>

            </div>


            {/* Tabs */}

            <div className="detail-tabs">

                {[
                    ["chat", "Conversation"],
                    ["timeline", "Timeline"]
                ].map(([key, label]) => (

                    <button

                        key={key}

                        className={tab === key ? "selected" : ""}

                        onClick={() => setTab(key)}

                    >

                        {label}

                        {key === "chat" && (

                            <span>
                                {conversation.messages?.length || 0}
                            </span>

                        )}

                    </button>

                ))}

            </div>


            {/* Messages and timeline */}

            {tab === "chat" ? (

                <div className="conversation-scroll">

                    <div className="conversation-date">

                        Customer conversation ·{" "}

                        {new Date(
                            conversation.createdAt
                        ).toLocaleDateString("en-IN", {

                            day: "numeric",
                            month: "short"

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


            {/* Footer */}

            <div className="detail-footer">

                {error && (

                    <p className="error-text" role="alert">

                        {error}

                    </p>

                )}


                {closed ? (

                    <div className="footer-note">

                        <ShieldCheck size={17} />

                        Conversation closed. Messaging disabled.

                    </div>

                ) : conversation.status === "EXECUTING" ? (

                    <div className="footer-note">

                        <Clock3 size={17} />

                        TMS operation pending. Please wait.

                    </div>

                ) : conversation.owner === "human" ? (

                    <>

                        <form
                            onSubmit={submit}
                            className="compose"
                        >

                            <input

                                aria-label="Operator message"

                                placeholder="Type a message..."

                                value={draft}

                                onChange={e => setDraft(e.target.value)}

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

                            onClick={() => action(
                                () => takeover(conversation.id, "ai")
                            )}

                        >

                            <Bot size={16} />

                            Return to AI

                        </button>

                    </>

                ) : (

                    <>

                        <div className="footer-note">

                            <Bot size={17} />

                            {conversation.status === "HUMAN_HANDOFF"
                                ? "Waiting for an operator."
                                : "AI is handling this conversation."}

                        </div>


                        <button

                            className="button primary w-full"

                            disabled={busy}

                            onClick={() => action(
                                () => takeover(conversation.id, "human")
                            )}

                        >

                            <UserRound size={16} />

                            Take over conversation

                        </button>

                    </>

                )}

            </div>

        </section>

    );

}


// ==================== NDR INBOX ====================

function InboxPage({

    rows,
    metricsData,
    metricsError,
    loading,
    error,
    refresh,
    onMenu,
    selected,
    setSelected

}) {

    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("all");
    const [reason, setReason] = useState("all");
    const [brand, setBrand] = useState("all");
    const [mobileDetail, setMobileDetail] = useState(false);


    const shown = useMemo(() => {

        return rows

            .filter(c =>

                (
                    status === "all" ||

                    (
                        status === "open"

                            ? !terminal.includes(c.status)

                            : c.status === status
                    )
                ) &&

                (reason === "all" || c.reasonCode === reason) &&

                (brand === "all" || c.brand === brand) &&

                [c.awb, c.customer, c.brand].some(value =>

                    String(value || "")

                        .toLowerCase()

                        .includes(search.toLowerCase().trim())

                )

            )

            .sort((a, b) =>

                new Date(b.updatedAt) - new Date(a.updatedAt)

            );

    }, [rows, status, reason, brand, search]);


    const current =
        shown.find(c => c.id === selected) || shown[0];


    const attentionCount = rows.filter(

        c => c.status === "HUMAN_HANDOFF"

    ).length;


    return (

        <>

            <Header

                title="NDR Inbox"

                subtitle="Monitor failed deliveries and manage customer conversations."

                refresh={refresh}

                onMenu={onMenu}

            />


            <Metrics
                data={metricsData}
                error={metricsError}
            />


            {error && (

                <div className="alert" role="alert">

                    <TriangleAlert size={17} />

                    {error}

                    <button onClick={refresh}>

                        Retry

                    </button>

                </div>

            )}


            <div className="section-heading">

                <h2>

                    Conversations <span>{rows.length}</span>

                </h2>


                <button

                    className="attention-link"

                    onClick={() => setStatus("HUMAN_HANDOFF")}

                >

                    <TriangleAlert size={15} />

                    {attentionCount} need attention

                </button>

            </div>


            <div className={
                "inbox-grid " +
                (mobileDetail ? "mobile-detail-active" : "")
            }>

                <section className="panel list-panel">

                    {/* Filters */}

                    <div className="filters">

                        <div className="search-box">

                            <Search size={18} />

                            <input

                                placeholder="Search AWB, customer or brand"

                                value={search}

                                onChange={e => setSearch(e.target.value)}

                            />


                            {search && (

                                <button

                                    aria-label="Clear search"

                                    onClick={() => setSearch("")}

                                >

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

                                    onChange={e => setStatus(e.target.value)}

                                >

                                    <option value="all">
                                        All statuses
                                    </option>

                                    <option value="open">
                                        Open only
                                    </option>


                                    {Object.entries(statusNames).map(

                                        ([value, label]) => (

                                            <option key={value} value={value}>

                                                {label}

                                            </option>

                                        )

                                    )}

                                </select>

                            </label>


                            <label>

                                <select

                                    aria-label="Filter reason"

                                    value={reason}

                                    onChange={e => setReason(e.target.value)}

                                >

                                    <option value="all">
                                        All reasons
                                    </option>


                                    {Object.entries(reasonNames).map(

                                        ([value, label]) => (

                                            <option key={value} value={value}>

                                                {label}

                                            </option>

                                        )

                                    )}

                                </select>

                            </label>


                            <label>

                                <select

                                    aria-label="Filter brand"

                                    value={brand}

                                    onChange={e => setBrand(e.target.value)}

                                >

                                    <option value="all">
                                        All brands
                                    </option>

                                    {[...new Set(rows.map(c => c.brand))]
                                        .sort()
                                        .map(brandName => (

                                            <option key={brandName}>

                                                {brandName}

                                            </option>

                                        ))}

                                </select>

                            </label>

                        </div>

                    </div>


                    {/* Table */}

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

                                {shown.map(c => (

                                    <tr

                                        key={c.id}

                                        className={
                                            current?.id === c.id
                                                ? "active-row"
                                                : ""
                                        }

                                        onClick={() => {

                                            setSelected(c.id);

                                            setMobileDetail(true);

                                        }}

                                        tabIndex={0}

                                        onKeyDown={e => {

                                            if (
                                                e.key === "Enter" ||
                                                e.key === " "
                                            ) {

                                                e.preventDefault();

                                                setSelected(c.id);

                                                setMobileDetail(true);

                                            }

                                        }}

                                    >

                                        <td>

                                            <div className="shipment-cell">

                                                <Avatar
                                                    name={c.customer}
                                                    size="small"
                                                />

                                                <div>

                                                    <strong>

                                                        {c.awb}

                                                    </strong>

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


                                        <td className="updated">

                                            {relative(c.updatedAt)}

                                        </td>

                                    </tr>

                                ))}

                            </tbody>

                        </table>


                        {!shown.length && (

                            <div className="empty-list">

                                <Inbox size={32} />

                                <h3>

                                    {loading
                                        ? "Loading shipments..."
                                        : "No matching conversations"}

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

                        Showing {shown.length} of {rows.length} conversations

                        <span>

                            <span className="online-dot" />

                            Auto-refresh every 10s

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


// ==================== FORMAT COST ====================

function formatCost(value) {

    if (value == null) {

        return "N/A";

    }

    return `₹${value.toLocaleString("en-IN", {

        minimumFractionDigits: 2,

        maximumFractionDigits: 4

    })}`;

}


// ==================== AI COST METRICS ====================

function AICostMetrics({ data }) {

    const list = [

        {
            name: "Total Tokens",

            value: data?.totalTokens
                ?.toLocaleString("en-IN") ?? "—",

            sub: "Input and output tokens"
        },

        {
            name: "Input Tokens",

            value: data?.inputTokens
                ?.toLocaleString("en-IN") ?? "—",

            sub: `Output: ${
                data?.outputTokens
                    ?.toLocaleString("en-IN") ?? "—"
            }`
        },

        {
            name: "Estimated AI Cost",

            value: formatCost(data?.estimatedCostInr),

            sub: "Configured LLM token rates"
        },

        {
            name: "Cost Per Rescue",

            value: formatCost(
                data?.costPerRescuedShipmentInr
            ),

            sub: "Finance target: under ₹10"
        }

    ];


    return (

        <>

            <div className="section-heading">

                <h2>AI Usage & Cost</h2>

            </div>


            <div className="metric-grid">

                {list.map(item => (

                    <div
                        className="metric-card"
                        key={item.name}
                    >

                        <div className="metric-top">

                            {item.name}

                        </div>


                        <div className="metric-value">

                            {item.value}

                        </div>


                        <div className="metric-sub">

                            {item.sub}

                        </div>

                    </div>

                ))}

            </div>


            <p className="muted text-xs mt-3 mb-5">

                Estimated LLM expenses only.
                Does not include hosting, messaging or human support costs.

            </p>

        </>

    );

}


// ==================== ANALYTICS PAGE ====================

function Analytics({

    rows,
    metricsData,
    metricsError,
    refresh,
    onMenu

}) {

    const counts = Object.entries(reasonNames).map(

        ([code, label]) => ({

            label,

            count: rows.filter(
                c => c.reasonCode === code
            ).length

        })

    );


    const statusCounts = Object.entries(statusNames)

        .map(([code, label]) => ({

            code,

            label,

            count: rows.filter(
                c => c.status === code
            ).length

        }))

        .filter(item => item.count);


    const rtoCount = rows.filter(

        c => c.status === "RTO"

    ).length;


    return (

        <>

            <Header

                title="Analytics"

                subtitle="Track pilot outcomes and AI operating costs."

                refresh={refresh}

                onMenu={onMenu}

            />


            <Metrics
                data={metricsData}
                error={metricsError}
            />


            <AICostMetrics data={metricsData} />


            <div className="analytics-grid">

                {/* Failure reasons */}

                <section className="panel analytics-panel">

                    <h2>Failure reasons</h2>

                    <p className="muted">

                        NDR conversations by reason

                    </p>


                    {counts.map(({ label, count }) => (

                        <div className="bar-row" key={label}>

                            <div>

                                <span>{label}</span>

                                <strong>{count}</strong>

                            </div>


                            <div className="bar-track">

                                <span

                                    style={{

                                        width: `${
                                            rows.length

                                                ? count / rows.length * 100

                                                : 0
                                        }%`

                                    }}

                                />

                            </div>

                        </div>

                    ))}

                </section>


                {/* Outcomes */}

                <section className="panel analytics-panel">

                    <h2>Conversation outcomes</h2>

                    <p className="muted">

                        Current conversation statuses

                    </p>


                    {statusCounts.map(({ code, count }) => (

                        <div className="outcome-row" key={code}>

                            <Status value={code} />

                            <strong>{count}</strong>

                        </div>

                    ))}

                </section>


                {/* Pilot performance */}

                <section className="panel analytics-panel">

                    <h2>Pilot performance</h2>


                    <div className="target-row">

                        <div>

                            <strong>Confirmed RTO Share</strong>

                            <p>Final RTO target: below 24%</p>

                        </div>


                        <span>

                            {rows.length

                                ? `${(
                                    rtoCount / rows.length * 100
                                ).toFixed(2)}%`

                                : "—"

                            }

                        </span>

                    </div>


                    <div className="target-row">

                        <div>

                            <strong>Median resolution time</strong>

                            <p>Target: under 2 hours</p>

                        </div>


                        <span>

                            {metricsData?.medianResolutionMinutes != null

                                ? `${
                                    metricsData.medianResolutionMinutes
                                        .toFixed(2)
                                }m`

                                : "—"

                            }

                        </span>

                    </div>


                    <div className="target-row">

                        <div>

                            <strong>Re-attempt success</strong>

                            <p>Target: above 70%</p>

                        </div>

                        <span>Not available</span>

                    </div>


                    <p className="muted text-xs mt-4">

                        Final RTO rate and re-attempt success require
                        actual delivery results from TMS.

                        A successful rescue action does not guarantee
                        successful delivery.

                    </p>

                </section>

            </div>

        </>

    );

}


// ==================== CUSTOMER CHAT ====================

// ==================== CUSTOMER CHAT ====================

function CustomerChat() {

    const { id } = useParams();

    return <CustomerChatSession key={id} id={id} />;

}


function CustomerChatSession({ id }) {

    const [conversation, setConversation] = useState(null);

    const [draft, setDraft] = useState("");

    const [error, setError] = useState("");

    const [sendError, setSendError] = useState("");

    const [busy, setBusy] = useState(false);

    const [loading, setLoading] = useState(true);


    // Immediately visible customer message

    const [pendingMessage, setPendingMessage] = useState(null);


    // Original customer text stays only in frontend memory

    const [originalTexts, setOriginalTexts] = useState(
        () => new Map()
    );


    const bottom = useRef(null);

    const sendingRef = useRef(false);

    const pollingRef = useRef(null);

    const requestVersion = useRef(0);


    // ==================== MESSAGE ID ====================

    function getMessageId(message) {

        return String(message.id || message._id || "");

    }


    // ==================== REFRESH CONVERSATION ====================

    const refresh = useCallback(async () => {

        // Prevent refresh during message sending

        if (
            sendingRef.current ||
            pollingRef.current !== null
        ) {
            return;
        }


        const version = ++requestVersion.current;

        pollingRef.current = version;


        try {

            const result = await getConversation(id);


            // Ignore an outdated API response

            if (version !== requestVersion.current) {
                return;
            }


            setConversation(result);

            setError("");

        } catch (error) {

            if (version === requestVersion.current) {

                setError(error.message);

            }

        } finally {

            if (pollingRef.current === version) {

                pollingRef.current = null;

            }

            if (version === requestVersion.current) {

                setLoading(false);

            }

        }

    }, [id]);


    // ==================== AUTO REFRESH ====================

    useEffect(() => {

        refresh();

        const timer = setInterval(refresh, 5000);


        return () => {

            clearInterval(timer);

            requestVersion.current++;

            pollingRef.current = null;

        };

    }, [refresh]);


    // ==================== AUTO SCROLL ====================

    useEffect(() => {

        bottom.current?.scrollIntoView({

            behavior: "smooth",

            block: "nearest"

        });

    }, [
        conversation?.messages?.length,
        pendingMessage,
        busy
    ]);


    // ==================== CLOSED STATUS ====================

    const closed = Boolean(

        conversation && (

            conversation.optOut ||

            terminal.includes(conversation.status)

        )

    );


    // ==================== SEND CUSTOMER MESSAGE ====================

    async function submit(event) {

        event.preventDefault();


        const text = draft.trim();


        if (

            !text ||

            sendingRef.current ||

            !conversation ||

            closed

        ) {

            return;

        }


        // Save IDs of existing messages

        const existingIds = new Set(

            (conversation.messages || [])
                .map(getMessageId)

        );


        // Stop duplicate submissions

        sendingRef.current = true;

        const version = ++requestVersion.current;

        pollingRef.current = null;


        // STEP 1: Show customer message immediately

        setPendingMessage({

            id: crypto.randomUUID(),

            role: "customer",

            text,

            createdAt: new Date().toISOString()

        });


        // STEP 2: Clear typing box immediately

        setDraft("");

        setBusy(true);

        setSendError("");

        setError("");


        let failed = false;


        try {

            // STEP 3: Send message to backend

            const result = await sendCustomerMessage(
                id,
                text
            );


            if (version !== requestVersion.current) {

                return;

            }


            if (!Array.isArray(result?.messages)) {

                throw new Error("Invalid conversation response");

            }


            // STEP 4: Find newly saved customer message

            const newCustomerMessages = result.messages.filter(

                message =>

                    message.role === "customer" &&

                    getMessageId(message) &&

                    !existingIds.has(getMessageId(message))

            );


            // STEP 5: Preserve original customer text locally

            if (newCustomerMessages.length === 1) {

                const messageId = getMessageId(
                    newCustomerMessages[0]
                );


                setOriginalTexts(previous => {

                    const updated = new Map(previous);

                    updated.set(messageId, text);

                    return updated;

                });

            }


            // STEP 6: Update with actual backend messages

            setConversation(result);

            setPendingMessage(null);


        } catch (error) {

            if (version !== requestVersion.current) {

                return;

            }


            failed = true;

            setPendingMessage(null);


            // Restore text if delivery could not be confirmed

            setDraft(text);

            setSendError(

                "Message delivery could not be confirmed. " +
                "Check the conversation before sending again."

            );


        } finally {

            if (version === requestVersion.current) {

                sendingRef.current = false;

                setBusy(false);


                if (failed) {

                    refresh();

                }

            }

        }

    }


    // ==================== DISPLAY MESSAGES ====================

    const displayMessages = (

        conversation?.messages || []

    ).map(message => {


        const messageId = getMessageId(message);


        // Show original text only in customer's own chat

        if (

            message.role === "customer" &&

            originalTexts.has(messageId)

        ) {

            return {

                ...message,

                text: originalTexts.get(messageId)

            };

        }


        return message;

    });


    // ==================== CUSTOMER UI ====================

    return (

        <main className="customer-page">

            <div className="chat-top">

                {(demoMode || sessionStorage.getItem("opsToken")) && (

                    <Link to="/" className="back-link">

                        <ArrowLeft size={17} />

                        Ops dashboard

                    </Link>

                )}


                {demoMode && (

                    <span className="demo-chip">

                        Demo preview

                    </span>

                )}

            </div>


            <div className="phone-chat">

                {/* ================= HEADER ================= */}

                <header className="customer-header">

                    <div className="customer-logo">

                        <Package size={25} />

                    </div>


                    <div>

                        <h1>Dellivery Support</h1>

                        <p>

                            <span className="online-dot" />

                            {" "}

                            {conversation?.owner === "human"

                                ? "NDR desk"

                                : "Delivery assistance"

                            }

                        </p>

                    </div>


                    <ShieldCheck

                        size={23}

                        className="ml-auto opacity-80"

                    />

                </header>


                {/* ================= SHIPMENT ================= */}

                <div className="customer-order">

                    <Package size={20} />


                    <div>

                        <strong>

                            {conversation?.brand || "Shipment"}

                            {conversation?.awb

                                ? ` · ${conversation.awb}`

                                : ""

                            }

                        </strong>


                        <p>

                            {conversation

                                ? `₹${conversation.amount} · ${conversation.paymentMode}`

                                : loading

                                    ? "Loading delivery details"

                                    : "Shipment unavailable"

                            }

                        </p>

                    </div>


                    {conversation && (

                        <Status value={conversation.status} />

                    )}

                </div>


                {conversation?.deliveryAddress && (
                    <details style={{background:"#fff", padding:"8px 16px", borderBottom:"1px solid #dce5e1", fontSize:12}}>
                        <summary style={{cursor:"pointer", fontWeight:600}}>Current delivery address</summary>
                        <p style={{whiteSpace:"pre-wrap", marginTop:6}}>
                            {[
                                conversation.deliveryAddress.line1,
                                conversation.deliveryAddress.landmark,
                                conversation.deliveryAddress.city,
                                conversation.deliveryAddress.pincode
                            ].filter(Boolean).join(", ")}
                        </p>
                    </details>
                )}

                {/* ================= CHAT BODY ================= */}

                <div className="customer-chat-body">

                    <div className="secure-note">

                        <ShieldCheck size={15} />

                        Delivery support chat.
                        Never share OTPs or payment credentials.

                    </div>


                    {loading ? (

                        <p className="text-center muted">

                            Loading...

                        </p>

                    ) : conversation ? (

                        <Messages

                            messages={displayMessages}

                            customerView

                        />

                    ) : null}


                    {/* Instantly display pending customer message */}

                    {pendingMessage && (

                        <div className="message-list customer-messages">

                            <div className="message-row message-right">

                                <div className="message-column">

                                    <div className="message-sender">

                                        Customer

                                    </div>


                                    <div className="bubble">

                                        {pendingMessage.text}


                                        <div className="message-time">

                                            Sending...

                                            <Clock3 size={13} />

                                        </div>

                                    </div>

                                </div>

                            </div>

                        </div>

                    )}


                    {/* Assistant typing indicator */}

                    {busy && (

                        <div

                            className="px-4 py-3 flex items-center gap-2"

                            role="status"

                        >

                            <div className="flex gap-1">

                                <span className="w-2 h-2 rounded-full bg-gray-400 animate-bounce" />

                                <span className="w-2 h-2 rounded-full bg-gray-400 animate-bounce [animation-delay:150ms]" />

                                <span className="w-2 h-2 rounded-full bg-gray-400 animate-bounce [animation-delay:300ms]" />

                            </div>


                            <span className="text-xs text-gray-500">

                                {conversation?.owner === "human"

                                    ? "Sending to NDR desk..."

                                    : "Assistant is responding..."

                                }

                            </span>

                        </div>

                    )}


                    <div ref={bottom} />

                </div>


                {/* ================= ERRORS ================= */}

                {(error || sendError) && (

                    <div className="alert" role="alert">

                        {sendError || error}

                    </div>

                )}


                {/* ================= MESSAGE INPUT ================= */}

                {closed ? (

                    <div className="customer-closed">

                        This conversation has ended.

                    </div>

                ) : (

                    <form

                        className="customer-compose"

                        onSubmit={submit}

                    >

                        <input

                            aria-label="Customer message"

                            placeholder={

                                busy

                                    ? "Waiting for response..."

                                    : "Type a message"

                            }

                            value={draft}

                            onChange={event =>

                                setDraft(event.target.value)

                            }

                            disabled={!conversation || busy}

                        />


                        <button

                            type="submit"

                            className="send-button"

                            aria-label="Send message"

                            disabled={

                                !conversation ||

                                !draft.trim() ||

                                busy

                            }

                        >

                            <Send size={20} />

                        </button>

                    </form>

                )}

            </div>


            <p className="chat-footnote">

                Dellivery NDR Rescue ·{" "}

                {demoMode

                    ? "Simulated customer channel"

                    : "Customer channel"

                }

            </p>

        </main>

    );

}

// ==================== OPERATIONS LAYOUT ====================

function OpsLayout() {

    const {

        rows,
        metricsData,
        metricsError,
        loading,
        error,
        refresh

    } = useConversations();


    const [selected, setSelected] = useState(null);

    const [open, setOpen] = useState(false);


    const previewConversation =

        rows.find(c => c.id === selected) || rows[0];


    return (

        <div className="app-shell">

            <Sidebar

                open={open}

                onClose={() => setOpen(false)}

                previewId={previewConversation?.customerToken}

            />


            <main className="main-content">

                <Routes>

                    <Route

                        path="/"

                        element={

                            <InboxPage

                                rows={rows}

                                metricsData={metricsData}

                                metricsError={metricsError}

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

                            <Analytics

                                rows={rows}

                                metricsData={metricsData}

                                metricsError={metricsError}

                                refresh={refresh}

                                onMenu={() => setOpen(true)}

                            />

                        }

                    />


                    <Route

                        path="*"

                        element={<Link to="/">Return to NDR Inbox</Link>}

                    />

                </Routes>

            </main>

        </div>

    );

}


// ==================== APP ROUTES ====================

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