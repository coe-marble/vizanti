import { LayoutGraphStore } from "./layout_graph_model.js";

// rosbridge multiplexes subscriptions to the same topic on one connection.
// Replay the latest layout per source when another widget joins that stream.
const streams = new Map();

export function subscribeToLayouts(endpointService, configuration, onLayout) {
    const { topic, nativeMessageType } = configuration.endpoint;
    const key = JSON.stringify([configuration.adapterId, topic, nativeMessageType]);
    let stream = streams.get(key);
    if (!stream) {
        const cache = new LayoutGraphStore(topic);
        const listeners = new Set([onLayout]);
        const subscription = endpointService.subscribeRaw(configuration, message => {
            cache.updateLayout(message, nativeMessageType);
            for (const listener of listeners) listener(message);
        }, { replayRetained: true });
        stream = { cache, listeners, subscription };
        streams.set(key, stream);
    } else {
        stream.listeners.add(onLayout);
        for (const { layout } of stream.cache.sources.values()) onLayout(layout);
    }
    return {
        unsubscribe() {
            if (!stream.listeners.delete(onLayout) || stream.listeners.size) return;
            streams.delete(key);
            stream.subscription.unsubscribe();
        },
    };
}
