export const GRAPH_TYPE = "rpp_ros_interfaces/msg/ScriptGraph";
const SCRIPT_LAYOUT_TYPE = "rpp_ros_interfaces/msg/ScriptLayout";
const LEGACY_LAYOUT_TYPE = "rpp_ros_interfaces/msg/Layout";
export const SAMPLE_TYPE = "rpp_ros_interfaces/msg/NumericSample";
export const ESTIMATE_TYPE = "rpp_ros_interfaces/msg/EstimatorEstimate";
export const INPUT = 1;
export const OUTPUT = 2;
const QUATERNION_COORDINATE = 3;

function isTopic(value) {
    return typeof value === "string" && /^\/[A-Za-z_][A-Za-z0-9_]*(?:\/[A-Za-z_][A-Za-z0-9_]*)*$/.test(value);
}

export function layoutTopicFor(text, namespace = "") {
    const prefix = (namespace || "").trim().replace(/^\/+|\/+$/g, "");
    const topic = text.trim() || (prefix ? `/${prefix}/rpp_layout` : "/rpp_layout");
    if (!isTopic(topic)) throw new TypeError("Enter a fully qualified ROS layout topic.");
    return topic;
}

export function migrateLayoutTopic(topic) {
    // Older dashboards pointed at the private layout topic of one script.
    if (topic.endsWith("/layout")) {
        const namespaceEnd = topic.lastIndexOf("/", topic.length - "/layout".length - 1);
        return `${namespaceEnd > 0 ? topic.slice(0, namespaceEnd) : ""}/rpp_layout`;
    }
    return topic;
}

export function matchesRosType(type, canonical) {
    return type === canonical || type === canonical.replace("/msg/", "/");
}

export function layoutMessageType(type) {
    return [GRAPH_TYPE, SCRIPT_LAYOUT_TYPE, LEGACY_LAYOUT_TYPE].find(canonical => matchesRosType(type, canonical));
}

export function liveMessageType(type) {
    return [SAMPLE_TYPE, ESTIMATE_TYPE].find(canonical => matchesRosType(type, canonical));
}

export function liveStreamKey(topic, type) {
    return JSON.stringify([topic, type]);
}

function isNumericArray(value) {
    return Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
}

function validateInterface(item) {
    if (!item || typeof item.id !== "string" || !item.id || typeof item.name !== "string" ||
        typeof item.component !== "string" || typeof item.role !== "string" ||
        ![0, INPUT, OUTPUT].includes(item.direction) || (item.topic !== "" && !isTopic(item.topic))) {
        throw new TypeError("Invalid interface identity, direction or topic.");
    }
    const { layout, horizon_length, horizon_offsets_ns } = item;
    if (!layout || !Number.isInteger(layout.value_count) || layout.value_count < 0 || !Array.isArray(layout.fields)) {
        throw new TypeError("Expected a NumericLayout with fields and value_count.");
    }
    if (!Number.isInteger(horizon_length) || horizon_length < 0 || !isNumericArray(horizon_offsets_ns) ||
        horizon_offsets_ns.length !== layout.value_count * horizon_length) {
        throw new TypeError("Invalid interface horizon.");
    }
    for (const field of layout.fields) {
        if (!field || typeof field.name !== "string" || !Number.isInteger(field.offset) || field.offset < 0 ||
            !Number.isInteger(field.width) || field.width < 1 || field.offset + field.width > layout.value_count) {
            throw new TypeError("A field's name, offset, or width is invalid.");
        }
    }
}

function indexComponents(components = []) {
    if (!Array.isArray(components)) throw new TypeError("Expected an RPP component array.");
    const byId = new Map();
    for (const component of components) {
        if (!component || typeof component.id !== "string" || !component.id ||
            typeof component.parent_id !== "string" || typeof component.name !== "string" ||
            typeof component.plugin !== "string" || (component.slot !== undefined && typeof component.slot !== "string")) {
            throw new TypeError("Invalid RPP component description.");
        }
        if (byId.has(component.id)) throw new TypeError(`Duplicate RPP component ID: ${component.id}`);
        byId.set(component.id, component);
    }
    const resolved = new Set();
    for (const component of byId.values()) {
        const path = new Set();
        for (let id = component.id; id && !resolved.has(id); ) {
            if (path.has(id)) throw new TypeError(`RPP component hierarchy contains a cycle at ${id}.`);
            const current = byId.get(id);
            if (!current) throw new TypeError(`Unknown RPP parent component: ${id}`);
            path.add(id);
            id = current.parent_id;
        }
        for (const id of path) resolved.add(id);
    }
    return byId;
}

