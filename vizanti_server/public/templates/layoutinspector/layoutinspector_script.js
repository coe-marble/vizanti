let endpointModule = await import(`${base_url}/js/modules/endpoint_service.js`);
let adapterEditorModule = await import(`${base_url}/js/modules/adapter_configuration_editor.js`);
let persistentModule = await import(`${base_url}/js/modules/persistent.js`);
let statusModule = await import(`${base_url}/js/modules/status.js`);
let graphModule = await import(`${base_url}/js/modules/layout_graph_view.js`);
let modelModule = await import(`${base_url}/js/modules/layout_graph_model.js`);

const { subscribeToLayouts } = await import(`${base_url}/js/modules/rpp_layout_stream.js`);
const { bindDockResize, registerWidgetPanel } = await import(`${base_url}/js/modules/widget_panels.js`);

const { GRAPH_TYPE, LayoutGraphStore, layoutTopicFor, migrateLayoutTopic, layoutMessageType,
    liveMessageType, liveStreamKey } = modelModule;
const endpointService = endpointModule.endpointService;
const settings = persistentModule.settings;
const panel = document.getElementById("{uniqueID}_panel");
const topicInput = document.getElementById("{uniqueID}_topic");
const discovered = document.getElementById("{uniqueID}_discovered");
const staleInput = document.getElementById("{uniqueID}_stale");
const icon = document.getElementById("{uniqueID}_icon");
const status = new statusModule.Status(icon, document.getElementById("{uniqueID}_status"));
const graph = graphModule.createLayoutGraph(document.getElementById("{uniqueID}_graph"));
const loaded = settings["{uniqueID}"] || {};
panel.style.width = loaded.panel_width ?? "";
let panelPinned = loaded.panel_pinned === true;
let adapterConfiguration = loaded.adapter_configuration || null;
const previousTopic = loaded.layout_topic || loaded.layout_topics?.[0] || "";
let layoutTopicSetting = loaded.rpp_layout_topic ?? (previousTopic
    ? migrateLayoutTopic(previousTopic) : getTopic("{uniqueID}"));
let staleAfter = Number(loaded.stale_after_seconds) || 2;
let store = new LayoutGraphStore("");
let layoutSubscription = null;
let subscribedLayoutType = null;
let connectedAdapter = null;
const sampleSubscriptions = new Map();
let sampleTopics = new Set();
let generation = 0;
let disposed = false;
let discovery = null;
let pollingGeneration = null;
let lookupGeneration = null;
let layoutSearchStatus = "";
let publisherCount = null;
let configurationError = "";
let discoveryError = "";

topicInput.value = layoutTopicSetting;
staleInput.value = staleAfter;

function saveSettings() {
    settings["{uniqueID}"] = {
        adapter_configuration: adapterConfiguration,
        rpp_layout_topic: layoutTopicSetting,
        stale_after_seconds: staleAfter,
        panel_width: panel.style.width,
        panel_pinned: panelPinned,
    };
    settings.save();
}

function rawConfiguration(topic, nativeMessageType) {
    return {
        adapterId: adapterConfiguration.adapterId,
        adapterValues: { ...adapterConfiguration.values },
        endpointType: "topic",
        endpoint: { topic, nativeMessageType },
    };
}

function disconnect() {
    generation += 1;
    if (layoutSubscription) layoutSubscription.unsubscribe();
    layoutSubscription = null;
    subscribedLayoutType = null;
    connectedAdapter = null;
    for (const subscription of sampleSubscriptions.values()) subscription.unsubscribe();
    sampleSubscriptions.clear();
    sampleTopics = new Set();
    discovery = null;
    publisherCount = null;
    discoveryError = "";
    layoutSearchStatus = "";
}

function render() {
    if (disposed) return;
    if (!panel.hidden) graph.update({
        ...store.snapshot(staleAfter, sampleTopics),
        waiting: layoutSearchStatus,
    });
    if (configurationError || store.error) status.setError(configurationError || store.error);
    else if (!adapterConfiguration?.adapterId) status.setWarn("Select an adapter connection.");
    else if (discoveryError) status.setWarn(discoveryError);
    else if (!store.topic) status.setWarn(layoutSearchStatus || "Looking for an RPP layout topic…");
    else if (!store.sources.size) status.setWarn(`Waiting for RPP layouts on ${store.topic}.`);
    else if (publisherCount === 0) status.setWarn(`Showing retained layouts from ${store.topic}.`);
    else status.setOK(`${store.sources.size} layout source${store.sources.size === 1 ? "" : "s"} on ${store.topic}.`);
}

