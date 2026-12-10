import { INPUT, OUTPUT, SAMPLE_TYPE } from "./layout_graph_model.js";

function fieldSignature(field, source) {
    const namespace = source.slice(0, source.lastIndexOf("/") + 1).replace(/^\//, "");
    const frame = value => value && !value.includes("/") ? namespace + value : value;
    return JSON.stringify([field.name, field.coordinate_kind, field.quantity, field.width,
        field.resource, frame(field.frame_id), frame(field.child_frame_id)]);
}

function matchingFields(from, to, requireSameOffset = false) {
    const input = new Map(to.item.layout.fields.map(field => [fieldSignature(field, to.node.source), field]));
    return from.item.layout.fields.flatMap(field => {
        const match = input.get(fieldSignature(field, from.node.source));
        return match && (!requireSameOffset || field.offset === match.offset) ? [{ from: field, to: match }] : [];
    });
}

function compatibilityKind(from, to) {
    if (from.node === to.node) return "";
    const a = from.item, b = to.item;
    if (!a.component && a.direction === INPUT && a.role === "state" &&
        b.component && b.direction === INPUT && b.role === "state") return "Compatible state";
    if (a.role === "goal" && b.role === "reference" && b.direction === INPUT) return "Compatible goal and reference";
    if (a.component && a.direction === OUTPUT && !b.component && b.direction === OUTPUT && a.role === b.role) {
        return "Compatible outputs";
    }
    return "";
}

function connectScopedSignals(scriptPorts, links, conflicts) {
    const scopes = new Map();
    for (const port of scriptPorts) {
        const { item, node } = port;
        // An advertised ROS port is routed through its topic, not through
        // a second local connection inferred from its field names.
        if (!node.component || item.topic || ![INPUT, OUTPUT].includes(item.direction)) continue;
        const scope = node.component.parent_id;
        if (!scopes.has(scope)) scopes.set(scope, new Map());
        const signals = scopes.get(scope);
        for (const field of item.layout.fields) {
            if (!field.name) continue;
            if (!signals.has(field.name)) signals.set(field.name, { outputs: [], inputs: [] });
            const signal = signals.get(field.name);
            (item.direction === OUTPUT ? signal.outputs : signal.inputs).push({ port, field });
        }
    }

    for (const [scope, signals] of scopes) for (const [name, { outputs, inputs }] of signals) {
        if (!outputs.length) continue;
        // An estimator's state describes an estimate. A measurement is an
        // observation, even if it uses the same field name and coordinates.
        const readers = inputs.filter(({ port: input }) => outputs.some(({ port: output }) =>
            output.node !== input.node && (input.item.role !== "measurement" || output.item.role === "measurement")));
        if (outputs.length > 1) {
            conflicts.push({ scope, name, outputs, inputs: readers, source: outputs[0].port.node.source });
            continue;
        }
        const { port: output, field: from } = outputs[0];
        for (const { port: input, field: to } of readers) {
            links.push({
                from: output.node, to: input.node, output, input, pairs: [{ from, to }],
                kind: "signal", label: "Scoped signal",
            });
        }
    }
}

export function buildLayoutTopology(sources) {
    const nodes = [], links = [], ports = new Map(), topics = new Map(), components = new Map(), conflicts = [];
    for (const [source, record] of [...sources].sort(([a], [b]) => a.localeCompare(b))) {
        const groups = new Map(), scriptPorts = [], componentNodes = new Map();
        ports.set(source, new Map());
        components.set(source, componentNodes);
        const script = record.graph || record.components.size
            ? { source, record, title: source, script: true, ports: [], column: 0 } : null;
        if (script) nodes.push(script);
        for (const component of record.components.values()) {
            const node = {
                source, record, title: component.name || component.id, plugin: component.plugin,
                component, key: JSON.stringify([source, component.id]), ports: [], children: [], column: 1,
            };
            componentNodes.set(component.id, node);
            nodes.push(node);
        }
        for (const node of componentNodes.values()) {
            node.parent = componentNodes.get(node.component.parent_id) || script;
            node.parent.children?.push(node);
        }
        for (const item of record.interfaces) {
            const direction = item.direction === INPUT ? "Script inputs" : item.direction === OUTPUT ? "Script outputs" : "Script interfaces";
            const key = item.component ? `component:${item.component}` : direction;
            let node = componentNodes.get(item.component) || groups.get(key);
            if (!node) {
                node = {
                    source, record, title: item.component || direction, ports: [],
                    column: !item.component && item.direction === OUTPUT ? 3 : 1,
                };
                if (script) node.parent = script;
                groups.set(key, node);
                nodes.push(node);
            }
            if (!node.plugin && typeof item.plugin === "string" && item.plugin) node.plugin = item.plugin;
            const port = { node, item };
            node.ports.push(port);
            scriptPorts.push(port);
            ports.get(source).set(item.id, port);
            if (!item.topic || ![INPUT, OUTPUT].includes(item.direction)) continue;
            const topicType = item.topic_type?.replace(/^([^/]+)\/([^/]+)$/, "$1/msg/$2") || "";
            const topicKey = JSON.stringify([item.topic, topicType]);
            let topic = topics.get(topicKey);
            if (!topic) {
                topic = { topic: item.topic, topicType, topicKey, title: item.topic, channels: new Map(), column: 0 };
                topics.set(topicKey, topic);
                nodes.push(topic);
            }
            const name = !topicType || topicType === SAMPLE_TYPE ? item.name : "";
            if (!topic.channels.has(name)) topic.channels.set(name, { ports: [] });
            const channel = topic.channels.get(name);
            channel.ports.push(port);
            port.channel = channel;
            const input = item.direction === INPUT;
            links.push({
                from: input ? topic : node, to: input ? node : topic, port, channel,
                kind: "ros", label: input ? "ROS subscription" : "ROS publication",
            });
        }
        if (record.graph) {
            const index = ports.get(source);
            for (const binding of record.layout.bindings) {
                const output = index.get(binding.from_port), input = index.get(binding.to_port);
                const pairs = binding.fields.map(({ from_field, to_field }) => ({
                    from: output.item.layout.fields[from_field], to: input.item.layout.fields[to_field],
                }));
                const capability = output.item.interface_type;
                const label = capability
                    ? [capability, output.item.interface_variant || input.item.interface_variant].filter(Boolean).join(" · ")
                    : "Binding";
                links.push({ from: output.node, to: input.node, output, input, pairs,
                    scope: binding.scope_component, source, kind: capability ? "capability" : "signal", label });
            }
        } else if (componentNodes.size) {
            connectScopedSignals(scriptPorts, links, conflicts);
        } else {
            for (const from of scriptPorts) for (const to of scriptPorts) {
                const label = compatibilityKind(from, to);
                if (!label) continue;
                const pairs = matchingFields(from, to);
                if (pairs.length) links.push({ from: from.node, to: to.node, output: from, input: to,
                    pairs, kind: "compatible", label });
            }
        }
    }
    return { nodes, links, ports, components, conflicts };
}

export function visibleLayoutNodes(topology, source, expanded) {
    const nodes = new Set(topology.nodes.filter(node => {
        if (node.topic || (source && source !== node.source)) return false;
        for (let parent = node.parent; parent; parent = parent.parent) {
            if (parent.component && !expanded.has(parent.key)) return false;
        }
        return true;
    }));
    const links = layoutLinksForView(topology, nodes, source);
    for (const { from, to } of links) {
        if (from.topic) nodes.add(from);
        if (to.topic) nodes.add(to);
    }
    return { nodes: topology.nodes.filter(node => nodes.has(node)), links };
}

export function layoutLinksForView(topology, nodes, source, scope) {
    return topology.links.filter(link => {
        if (link.scope !== undefined) {
            return link.scope === (scope?.component.id || "") && (!source || link.source === source);
        }
        return (link.from.topic || nodes.has(link.from)) && (link.to.topic || nodes.has(link.to));
    });
}

export function positionLayoutNodes(nodes, links) {
    const outgoing = new Map(nodes.map(node => [node, new Set()]));
    const incoming = new Map(nodes.map(node => [node, 0]));
    for (const { from, to } of links) {
        if (outgoing.get(from).has(to)) continue;
        outgoing.get(from).add(to);
        incoming.set(to, incoming.get(to) + 1);
    }
    const columns = new Map(nodes.map(node => [node, node.column]));
    const queue = nodes.filter(node => incoming.get(node) === 0);
    for (const from of queue) {
        for (const to of outgoing.get(from)) {
            columns.set(to, Math.max(columns.get(to), columns.get(from) + 1));
            incoming.set(to, incoming.get(to) - 1);
            if (incoming.get(to) === 0) queue.push(to);
        }
    }
    // Cycles keep their role-based columns and still show all of their arrows.
    const used = [...new Set(columns.values())].sort((a, b) => a - b);
    return new Map(nodes.map(node => [node, used.indexOf(columns.get(node))]));
}

export function layoutGraphCards(cards, links, aspect) {
    if (!cards.length) return;
    const columnPitch = Math.max(...cards.map(card => card.width)) + 92;
    const rowPitch = Math.max(...cards.map(card => card.height)) + 42;
    const ratio = Math.max(0.75, Math.min(1.65, aspect || 1.3));
    const columns = Math.min(cards.length, Math.max(2, Math.ceil(Math.sqrt(cards.length * ratio * rowPitch / columnPitch))));
    const rows = Math.ceil(cards.length / columns);
    const rank = positionLayoutNodes(cards.map(card => card.node), links);
    const ordered = [...cards].sort((a, b) => rank.get(a.node) - rank.get(b.node));
    const positions = Array.from({ length: columns * rows }, (_, index) => ({
        x: index % columns, y: Math.floor(index / columns),
    }));
    const cells = positions.map((_, index) => ordered[index]?.node);
    const slots = new Map(ordered.map((card, index) => [card.node, index]));
    const neighborhood = new Map(cards.map(card => [card.node, []]));
    for (const link of links) {
        if (link.from === link.to) continue;
        neighborhood.get(link.from).push(link);
        neighborhood.get(link.to).push(link);
    }

    function cost(edges) {
        let total = 0;
        for (const { from, to } of edges) {
            const start = positions[slots.get(from)], end = positions[slots.get(to)];
            const dx = end.x - start.x, dy = Math.abs(end.y - start.y);
            // Prefer a forward flow, while leaving room for vertical paths.
            total += Math.abs(dx) + 0.65 * dy + (dx < 0 ? 1.6 : dx === 0 ? 0.55 : 0);
        }
        return total;
    }

    function swap(a, b) {
        const first = cells[a], second = cells[b];
        cells[a] = second;
        cells[b] = first;
        if (first) slots.set(first, b);
        if (second) slots.set(second, a);
    }

    // Improve the arrangement in a bounded number of passes. Empty cells
    // are candidates too, so a connection can leave breathing room.
    const maxDistance = cards.length > 50 ? 3 : Infinity;
    for (let pass = 0; pass < 5; pass += 1) {
        let moved = false;
        for (let a = 0; a < cells.length; a += 1) {
            const end = cards.length > 50 ? Math.min(cells.length, a + 3 * columns + 4) : cells.length;
            for (let b = a + 1; b < end; b += 1) {
                if (Math.abs(positions[a].x - positions[b].x) + Math.abs(positions[a].y - positions[b].y) > maxDistance) continue;
                const edges = new Set([...(neighborhood.get(cells[a]) || []), ...(neighborhood.get(cells[b]) || [])]);
                if (!edges.size) continue;
                const before = cost(edges);
                swap(a, b);
                if (cost(edges) < before - 0.01) moved = true;
                else swap(a, b);
            }
        }
        if (!moved) break;
    }

    const usedColumns = [...new Set([...slots.values()].map(index => positions[index].x))].sort((a, b) => a - b);
    for (const card of cards) {
        const spot = positions[slots.get(card.node)];
        card.column = usedColumns.indexOf(spot.x);
        card.x = 24 + card.column * columnPitch;
        card.y = 24 + spot.y * rowPitch;
    }
}

const slotLabels = new Map([
    ["signal_source", "Signal sources"],
    ["state_provider", "State provider"],
    ["estimator", "Estimator"],
    ["reference", "Reference generators"],
    ["controller", "Controllers"],
    ["allocator", "Allocators"],
    ["mission_monitor", "Mission monitors"],
    ["signal_sink", "Signal sinks"],
]);

function componentSlot(component) {
    if (!component) return "";
    if (component.slot) return component.slot;
    // Older RPP publishers build IDs as [parent/]slot/name. Only use
    // that fallback when both the parent and instance name match.
    const prefix = component.parent_id ? `${component.parent_id}/` : "";
    if (!component.id.startsWith(prefix)) return "";
    const parts = component.id.slice(prefix.length).split("/");
    return parts.length === 2 && parts[1] === component.name ? parts[0] : "";
}

function slotColumns(cards) {
    const groups = new Map();
    for (const card of cards) {
        const slot = componentSlot(card.node.component);
        if (!groups.has(slot)) groups.set(slot, []);
        groups.get(slot).push(card);
    }
    const order = new Map([...slotLabels.keys()].map((slot, index) => [slot, index]));
    return [...groups].sort(([a], [b]) =>
        (order.get(a) ?? order.size) - (order.get(b) ?? order.size) || a.localeCompare(b),
    ).map(([slot, cards]) => ({
        title: slotLabels.get(slot) || (slot ? slot.replaceAll("_", " ") : "Components"),
        slot, cards,
    }));
}

export function layoutScriptOverview(cards, links, sources) {
    const groups = new Map(sources.map(source => [source, {
        source, column: 0, inputs: [], components: [], outputs: [],
    }]));
    const shared = [];
    const topicLinks = new Map();
    const flow = new Map();

    function stream(topic, channel) {
        if (!flow.has(topic)) flow.set(topic, new Map());
        const channels = flow.get(topic);
        if (!channels.has(channel)) channels.set(channel, { publishers: new Set(), subscribers: new Set() });
        return channels.get(channel);
    }

    for (const link of links) {
        const topic = link.from.topic ? link.from : link.to.topic ? link.to : null;
        if (!topic) continue;
        if (!topicLinks.has(topic)) topicLinks.set(topic, new Set());
        topicLinks.get(topic).add(link.port.node.source);
        const channel = stream(topic, link.channel);
        (link.from === topic ? channel.subscribers : channel.publishers).add(link.port.node.source);
    }

    const orderLinks = [];
    for (const channels of flow.values()) for (const { publishers, subscribers } of channels.values()) {
        for (const publisher of publishers) for (const subscriber of subscribers) {
            if (publisher !== subscriber) orderLinks.push({ from: groups.get(publisher), to: groups.get(subscriber) });
        }
    }
    const ordered = [...groups.values()];
    const ranks = positionLayoutNodes(ordered, orderLinks);
    ordered.sort((a, b) => ranks.get(a) - ranks.get(b) || a.source.localeCompare(b.source));

    for (const card of cards) {
        const { node } = card;
        if (node.topic) {
            const owners = [...topicLinks.get(node)];
            if (owners.length > 1) {
                shared.push({ card, owners });
            } else {
                const direction = [...flow.get(node).values()].some(channel => channel.publishers.size) ? "outputs" : "inputs";
                groups.get(owners[0])[direction].push(card);
            }
            continue;
        }
        const group = groups.get(node.source);
        if (node.ports.length && node.ports.every(({ item }) => !item.component && item.direction === INPUT)) {
            group.inputs.push(card);
        } else if (node.ports.length && node.ports.every(({ item }) => !item.component && item.direction === OUTPUT)) {
            group.outputs.unshift(card);
        } else {
            group.components.push(card);
        }
    }

    const cardWidth = Math.max(220, ...cards.map(card => card.width));
    const pitch = cardWidth + 64;
    for (const group of ordered) {
        group.columns = slotColumns(group.components);
        if (group.inputs.length) group.columns.unshift({ title: "Inputs", cards: group.inputs });
        if (group.outputs.length) group.columns.push({ title: "Outputs", cards: group.outputs });
    }
    const columnCount = Math.max(1, ...ordered.map(group => group.columns.length));
    const rowGap = 18, border = 22;
    const bands = [];
    let top = 24;
    function put(card, column, y) {
        card.column = column;
        card.x = 24 + column * pitch;
        card.y = y;
    }

    const assigned = new Set();
    for (const group of ordered) {
        const start = top + 72;
        const columns = group.columns.map((column, index) => ({
            ...column, x: 24 + index * pitch,
        }));
        let bottom = start;
        columns.forEach(({ cards }, column) => {
            let y = start;
            for (const card of cards) {
                put(card, column, y);
                y += card.height + rowGap;
            }
            bottom = Math.max(bottom, y);
        });
        bands.push({
            source: group.source, x: 24 - border, y: top,
            width: (Math.max(1, columns.length) - 1) * pitch + cardWidth + border + 44,
            height: bottom + 6 - top, columns, cardWidth,
        });
        top = bottom + 60;

        // Shared topics live in a neutral corridor after their first script.
        const bridging = shared.filter(entry => !assigned.has(entry) && entry.owners.includes(group.source));
        for (let index = 0; index < bridging.length; index += columnCount) {
            const row = bridging.slice(index, index + columnCount);
            const first = Math.floor((columnCount - row.length) / 2);
            row.forEach((entry, offset) => {
                put(entry.card, first + offset, top);
                assigned.add(entry);
            });
            top += Math.max(...row.map(entry => entry.card.height)) + rowGap;
        }
        if (bridging.length) top += 30;
    }

    const occupied = [...new Set(cards.map(card => card.column))].sort((a, b) => a - b);
    // The router indexes occupied lanes; keep the actual spacing drawn above.
    for (const card of cards) card.column = occupied.indexOf(card.column);
    return bands;
}

const edgeClearance = 12;

function horizontalLane(columns, preferredY) {
    const blocked = columns.flatMap(column => column.cards.map(card => [
        card.y - edgeClearance, card.y + card.height + edgeClearance,
    ])).sort(([a], [b]) => a - b);
    const merged = [];
    for (const [top, bottom] of blocked) {
        const previous = merged.at(-1);
        if (previous && top <= previous[1]) previous[1] = Math.max(previous[1], bottom);
        else merged.push([top, bottom]);
    }
    const obstruction = merged.find(([top, bottom]) => top < preferredY && preferredY < bottom);
    if (!obstruction) return preferredY;
    const [top, bottom] = obstruction;
    return preferredY - top <= bottom - preferredY ? top : bottom;
}

export function routeLayoutEdges(cards, edges) {
    const columns = [];
    for (const card of cards) {
        columns[card.column] ??= { left: card.x, right: card.x, cards: [] };
        const column = columns[card.column];
        column.cards.push(card);
        column.right = Math.max(column.right, card.x + card.width);
    }

    const gutters = new Map();
    const laneSpacing = 10;

    function reserveLane(index, direction, startY, endY) {
        const key = direction > 0 ? index : index - 1;
        if (!gutters.has(key)) {
            const left = columns[key]?.right ?? columns[key + 1].left - 64;
            const right = columns[key + 1]?.left ?? left + 64;
            gutters.set(key, { key, left, right, tracks: [] });
        }
        const gutter = gutters.get(key);
        if (startY === endY) return { gutter, track: -1 };

        const low = Math.min(startY, endY) - 6, high = Math.max(startY, endY) + 6;
        let track = gutter.tracks.findIndex(ranges => ranges.every(([a, b]) => high <= a || low >= b));
        if (track < 0) {
            track = gutter.tracks.length;
            gutter.tracks.push([]);
        }
        gutter.tracks[track].push([low, high]);
        return { gutter, track };
    }

    function gutterWidth(gutter) {
        const required = 2 * edgeClearance + Math.max(0, gutter.tracks.length - 1) * laneSpacing;
        return Math.max(gutter.right - gutter.left, required);
    }

    function laneX({ gutter, track }, columnOffsets) {
        const left = gutter.left + (columnOffsets[gutter.key] ?? 0);
        const middle = left + gutterWidth(gutter) / 2;
        return track < 0 ? middle : middle + (track - (gutter.tracks.length - 1) / 2) * laneSpacing;
    }

    const plans = edges.map(({ from, to, startY, endY }) => {
        const direction = from.column <= to.column ? 1 : -1;
        if (Math.abs(from.column - to.column) <= 1) {
            return { direction, startLane: reserveLane(from.column, direction, startY, endY) };
        }

        const first = Math.min(from.column, to.column);
        const last = Math.max(from.column, to.column);
        const crossingY = horizontalLane(columns.slice(first + 1, last), (startY + endY) / 2);
        const startLane = reserveLane(from.column, direction, startY, crossingY);
        const endLane = reserveLane(to.column, -direction, crossingY, endY);
        return { direction, startLane, endLane, crossingY };
    });

    // Reserve room for the tracks before positioning cards and drawing paths.
    const columnOffsets = [];
    let offset = 0;
    for (let column = 0; column < columns.length; column++) {
        const gutter = gutters.get(column - 1);
        if (gutter) offset += gutterWidth(gutter) - (gutter.right - gutter.left);
        columnOffsets.push(offset);
    }
    for (const card of cards) card.x += columnOffsets[card.column];

    const paths = edges.map(({ from, to, startY, endY }, index) => {
        const { direction, startLane, endLane, crossingY } = plans[index];
        const startX = from.x + (direction > 0 ? from.width : 0);
        const endX = to.x + (from.column === to.column || direction < 0 ? to.width : 0);
        const firstLaneX = laneX(startLane, columnOffsets);
        if (!endLane) return [[startX, startY], [firstLaneX, startY], [firstLaneX, endY], [endX, endY]];
        const lastLaneX = laneX(endLane, columnOffsets);
        return [[startX, startY], [firstLaneX, startY], [firstLaneX, crossingY],
            [lastLaneX, crossingY], [lastLaneX, endY], [endX, endY]];
    });
    return { paths, columnOffsets };
}

export function traceLayoutPort(topology, source, id, field) {
    const port = topology.ports.get(source)?.get(id);
    if (!port) return { links: [], peers: [], conflicts: [] };
    const links = [], peers = [];
    for (const link of topology.links) {
        if (link.port === port) {
            links.push(link);
        } else if (link.port && port.channel && link.channel === port.channel && port.item.direction !== link.port.item.direction) {
            const pairs = matchingFields(port, link.port, true).filter(pair => !field || pair.from === field);
            if (pairs.length) {
                links.push(link);
                peers.push({ port: link.port, label: "Shared ROS stream", pairs });
            }
        } else if (link.pairs && (link.output === port || link.input === port)) {
            const outbound = link.output === port;
            const pairs = outbound ? link.pairs : link.pairs.map(pair => ({ from: pair.to, to: pair.from }));
            const matched = pairs.filter(pair => !field || pair.from === field);
            if (matched.length || (!field && !link.pairs.length && link.scope !== undefined)) {
                links.push(link);
                peers.push({ port: outbound ? link.input : link.output, label: link.label, pairs: matched,
                    direction: link.scope === undefined ? undefined : outbound ? "To" : "From" });
            }
        }
    }
    const conflicts = topology.conflicts.filter(conflict =>
        [...conflict.outputs, ...conflict.inputs].some(entry =>
            entry.port === port && (!field || entry.field === field)));
    return { links, peers, conflicts };
}