function parseLegacyLayout(layout) {
    if (!Array.isArray(layout.interfaces)) throw new TypeError("Expected a ScriptLayout interface array.");
    const components = indexComponents(layout.components);
    const ids = new Set();
    for (const item of layout.interfaces) {
        validateInterface(item);
        if (ids.has(item.id)) throw new TypeError(`Duplicate RPP interface ID: ${item.id}`);
        if (components.size && item.component && !components.has(item.component)) {
            throw new TypeError(`Unknown RPP interface owner: ${item.component}`);
        }
        ids.add(item.id);
    }
    return { components, interfaces: layout.interfaces };
}

function parseScriptGraph(layout) {
    if (!Array.isArray(layout.components) || !Array.isArray(layout.ports) || !Array.isArray(layout.bindings)) {
        throw new TypeError("Expected ScriptGraph components, ports and bindings arrays.");
    }
    const components = indexComponents(layout.components);
    const ports = new Map();
    function indexPorts(items, owner = "") {
        if (!Array.isArray(items)) throw new TypeError("Expected a ScriptGraph port array.");
        for (const port of items) {
            if (!port || typeof port.topic_type !== "string" ||
                Boolean(port.topic) !== Boolean(port.topic_type) || (owner && port.topic)) {
                throw new TypeError("Only script boundary ports can advertise a ROS topic and type.");
            }
            const item = {
                ...port, role: port.role ?? "", component: owner,
                interface_type: port.interface_type ?? "",
                interface_variant: port.interface_variant ?? "",
            };
            validateInterface(item);
            if (typeof item.interface_type !== "string" || typeof item.interface_variant !== "string" ||
                (item.interface_variant && !item.interface_type) ||
                (item.interface_type && (item.topic || item.horizon_length ||
                    item.layout.value_count || item.layout.fields.length))) {
                throw new TypeError("Invalid ScriptGraph capability port.");
            }
            if (ports.has(item.id)) throw new TypeError(`Duplicate RPP port ID: ${item.id}`);
            ports.set(item.id, item);
        }
    }
    indexPorts(layout.ports);
    for (const component of components.values()) {
        if (typeof component.slot !== "string") throw new TypeError("Expected a ScriptGraph component slot.");
        indexPorts(component.ports, component.id);
    }
    for (const binding of layout.bindings) {
        if (!binding || typeof binding.scope_component !== "string" ||
            (binding.scope_component && !components.has(binding.scope_component)) ||
            !Array.isArray(binding.fields)) {
            throw new TypeError("Invalid ScriptGraph binding scope or fields.");
        }
        const from = ports.get(binding.from_port), to = ports.get(binding.to_port);
        const scope = binding.scope_component;
        const inScope = port => port.component === scope ||
            components.get(port.component)?.parent_id === scope;
        if (!from || !to || !inScope(from) || !inScope(to)) {
            throw new TypeError("ScriptGraph binding references a port outside its scope.");
        }
        if ((from.interface_type || to.interface_type) &&
            (from.interface_type !== to.interface_type || binding.fields.length)) {
            throw new TypeError("Capability bindings require matching interface types and no field mappings.");
        }
        for (const field of binding.fields) {
            if (!field || !Number.isInteger(field.from_field) || !Number.isInteger(field.to_field) ||
                field.from_field < 0 || field.from_field >= from.layout.fields.length ||
                field.to_field < 0 || field.to_field >= to.layout.fields.length) {
                throw new TypeError("ScriptGraph binding references an unknown field index.");
            }
        }
    }
    return { graph: true, components, interfaces: [...ports.values()] };
}