function subscribeLayout(topic, type) {
    const current = generation;
    store = new LayoutGraphStore(topic);
    subscribedLayoutType = type;
    layoutSubscription = subscribeToLayouts(endpointService, rawConfiguration(topic, type), message => {
        if (disposed || current !== generation) return;
        if (store.updateLayout(message, type)) void refreshStreams();
        render();
    });
    void refreshStreams();
    void refreshPublisherInfo();
}

function connect() {
    if (disposed) return;
    try {
        const input = topicInput.value.trim();
        const namespace = adapterConfiguration?.values?.namespace;
        const defaultTopic = layoutTopicFor("", namespace);
        const topic = input ? layoutTopicFor(input) : defaultTopic === "/rpp_layout" ? "" : defaultTopic;
        const timeout = Number(staleInput.value);
        if (!Number.isFinite(timeout) || timeout <= 0) throw new TypeError("Stale age must be positive and finite.");

        const sameConnection = connectedAdapter === adapterConfiguration && layoutTopicSetting === input;
        configurationError = "";
        layoutTopicSetting = input;
        topicInput.placeholder = topic || "Discover rpp_layout automatically";
        staleAfter = timeout;
        saveSettings();
        if (!sameConnection || !layoutSubscription) {
            disconnect();
            store = new LayoutGraphStore(topic);
            connectedAdapter = adapterConfiguration;
            if (adapterConfiguration?.adapterId) void refreshLayoutTopic();
        }
    } catch (error) {
        configurationError = error.message;
    }
    render();
}

async function refreshLayoutTopic() {
    const current = generation;
    if (disposed || !adapterConfiguration?.adapterId || layoutSubscription || lookupGeneration === current) return;
    lookupGeneration = current;
    try {
        const topics = await discoverTopics();
        if (disposed || current !== generation) return;
        const layouts = new Map();
        for (const topic of topics) {
            const type = layoutMessageType(topic.messageType);
            if (type && (type === GRAPH_TYPE || !layouts.has(topic.id))) layouts.set(topic.id, type);
        }
        if (store.topic) {
            const type = layouts.get(store.topic);
            layoutSearchStatus = "";
            if (type) subscribeLayout(store.topic, type);
            return;
        }
        const candidates = [...layouts.keys()].filter(topic => topic.endsWith("/rpp_layout"));
        // Topic discovery also lists topics which only have subscribers.
        const publishers = await Promise.all(candidates.map(async topic => {
            const info = await endpointService.getTopicInfo(rawConfiguration(topic, layouts.get(topic)));
            return info.publishers?.length ? topic : null;
        }));
        if (disposed || current !== generation) return;
        const active = publishers.filter(Boolean);
        const topic = active.includes("/rpp_layout") ? "/rpp_layout" : active.length === 1 ? active[0] : "";
        if (topic) {
            layoutSearchStatus = "";
            subscribeLayout(topic, layouts.get(topic));
        } else {
            layoutSearchStatus = active.length
                ? "More than one RPP layout topic is publishing. Select a topic in Configure."
                : "Looking for a publisher on rpp_layout…";
        }
    } catch (error) {
        if (!disposed && current === generation) layoutSearchStatus = error.message;
    } finally {
        if (lookupGeneration === current) lookupGeneration = null;
        if (!disposed && current === generation) render();
    }
}

function discoverTopics() {
    if (!discovery) {
        const pending = endpointService.discoverEndpoints({ adapterConfiguration }).finally(() => {
            if (discovery === pending) discovery = null;
        });
        discovery = pending;
    }
    return discovery;
}

