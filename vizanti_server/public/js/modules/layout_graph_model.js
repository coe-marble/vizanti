// Latest raw ControlLayout/NumericSample messages, isolated by configured layout topic.
function emptySamples() {
    return { state: Object.create(null), command: Object.create(null) };
}

function validateNumericLayout(layout) {
    if (!layout || !Number.isInteger(layout.value_count) || layout.value_count < 0 || !Array.isArray(layout.fields)) {
        throw new TypeError("Expected a NumericLayout with fields and value_count.");
    }
    for (const field of layout.fields) {
        if (typeof field.name !== "string" || !Number.isInteger(field.offset) || field.offset < 0 ||
            !Number.isInteger(field.width) || field.width < 1 || field.offset + field.width > layout.value_count) {
            throw new TypeError("A field's name, offset, or width is invalid.");
        }
    }
}

export function parseLayoutTopics(text) {
    const topics = [...new Set(text.split(/[\s,]+/).filter(Boolean))];
    for (const topic of topics) {
        if (!/^\/[A-Za-z_][A-Za-z0-9_]*(?:\/[A-Za-z_][A-Za-z0-9_]*)*$/.test(topic)) {
            throw new TypeError(`Enter a fully qualified ROS layout topic: ${topic}`);
        }
    }
    return topics;
}

export class LayoutGraphStore {
    constructor(topics) {
        this.topics = new Map(topics.map(topic => [topic, {
            layout: null, revision: 0, received_at: null, publishers: 0,
            samples: emptySamples(), error: "", transport_error: "", fingerprint: "",
        }]));
    }

    updateLayout(topic, message) {
        const entry = this.topics.get(topic);
        if (!entry) return false;
        try {
            for (const role of ["state", "command", "controllers", "goals"]) {
                if (!message || !Array.isArray(message[role])) throw new TypeError("Expected a ControlLayout message.");
                for (const item of message[role]) {
                    if (typeof item.name !== "string") throw new TypeError("An interface needs a name.");
                    if (role === "controllers") {
                        for (const group of ["state", "reference", "control"]) validateNumericLayout(item[group]);
                    } else {
                        validateNumericLayout(item.layout);
                    }
                }
            }
            const fingerprint = JSON.stringify(message, (_key, value) => {
                if (typeof value === "bigint") return value.toString();
                if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return Array.from(value);
                return value;
            });
            if (fingerprint !== entry.fingerprint) {
                entry.layout = JSON.parse(fingerprint);
                entry.fingerprint = fingerprint;
                entry.revision += 1;
                // Reordered fields must never inherit values decoded with old offsets.
                entry.samples = emptySamples();
            }
            entry.received_at = Date.now() / 1000;
            entry.error = "";
            return true;
        } catch (error) {
            entry.error = error.message;
            return false;
        }
    }

    updateSample(topic, role, message) {
        const entry = this.topics.get(topic);
        if (!entry || !entry.layout || !message) return false;
        const sample = entry.layout[role].find(item => item.name === message.interface_name);
        const values = message.values;
        const numericArray = Array.isArray(values) || (ArrayBuffer.isView(values) && !(values instanceof DataView));
        if (!sample || !numericArray || values.length !== sample.layout.value_count) return false;
        const stamp = message.stamp;
        if (!stamp || !Number.isInteger(stamp.sec) || !Number.isInteger(stamp.nanosec) || stamp.nanosec < 0 || stamp.nanosec >= 1e9) return false;
        // Use acquisition time for display, but keep the latest arrival after a ROS clock reset.
        entry.samples[role][message.interface_name] = {
            values: Array.from(values, value => typeof value === "number" && Number.isFinite(value) ? value : null),
            stamp_ns: (BigInt(stamp.sec) * 1000000000n + BigInt(stamp.nanosec)).toString(),
            received_at: Date.now() / 1000,
        };
        return true;
    }

    snapshot(staleAfter) {
        return { now: Date.now() / 1000, stale_after: staleAfter, topics: Object.fromEntries(this.topics) };
    }
}