export class LayoutGraphStore {
    constructor(topic) {
        this.topic = topic;
        this.sources = new Map();
        this.streams = new Map();
        this.revision = 0;
        this.error = "";
    }

    updateLayout(message, type) {
        try {
            if (!message || typeof message.source !== "string" || !message.source.trim()) {
                throw new TypeError("Expected an RPP snapshot with a source.");
            }
            const fingerprint = JSON.stringify(message, (_key, value) => {
                if (typeof value === "bigint") return value.toString();
                if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return Array.from(value);
                return value;
            });
            let entry = this.sources.get(message.source);
            const changed = entry?.fingerprint !== fingerprint;
            if (changed) {
                const layout = JSON.parse(fingerprint);
                const isGraph = type ? matchesRosType(type, GRAPH_TYPE) :
                    Object.hasOwn(layout, "ports") || Object.hasOwn(layout, "bindings");
                const parsed = isGraph ? parseScriptGraph(layout) : parseLegacyLayout(layout);
                entry = { layout, ...parsed, fingerprint, samples: new Map(), revision: ++this.revision };
                this.sources.set(message.source, entry);
                this.indexStreams();
            }
            this.error = "";
            return changed;
        } catch (error) {
            this.error = error.message;
            return false;
        }
    }

    indexStreams() {
        this.streams.clear();
        for (const entry of this.sources.values()) {
            for (const item of entry.interfaces) {
                if (!item.topic || !item.name) continue;
                const type = entry.graph ? liveMessageType(item.topic_type) : SAMPLE_TYPE;
                if (!type) continue;
                const key = liveStreamKey(item.topic, type);
                if (!this.streams.has(key)) this.streams.set(key, { topic: item.topic, type, channels: new Map() });
                const { channels } = this.streams.get(key);
                const channel = type === SAMPLE_TYPE ? item.name : "";
                if (!channels.has(channel)) channels.set(channel, []);
                channels.get(channel).push({ entry, item });
            }
        }
    }

    updateSample(topic, message, type = SAMPLE_TYPE) {
        const estimate = type === ESTIMATE_TYPE;
        const channel = estimate ? "" : message?.interface_name;
        const routes = this.streams.get(liveStreamKey(topic, type))?.channels.get(channel);
        const stamp = message?.stamp;
        const values = estimate ? message?.state : message?.values;
        if (!routes || !isNumericArray(values) || !stamp ||
            !Number.isInteger(stamp.sec) || !Number.isInteger(stamp.nanosec) || stamp.nanosec < 0 || stamp.nanosec >= 1e9) {
            return false;
        }
        const matching = routes.filter(({ entry, item }) => {
            if (item.layout.value_count !== values.length) return false;
            if (!estimate) return true;
            if (message.layout_revision == null || String(message.layout_revision) !== String(entry.layout.revision) ||
                !isNumericArray(message.covariance)) return false;
            // Each quaternion stores four values and contributes three tangent coordinates.
            const tangentWidth = values.length - item.layout.fields.filter(field =>
                field.coordinate_kind === QUATERNION_COORDINATE).length;
            return message.covariance.length === tangentWidth * tangentWidth;
        });
        if (!matching.length) return false;
        const numericValue = value => Number.isFinite(value) ? value : null;
        const sample = {
            values: Array.from(values, numericValue),
            stamp_ns: (BigInt(stamp.sec) * 1000000000n + BigInt(stamp.nanosec)).toString(),
            received_at: Date.now() / 1000,
        };
        if (estimate) {
            const width = Math.sqrt(message.covariance.length);
            sample.covariance_diagonal = Array.from({ length: width }, (_, index) =>
                numericValue(message.covariance[index * (width + 1)]));
        }
        // One ROS stream can be advertised by several interfaces which read or write it.
        for (const { entry, item } of matching) entry.samples.set(item.id, sample);
        return true;
    }

    snapshot(staleAfter, sampleTopics) {
        return {
            topic: this.topic, revision: this.revision, sources: this.sources,
            sample_topics: sampleTopics, stale_after: staleAfter, error: this.error,
        };
    }
}