function syncSampleSubscriptions() {
    for (const [key, subscription] of sampleSubscriptions) {
        if (!store.streams.has(key) || !sampleTopics.has(key)) {
            sampleSubscriptions.delete(key);
            subscription.unsubscribe();
        }
    }
    for (const [key, { topic, type }] of store.streams) {
        if (!sampleTopics.has(key) || sampleSubscriptions.has(key)) continue;
        const current = generation;
        const subscription = endpointService.subscribeRaw(rawConfiguration(topic, type), message => {
            if (!disposed && current === generation && sampleSubscriptions.has(key)) store.updateSample(topic, message, type);
        });
        sampleSubscriptions.set(key, subscription);
    }
}

async function refreshStreams() {
    if (disposed || !layoutSubscription) return;
    if (!store.streams.size) {
        syncSampleSubscriptions();
        return;
    }
    const current = generation;
    try {
        const topics = await discoverTopics();
        if (disposed || current !== generation) return;
        sampleTopics = new Set();
        for (const topic of topics) {
            const type = liveMessageType(topic.messageType);
            if (type) sampleTopics.add(liveStreamKey(topic.id, type));
        }
        syncSampleSubscriptions();
        discoveryError = "";
    } catch (error) {
        if (!disposed && current === generation) discoveryError = error.message;
    }
}

async function refreshTopics() {
    if (disposed || !adapterConfiguration?.adapterId) return;
    const current = generation;
    try {
        const topics = await discoverTopics();
        if (disposed || current !== generation) return;
        discovered.replaceChildren();
        for (const topic of topics.filter(topic => layoutMessageType(topic.messageType))) {
            const option = document.createElement("option");
            option.value = topic.id;
            discovered.append(option);
        }
    } catch (error) {
        if (!disposed && current === generation) status.setError(error.message);
    }
}

async function refreshPublisherInfo() {
    const current = generation;
    if (disposed || !layoutSubscription || pollingGeneration === current) return;
    pollingGeneration = current;
    try {
        const info = await endpointService.getTopicInfo(rawConfiguration(store.topic, subscribedLayoutType));
        if (!disposed && current === generation) publisherCount = Array.isArray(info.publishers) ? info.publishers.length : null;
    } catch {
        if (!disposed && current === generation) publisherCount = null;
    } finally {
        if (pollingGeneration === current) pollingGeneration = null;
    }
}

const adapterEditor = adapterEditorModule.createAdapterConfigurationEditor({
    container: document.getElementById("{uniqueID}_adapter_configuration"),
    endpointService,
    configuration: adapterConfiguration,
    onChange(configuration) {
        adapterConfiguration = configuration;
        connect();
        void refreshTopics();
    },
});

document.getElementById("{uniqueID}_apply").addEventListener("click", connect);
document.getElementById("{uniqueID}_refresh").addEventListener("click", () => {
    void refreshTopics();
    void refreshLayoutTopic();
});
function configure() {
    openModal("{uniqueID}_modal");
    void refreshTopics();
}

const dock = registerWidgetPanel({
    icon, panel, pinned: panelPinned, configure,
    onVisibility: render,
    onPin(pinned) {
        panelPinned = pinned;
        saveSettings();
    },
});
bindDockResize(panel, document.getElementById("{uniqueID}_resize"), saveSettings);
for (const type of ["mousedown", "mousemove", "touchstart", "touchmove", "wheel"]) {
    panel.addEventListener(type, event => event.stopPropagation());
}
document.getElementById("{uniqueID}_configure").addEventListener("click", configure);
document.getElementById("{uniqueID}_close").addEventListener("click", () => dock.setOpen(false));
icon.addEventListener("click", () => {
    dock.toggle();
    if (!panel.hidden && !adapterConfiguration?.adapterId) configure();
});

const renderTimer = window.setInterval(render, 500);
const publisherTimer = window.setInterval(() => {
    void refreshLayoutTopic();
    void refreshPublisherInfo();
    void refreshStreams();
}, 2000);
function onWidgetRemoved(event) {
    if (event.uniqueID !== "{uniqueID}") return;
    disposed = true;
    disconnect();
    window.clearInterval(renderTimer);
    window.clearInterval(publisherTimer);
    window.removeEventListener("remove_widget", onWidgetRemoved);
    graph.destroy();
}
window.addEventListener("remove_widget", onWidgetRemoved);
adapterEditor.refresh();
console.log("Layout Inspector Widget Loaded {uniqueID}");
