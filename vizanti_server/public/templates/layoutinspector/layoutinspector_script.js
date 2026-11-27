let endpointModule = await import(`${base_url}/js/modules/endpoint_service.js`);
let adapterEditorModule = await import(`${base_url}/js/modules/adapter_configuration_editor.js`);
let persistentModule = await import(`${base_url}/js/modules/persistent.js`);
let statusModule = await import(`${base_url}/js/modules/status.js`);
let graphModule = await import(`${base_url}/js/modules/layout_graph_view.js`);
let modelModule = await import(`${base_url}/js/modules/layout_graph_model.js`);

const endpointService = endpointModule.endpointService;
const settings = persistentModule.settings;
const panel = document.getElementById("{uniqueID}_panel");
const topicsInput = document.getElementById("{uniqueID}_topics");
const discovered = document.getElementById("{uniqueID}_discovered");
const staleInput = document.getElementById("{uniqueID}_stale");
const icon = document.getElementById("{uniqueID}_icon");
const status = new statusModule.Status(icon, document.getElementById("{uniqueID}_status"));
const graph = graphModule.createLayoutGraph(document.getElementById("{uniqueID}_graph"));
const loaded = settings["{uniqueID}"] || {};
let adapterConfiguration = loaded.adapter_configuration || null;
let topicList = Array.isArray(loaded.layout_topics) ? loaded.layout_topics : [getTopic("{uniqueID}")].filter(Boolean);
let staleAfter = Number(loaded.stale_after_seconds) || 2;
let store = new modelModule.LayoutGraphStore([]);
let subscriptions = [];
let generation = 0;
let disposed = false;
let pollingGeneration = null;
let configurationError = "";

topicsInput.value = topicList.join("\n");
staleInput.value = staleAfter;

function saveSettings() {
    settings["{uniqueID}"] = {
        adapter_configuration: adapterConfiguration,
        layout_topics: topicList,
        stale_after_seconds: staleAfter,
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
    for (const subscription of subscriptions) subscription.unsubscribe();
    subscriptions = [];
}

function render() {
    if (disposed) return;
    if (!panel.hidden) graph.update(store.snapshot(staleAfter));
    if (configurationError) {
        status.setError(configurationError);
        return;
    }
    if (!adapterConfiguration || !adapterConfiguration.adapterId) {
        status.setWarn("Select an adapter connection.");
        return;
    }
    const entries = [...store.topics.values()];
    const error = entries.find(entry => entry.error || entry.transport_error);
    const count = entries.filter(entry => entry.layout).length;
    if (error) status.setError(error.error || error.transport_error);
    else if (!entries.length) status.setWarn("Add one or more layout topics.");
    else if (count < entries.length) status.setWarn(`Received ${count} of ${entries.length} layouts.`);
    else status.setOK(`Showing ${count} layouts and their latest samples.`);
}

function connect() {
    if (disposed) return;
    try {
        const topics = modelModule.parseLayoutTopics(topicsInput.value);
        const timeout = Number(staleInput.value);
        if (!Number.isFinite(timeout) || timeout <= 0) throw new TypeError("Stale age must be positive and finite.");
        configurationError = "";
        disconnect();
        topicList = topics;
        staleAfter = timeout;
        store = new modelModule.LayoutGraphStore(topics);
        graph.update(store.snapshot(staleAfter));
        saveSettings();
        if (!adapterConfiguration || !adapterConfiguration.adapterId) {
            status.setWarn("Select an adapter connection.");
            return;
        }
        const current = generation;
        for (const topic of topics) {
            subscriptions.push(endpointService.subscribeRaw(
                rawConfiguration(topic, "rpp_ros_interfaces/msg/ControlLayout"),
                message => {
                    if (disposed || current !== generation) return;
                    store.updateLayout(topic, message);
                    render();
                }, { throttleRate: 0, queueLength: 1 },
            ));
            const parent = topic.slice(0, topic.lastIndexOf("/"));
            for (const role of ["state", "command"]) {
                subscriptions.push(endpointService.subscribeRaw(
                    rawConfiguration(`${parent}/${role}`, "rpp_ros_interfaces/msg/NumericSample"),
                    message => {
                        if (!disposed && current === generation) store.updateSample(topic, role, message);
                    }, { throttleRate: 100, queueLength: 1 },
                ));
            }
        }
        graph.update(store.snapshot(staleAfter));
        render();
        void refreshPublisherInfo();
    } catch (error) {
        disconnect();
        configurationError = error.message;
        status.setError(error.message);
    }
}

async function refreshTopics() {
    if (!adapterConfiguration || !adapterConfiguration.adapterId || disposed) return;
    const current = generation;
    try {
        const topics = await endpointService.discoverEndpoints({ adapterConfiguration });
        if (disposed || current !== generation) return;
        discovered.replaceChildren();
        for (const topic of topics) {
            if (!["rpp_ros_interfaces/msg/ControlLayout", "rpp_ros_interfaces/ControlLayout"].includes(topic.messageType)) continue;
            const option = document.createElement("option");
            option.value = topic.id;
            option.textContent = topic.label || topic.id;
            discovered.appendChild(option);
        }
    } catch (error) {
        if (!disposed && current === generation) status.setError(error.message);
    }
}

async function refreshPublisherInfo() {
    const current = generation;
    if (disposed || !adapterConfiguration || !adapterConfiguration.adapterId || pollingGeneration === current) return;
    pollingGeneration = current;
    try {
        await Promise.all([...store.topics].map(async ([topic, entry]) => {
            try {
                const info = await endpointService.getTopicInfo(rawConfiguration(topic, "rpp_ros_interfaces/msg/ControlLayout"));
                if (disposed || current !== generation) return;
                entry.publishers = Array.isArray(info.publishers) ? info.publishers.length : 0;
                entry.transport_error = "";
            } catch (error) {
                if (disposed || current !== generation) return;
                entry.publishers = 0;
                entry.transport_error = error.message;
            }
        }));
        if (!disposed && current === generation) render();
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
document.getElementById("{uniqueID}_refresh").addEventListener("click", () => { void refreshTopics(); });
document.getElementById("{uniqueID}_add_topics").addEventListener("click", () => {
    topicsInput.value = [...new Set([
        ...topicsInput.value.split(/[\s,]+/).filter(Boolean),
        ...Array.from(discovered.selectedOptions, option => option.value),
    ])].join("\n");
    connect();
});
document.getElementById("{uniqueID}_configure").addEventListener("click", () => {
    openModal("{uniqueID}_modal");
    void refreshTopics();
});
document.getElementById("{uniqueID}_close").addEventListener("click", () => { panel.hidden = true; });
icon.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    render();
    if (!topicList.length) openModal("{uniqueID}_modal");
});

const renderTimer = window.setInterval(render, 500);
const publisherTimer = window.setInterval(() => { void refreshPublisherInfo(); }, 2000);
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
