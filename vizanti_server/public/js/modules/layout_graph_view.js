import { ESTIMATE_TYPE, INPUT, OUTPUT, SAMPLE_TYPE, liveMessageType, liveStreamKey } from "./layout_graph_model.js";
import { buildLayoutTopology, layoutGraphCards, layoutLinksForView, layoutScriptOverview, routeLayoutEdges, traceLayoutPort } from "./layout_graph_topology.js";

let graphId = 0;
const SVG = "http://www.w3.org/2000/svg";
const directionLabel = { [INPUT]: "Input", [OUTPUT]: "Output" };
const sourceColors = ["#9ec2ff", "#94dfba", "#f0c07b", "#d0a8f3", "#7edfe3", "#f2a6a7"];

function element(tag, className = "", text = "") {
    const item = document.createElement(tag);
    item.className = className;
    item.textContent = text;
    return item;
}

function svgElement(tag, attributes = {}) {
    const item = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) item.setAttribute(name, value);
    return item;
}

function valuesFor(sample, field) {
    return sample.values.slice(field.offset, field.offset + field.width);
}

function formatSampleValues(values) {
    return values.map(value => value === null ? "invalid" : Number(value.toPrecision(5))).join(", ");
}

function latestChannelSample(ports) {
    let port = ports.find(({ item }) => item.direction === OUTPUT) || ports[0];
    let sample = port.node.record.samples.get(port.item.id);
    for (const candidate of ports) {
        const received = candidate.node.record.samples.get(candidate.item.id);
        if (received && (!sample || received.received_at > sample.received_at)) {
            port = candidate;
            sample = received;
        }
    }
    return { port, sample };
}

function sampleAge(sample) {
    return Math.max(0, Date.now() / 1000 - sample.received_at);
}

function configureViewport(svg, scene, fit, zoomIn, zoomOut) {
    let scale = 1, dx = 0, dy = 0, drag = null;
    let minimumScale = 0.25;
    let keepFitted = true;

    function transform() {
        scene.setAttribute("transform", `translate(${dx} ${dy}) scale(${scale})`);
    }

    function resizeViewport() {
        const { clientWidth: width, clientHeight: height } = svg;
        if (!width || !height) return;
        svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        if (!keepFitted) return;
        const bounds = scene.getBBox();
        const padding = Math.min(20, width / 4, height / 4);
        scale = Math.min(1, (width - 2 * padding) / bounds.width, (height - 2 * padding) / bounds.height);
        minimumScale = Math.min(0.25, scale);
        dx = (width - bounds.width * scale) / 2 - bounds.x * scale;
        dy = (height - bounds.height * scale) / 2 - bounds.y * scale;
        transform();
    }

    function point(event) {
        const p = svg.createSVGPoint();
        p.x = event.clientX;
        p.y = event.clientY;
        return p.matrixTransform(svg.getScreenCTM().inverse());
    }

    function zoomAt(p, factor) {
        keepFitted = false;
        const next = Math.min(8, Math.max(minimumScale, scale * factor));
        dx = p.x - (p.x - dx) * next / scale;
        dy = p.y - (p.y - dy) * next / scale;
        scale = next;
        transform();
    }

    svg.addEventListener("wheel", event => {
        event.preventDefault();
        zoomAt(point(event), Math.exp(-event.deltaY * 0.0015));
    }, { passive: false });
    const center = () => ({ x: svg.clientWidth / 2, y: svg.clientHeight / 2 });
    zoomIn.onclick = () => zoomAt(center(), 1.4);
    zoomOut.onclick = () => zoomAt(center(), 1 / 1.4);
    svg.addEventListener("pointerdown", event => {
        if (event.button !== 0 || !event.isPrimary || event.target.closest("button")) return;
        drag = point(event);
        svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener("pointermove", event => {
        if (!drag || !svg.hasPointerCapture(event.pointerId)) return;
        keepFitted = false;
        const p = point(event);
        dx += p.x - drag.x;
        dy += p.y - drag.y;
        drag = p;
        transform();
    });
    svg.addEventListener("lostpointercapture", () => { drag = null; });
    fit.onclick = () => {
        keepFitted = true;
        resizeViewport();
    };
    const observer = new ResizeObserver(resizeViewport);
    observer.observe(svg);
    resizeViewport();
    return {
        disconnect: () => observer.disconnect(),
        focus(box) {
            const { clientWidth: width, clientHeight: height } = svg;
            if (width <= 32 || height <= 32 || !box) return;
            keepFitted = false;
            const margin = Math.min(64, width / 4, height / 4);
            scale = Math.min(1.2, (width - margin) / box.width, (height - margin) / box.height);
            dx = width / 2 - (box.x + box.width / 2) * scale;
            dy = height / 2 - (box.y + box.height / 2) * scale;
            transform();
        },
    };
}

export function createLayoutGraph(root) {
    root.classList.add("layout-inspector-graph");
    root.innerHTML = `
      <header class="layout-graph-toolbar">
        <select class="layout-graph-source" aria-label="Layout source"></select>
        <div class="layout-graph-search-group">
          <input class="layout-graph-search" type="search" placeholder="Find a component or field" aria-label="Search layout">
          <select class="layout-graph-matches" aria-label="Search results" hidden></select>
        </div>
        <div class="layout-graph-tools">
          <button class="layout-graph-zoom-out" type="button" aria-label="Zoom out" disabled>−</button>
          <button class="layout-graph-zoom-in" type="button" aria-label="Zoom in" disabled>+</button>
          <button class="layout-graph-fit" type="button" disabled>Fit</button>
          <button class="layout-graph-diagnostics-toggle" type="button" aria-pressed="false" hidden>Conflicts</button>
          <button class="layout-graph-inspector-toggle" type="button" aria-pressed="false">Details</button>
        </div>
      </header>
      <nav class="layout-graph-breadcrumbs" aria-label="Graph location" hidden></nav>
      <main>
        <div class="layout-graph-content">
          <div class="layout-graph-scene"></div>
          <div class="layout-graph-key">
            <span class="layout-graph-ros-key">ROS topic</span>
            <span class="layout-graph-signal-key" hidden>Scoped signal</span>
            <span class="layout-graph-capability-key" hidden>Capability</span>
            <span class="layout-graph-compatibility-key" hidden>Compatible fields</span>
          </div>
        </div>
        <aside class="layout-graph-inspector" hidden>
          <div class="layout-graph-inspection">
            <h2 class="layout-graph-detail-title">Details</h2>
            <p class="layout-graph-detail-hint"></p>
            <p class="layout-graph-sample" hidden></p>
            <div class="layout-graph-fields"></div>
            <div class="layout-graph-connections"></div>
            <details class="layout-graph-metadata" hidden>
              <summary>Metadata</summary>
              <pre class="layout-graph-details"></pre>
            </details>
          </div>
          <div class="layout-graph-conflicts" hidden></div>
        </aside>
      </main>`;
    const sourceFilter = root.querySelector(".layout-graph-source");
    const search = root.querySelector(".layout-graph-search");
    const resultSelect = root.querySelector(".layout-graph-matches");
    const main = root.querySelector("main");
    const breadcrumbs = root.querySelector(".layout-graph-breadcrumbs");
    const fit = root.querySelector(".layout-graph-fit");
    const zoomIn = root.querySelector(".layout-graph-zoom-in");
    const zoomOut = root.querySelector(".layout-graph-zoom-out");
    const content = root.querySelector(".layout-graph-scene");
    const connections = root.querySelector(".layout-graph-connections");
    const inspector = root.querySelector(".layout-graph-inspector");
    const inspection = root.querySelector(".layout-graph-inspection");
    const inspectorToggle = root.querySelector(".layout-graph-inspector-toggle");
    const diagnosticsToggle = root.querySelector(".layout-graph-diagnostics-toggle");
    const inspectorTitle = root.querySelector(".layout-graph-detail-title");
    const detailHint = root.querySelector(".layout-graph-detail-hint");
    const sampleStatus = root.querySelector(".layout-graph-sample");
    const fieldList = root.querySelector(".layout-graph-fields");
    const metadata = root.querySelector(".layout-graph-metadata");
    const conflicts = root.querySelector(".layout-graph-conflicts");
    const rosKey = root.querySelector(".layout-graph-ros-key");
    const signalKey = root.querySelector(".layout-graph-signal-key");
    const capabilityKey = root.querySelector(".layout-graph-capability-key");
    const compatibilityKey = root.querySelector(".layout-graph-compatibility-key");
    const details = root.querySelector(".layout-graph-details");
    const markerId = `layout-graph-arrow-${++graphId}`;
    let latest, selected, viewport, waiting, topology;
    let colors = new Map();
    let foldedPorts = new Map();
    let cards = [], drawnLinks = [], fieldRows = [], searchResults = [];
    let inspectorMode = "";
    let activeScope = null;

    function scopeNode() {
        return activeScope && topology.components.get(activeScope.source)?.get(activeScope.id);
    }

    function setScope(node) {
        activeScope = node ? { source: node.source, id: node.component.id } : null;
    }

    function openScope(node) {
        setScope(node);
        selected = null;
        drawGraph();
        (breadcrumbs.querySelector("[aria-current]") || sourceFilter).focus({ preventScroll: true });
    }

    function showBreadcrumbs(scope) {
        breadcrumbs.replaceChildren();
        breadcrumbs.hidden = !scope;
        if (!scope) return;
        const path = [];
        for (let parent = scope; parent?.component; parent = parent.parent) path.unshift(parent);
        const home = element("button", "", "Overview");
        home.type = "button";
        home.addEventListener("click", () => openScope());
        breadcrumbs.append(home);
        for (const node of path) {
            const divider = element("span", "", "/");
            divider.setAttribute("aria-hidden", "true");
            breadcrumbs.append(divider);
            if (node === scope) {
                const current = element("span", "layout-graph-current-scope", node.title);
                current.setAttribute("aria-current", "location");
                current.tabIndex = -1;
                breadcrumbs.append(current);
                if (node.plugin) {
                    const plugin = element("span", "layout-graph-scope-plugin", node.plugin);
                    plugin.title = node.plugin;
                    breadcrumbs.append(plugin);
                }
            } else {
                const crumb = element("button", "", node.title);
                crumb.type = "button";
                crumb.addEventListener("click", () => openScope(node));
                breadcrumbs.append(crumb);
            }
        }
        const ports = element("button", "layout-graph-scope-ports", "Subsystem ports");
        ports.type = "button";
        ports.addEventListener("click", () => inspect(scope, undefined, undefined, false, false));
        breadcrumbs.append(ports);
    }

    function setInspector(mode) {
        inspectorMode = mode;
        inspector.hidden = !mode;
        main.classList.toggle("layout-graph-with-inspector", Boolean(mode));
        inspection.hidden = mode !== "details";
        conflicts.hidden = mode !== "conflicts";
        inspectorToggle.setAttribute("aria-pressed", String(mode === "details"));
        diagnosticsToggle.setAttribute("aria-pressed", String(mode === "conflicts"));
    }

    function cardFor(node, item) {
        const port = item && topology.ports.get(node.source)?.get(item.id);
        const topic = foldedPorts.get(port);
        if (topic) return cards.find(card => card.node === topic.node);
        return cards.find(card => card.node === node &&
            (!item || card.rows.some(({ port }) => port.item === item)));
    }

    function focusCard(node, item) {
        const box = cardFor(node, item);
        if (!box || !viewport) return;
        const trace = selected?.item && traceLayoutPort(topology, selected.source, selected.item.id, selected.field);
        const neighbors = new Set((trace?.links || []).flatMap(link => [link.from, link.to]));
        const peer = cards.find(card => card !== box && neighbors.has(card.node) &&
            Math.abs(card.column - box.column) <= 1 && Math.abs(card.y - box.y) <= box.height + card.height);
        if (!peer) {
            viewport.focus(box);
            return;
        }
        const x = Math.min(box.x, peer.x), y = Math.min(box.y, peer.y);
        viewport.focus({
            x, y,
            width: Math.max(box.x + box.width, peer.x + peer.width) - x,
            height: Math.max(box.y + box.height, peer.y + peer.height) - y,
        });
    }

    function inspect(node, item, field, focus = false, reveal = true) {
        selected = { source: node.source, node, componentId: node.component?.id, item, field,
            fieldIndex: field && item.layout.fields.indexOf(field) };
        setInspector("details");
        let redraw = false;
        if (reveal && !cardFor(node, item)) {
            const parent = node.parent?.component ? node.parent : null;
            if (scopeNode() !== parent) {
                setScope(parent);
                redraw = true;
            }
        }
        if (node.source && sourceFilter.value && sourceFilter.value !== node.source) {
            sourceFilter.value = "";
            redraw = true;
        }
        if (redraw) {
            drawGraph();
        } else {
            showSelection();
            updateDetails();
        }
        if (focus) focusCard(node, item);
    }

    function restoreSelection() {
        if (!selected) return;
        const { source, componentId, item, field, fieldIndex } = selected;
        if (item) {
            const port = topology.ports.get(source)?.get(item.id);
            if (!port) {
                selected = null;
                return;
            }
            selected.componentId = port.node.component?.id;
            selected.node = port.node;
            selected.item = port.item;
            selected.field = field && (port.node.record.graph ? port.item.layout.fields[fieldIndex] :
                port.item.layout.fields.find(candidate =>
                    candidate.name === field.name && candidate.resource === field.resource));
        } else {
            const node = componentId ? topology.components.get(source)?.get(componentId)
                : topology.nodes.find(candidate => selected.node.topic ? candidate.topicKey === selected.node.topicKey
                    : candidate.source === source && candidate.title === selected.node.title);
            if (node) selected.node = node;
            else selected = null;
        }
    }

    function makeCard(node, anchors, subsystemPorts, ports = (subsystemPorts || node).ports) {
        const { source } = node;
        const { title } = subsystemPorts || node;
        const component = !subsystemPorts && (node.component || ports.some(port => port.item.component));
        const kind = node.script ? "script" : component ? "component" : "boundary";
        const boundary = kind === "boundary";
        const card = element("div", `node layout-graph-${kind}-node`);
        card.style.setProperty("--layout-source-color", colors.get(source));
        if (boundary) {
            const direction = directionLabel[ports[0]?.item.direction]?.toLowerCase() || "other";
            card.classList.add(`layout-graph-boundary-${direction}`);
        }
        anchors.set(node, 21);

        const heading = element("div", "layout-graph-card-heading");
        if (!subsystemPorts && node.component && (node.children.length || ports.length)) {
            const open = element("button", "layout-graph-expand", "Open");
            open.type = "button";
            open.title = `Open ${title}`;
            open.setAttribute("aria-label", open.title);
            open.addEventListener("click", () => openScope(node));
            heading.append(open);
        }
        const label = element("div", "node-title", title);
        label.title = [title, source].join(" · ");
        heading.prepend(label);
        card.append(heading);

        let height = boundary ? 26 : 50;
        const subtitle = subsystemPorts ? "" : node.plugin?.split("::").at(-1);
        if (subtitle) {
            const line = element("div", "layout-graph-plugin", subtitle);
            line.title = node.plugin || source;
            card.append(line);
            height += 20;
        }
        const rows = ports.map(port => {
            const { item } = port;
            const name = item.name || item.id;
            anchors.set(port, boundary ? height + 15 : height - 4);
            const row = element("button", `layout-graph-port layout-graph-port-${directionLabel[item.direction]?.toLowerCase() || "other"}`);
            row.type = "button";
            row.title = [...new Set([name, directionLabel[item.direction], item.role, item.interface_type,
                item.interface_variant, item.topic, item.id].filter(Boolean))].join(" · ");
            const direction = item.direction === INPUT ? "IN" : item.direction === OUTPUT ? "OUT" : "—";
            if (!boundary) row.append(element("span", "layout-graph-port-direction", direction));
            const displayName = item.interface_variant ? `${name} (${item.interface_variant})` : name;
            row.append(element("span", "layout-graph-port-name", displayName));
            row.addEventListener("click", () => inspect(node, item));
            card.append(row);
            height += boundary ? 34 : 28;
            return { port, row };
        });
        const width = subsystemPorts ? 220 : boundary ? 176 : 252;
        return { node, card, rows, width, height: boundary ? height : height - 10 };
    }

    function placeSubsystemPorts(scope, anchors, boxes) {
        function portCard(title, direction) {
            const ports = scope.ports.filter(({ item }) => item.direction === direction);
            return ports.length ? makeCard(scope, anchors, { title, ports }) : null;
        }

        const inputs = portCard("Inputs", INPUT);
        const other = portCard("Other interfaces", 0);
        const outputs = portCard("Outputs", OUTPUT);
        const left = [inputs, other].filter(Boolean);
        const gap = 64;
        const leftWidth = Math.max(0, ...left.map(card => card.width));
        if (left.length) {
            for (const card of cards) {
                card.x += leftWidth + gap;
                card.column += 1;
            }
        }

        let y = 24;
        const right = Math.max(24 + leftWidth, ...cards.map(card => card.x + card.width));
        const lastColumn = Math.max(left.length ? 0 : -1, ...cards.map(card => card.column));
        for (const card of left) {
            Object.assign(card, { x: 24, y, column: 0 });
            cards.push(card);
            y += card.height + 16;
        }
        if (outputs) {
            const x = lastColumn < 0 ? 24 : right + gap;
            Object.assign(outputs, { x, y: 24, column: lastColumn + 1 });
            cards.push(outputs);
        }
        for (const card of [...left, outputs].filter(Boolean)) {
            for (const { port } of card.rows) boxes.set(port, card);
        }
    }

    function makeTopicCard(node, links, anchors) {
        const card = element("div", "node layout-graph-topic-node");
        const label = element("div", "node-title", node.topic);
        label.title = [node.topic, node.topicType].filter(Boolean).join(" · ");
        card.append(label);
        let height = 48;
        const activePorts = new Set(links.filter(link => link.from === node || link.to === node).map(link => link.port));
        const sampleRows = [];
        for (const [name, channel] of node.channels) {
            const ports = channel.ports.filter(port => activePorts.has(port));
            if (!ports.length) continue;
            const title = node.topicType === ESTIMATE_TYPE ? "Full estimate" :
                name || node.topicType || "Unnamed interface";
            if (liveMessageType(node.topicType)) {
                const row = element("button", "layout-graph-port layout-graph-channel-sample");
                row.type = "button";
                row.title = `Inspect all values for ${title}`;
                const preview = element("span", "layout-graph-channel-values");
                row.append(element("span", "layout-graph-port-name", title), preview);
                row.addEventListener("click", () => {
                    const { port } = latestChannelSample(ports);
                    inspect(port.node, port.item);
                });
                card.append(row);
                sampleRows.push({ ports, preview });
                anchors.set(channel, height + 3);
                height += 42;
            } else {
                card.append(element("div", "layout-graph-channel", title));
                anchors.set(channel, height - 7);
                height += 22;
            }
        }
        return { node, card, rows: [], sampleRows, width: 252, height: height - 8 };
    }

    function drawScriptBand(scene, band) {
        const { source, x, y, width, height } = band;
        const color = colors.get(source);
        const backdrop = svgElement("rect", {
            x, y, width, height, rx: 14, fill: color, "fill-opacity": 0.075,
            stroke: color, "stroke-opacity": 0.38, "stroke-width": 1.5,
        });
        const header = svgElement("foreignObject", { x: x + 17, y: y + 9, width: width - 34, height: 34 });
        const label = element("div", "layout-graph-script-heading", source);
        label.style.setProperty("--layout-source-color", color);
        header.append(label);
        scene.append(backdrop, header);
        for (const column of band.columns) {
            const heading = svgElement("foreignObject", {
                x: column.x, y: y + 44, width: band.cardWidth, height: 23,
            });
            const label = element("div", "layout-graph-slot-heading", column.title);
            if (column.slot) label.title = column.slot;
            heading.append(label);
            scene.append(heading);
        }
    }

    function groupEdges(links, boxes, anchors) {
        const groups = new Map();
        for (const link of links) {
            if (foldedPorts.has(link.port)) continue;
            const fromTopic = foldedPorts.get(link.output);
            const toTopic = foldedPorts.get(link.input);
            const fromPort = fromTopic?.channel || link.output ||
                (link.from.topic ? link.channel : link.port) || link.from;
            const toPort = toTopic?.channel || link.input ||
                (link.to.topic ? link.channel : link.port) || link.to;
            const from = boxes.get(fromPort) || boxes.get(fromTopic?.node || link.from);
            const to = boxes.get(toPort) || boxes.get(toTopic?.node || link.to);
            const startY = from.y + anchors.get(fromPort), endY = to.y + anchors.get(toPort);
            const kind = fromTopic || toTopic ? "ros" : link.kind;
            const key = link.scope !== undefined ? link : [kind, from.x, startY, to.x, endY].join("/");
            if (!groups.has(key)) groups.set(key, { from, to, startY, endY, kind, links: [] });
            groups.get(key).links.push(link);
        }
        return groups.values();
    }

    function drawEdge(scene, edge, points) {
        const { from, to, kind, links } = edge;
        const [link] = links;
        const path = svgElement("path", {
            class: `layout-graph-edge layout-graph-edge-${kind}`,
            d: `M ${points.map(point => point.join(" ")).join(" L ")}`,
        });
        if (kind !== "hierarchy") path.setAttribute("marker-end", `url(#${markerId}-${kind})`);
        const title = svgElement("title");
        if (link.kind === "capability") {
            title.textContent = link.label;
        } else if (link.kind === "signal") {
            const fields = links.flatMap(signal => signal.pairs.map(({ from, to }) =>
                from.name === to.name ? from.name : `${from.name} → ${to.name}`));
            title.textContent = [link.label, fields.join(", ")].filter(Boolean).join(" · ");
        } else {
            title.textContent = link.pairs ? `${link.label} · ${link.pairs.length} matching fields`
                : link.port ? `${link.label} · ${link.port.item.topic}` : link.label;
        }
        path.append(title);
        scene.append(path);
        drawnLinks.push({ links, path, from, to });
    }

    function drawGraph() {
        viewport?.disconnect();
        viewport = waiting = null;
        fit.disabled = zoomIn.disabled = zoomOut.disabled = true;
        fit.onclick = zoomIn.onclick = zoomOut.onclick = null;
        cards = [];
        drawnLinks = [];
        content.replaceChildren();

        const scope = scopeNode();
        showBreadcrumbs(scope);
        const source = scope?.source || sourceFilter.value;
        const visible = new Set(topology.nodes.filter(node => !node.topic && (
            scope ? node.parent === scope : !node.parent?.component && (!source || node.source === source)
        )));
        const links = layoutLinksForView(topology, visible, source, scope);
        foldedPorts = new Map();
        for (const { from, to, port, channel } of links) {
            if (from.topic) visible.add(from);
            if (to.topic) visible.add(to);
            // Fold both directions in the overview and keep the original port for live values.
            if (port?.node.record.graph && !port.item.component) {
                foldedPorts.set(port, { node: from.topic ? from : to, channel });
            }
        }
        const sources = [...new Set([...visible].filter(node => !node.topic).map(node => node.source))];
        const nodes = [...visible].filter(node => !node.script);
        rosKey.hidden = signalKey.hidden = capabilityKey.hidden = true;
        compatibilityKey.hidden = !links.some(link => link.kind === "compatible");
        showConflicts(source, scope);
        if (!nodes.length && !scope?.ports.length && (scope || !sources.length)) {
            waiting = element("p", "waiting");
            content.append(waiting);
            showSelection();
            updateLiveValues();
            return;
        }

        const svg = svgElement("svg", {
            class: "layout-graph-svg", "aria-label": `Layout graph for ${scope?.title || source || latest.topic}`,
        });
        const defs = svgElement("defs");
        for (const kind of ["ros", "compatible", "signal", "capability"]) {
            const marker = svgElement("marker", {
                id: `${markerId}-${kind}`, viewBox: "0 0 10 10", refX: 10, refY: 5,
                markerWidth: 6, markerHeight: 6, orient: "auto",
            });
            marker.append(svgElement("path", { class: `layout-graph-arrow-${kind}`, d: "M 0 0 L 10 5 L 0 10 z" }));
            defs.append(marker);
        }
        const scene = svgElement("g");
        svg.append(defs, scene);

        const anchors = new Map(), boxes = new Map();
        for (const node of nodes) {
            const ports = node.ports?.filter(port => !foldedPorts.has(port));
            if (ports && !ports.length && node.ports.length) continue;
            const card = node.topic ? makeTopicCard(node, links, anchors) : makeCard(node, anchors, null, ports);
            if (!scope) card.width = Math.min(card.width, 220);
            cards.push(card);
            boxes.set(node, card);
        }
        let bands = [];
        if (scope) {
            layoutGraphCards(cards, links.filter(({ from, to }) => from !== scope && to !== scope),
                content.clientWidth / content.clientHeight);
            placeSubsystemPorts(scope, anchors, boxes);
        } else {
            bands = layoutScriptOverview(cards, links, sources);
        }
        const edges = [...groupEdges(links, boxes, anchors)];
        const { paths, columnOffsets } = routeLayoutEdges(cards, edges);
        for (const band of bands) {
            const lastColumn = band.columns.at(-1)?.cards[0].column;
            band.width += columnOffsets[lastColumn] ?? 0;
            for (const column of band.columns) column.x = column.cards[0].x;
            drawScriptBand(scene, band);
        }
        rosKey.hidden = !edges.some(edge => edge.kind === "ros");
        capabilityKey.hidden = !edges.some(edge => edge.kind === "capability");
        const signals = edges.filter(edge => edge.kind === "signal");
        signalKey.hidden = !signals.length;
        signalKey.textContent = signals.some(edge => edge.links[0].scope !== undefined)
            ? "Internal connection" : "Scoped signal";
        edges.forEach((edge, index) => drawEdge(scene, edge, paths[index]));
        for (const { card, x, y, width, height } of cards) {
            const object = svgElement("foreignObject", { x, y, width, height });
            object.append(card);
            scene.append(object);
        }
        content.append(svg);
        fit.disabled = zoomIn.disabled = zoomOut.disabled = false;
        viewport = configureViewport(svg, scene, fit, zoomIn, zoomOut);
        applySearch();
        showSelection();
        updateLiveValues();
    }

    function applySearch() {
        const query = search.value.trim().toLowerCase();
        const matches = text => text.filter(Boolean).join(" ").toLowerCase().includes(query);
        const source = sourceFilter.value;
        const matchingNodes = new Set();
        searchResults = [];
        if (query && topology) {
            for (const node of topology.nodes) {
                if (source && node.source !== source && !cards.some(box => box.node === node)) continue;
                const origin = node.parent?.component ? node.parent.title : node.source;
                const add = (name, item, field) => {
                    searchResults.push({ label: [name, origin].filter(Boolean).join(" · "), node, item, field });
                    matchingNodes.add(node);
                    if (item) {
                        const card = cardFor(node, item);
                        if (card) matchingNodes.add(card.node);
                    }
                };
                if (matches([node.title, node.plugin, origin])) add(node.title);
                for (const { item } of node.ports || []) {
                    const name = `${node.title} / ${item.name || item.id}`;
                    if (matches([item.name, item.role, item.topic, item.id])) add(name, item);
                    for (const field of item.layout.fields) {
                        if (matches([field.name, field.resource, field.frame_id, field.child_frame_id])) {
                            add(`${name} / ${field.name}`, item, field);
                        }
                    }
                }
            }
        }
        for (const { node, card } of cards) {
            card.classList.toggle("layout-graph-search-muted", Boolean(query) && !matchingNodes.has(node));
        }
        resultSelect.hidden = !query;
        resultSelect.disabled = searchResults.length === 0;
        const label = searchResults.length ? `${searchResults.length} matches` : "No matches";
        const prompt = element("option", "", label);
        prompt.value = "";
        resultSelect.replaceChildren(prompt);
        searchResults.slice(0, 100).forEach(({ label: name }, index) => {
            const option = element("option", "", name);
            option.value = String(index);
            resultSelect.append(option);
        });
    }

    function jumpToResult(index) {
        const match = searchResults[index];
        if (!match) return;
        inspect(match.node, match.item, match.field, true);
    }

    function showConflicts(source, scope) {
        conflicts.replaceChildren();
        const unresolved = topology.conflicts.filter(conflict =>
            (!source || conflict.source === source) && (!scope || conflict.scope === scope.component.id));
        diagnosticsToggle.hidden = unresolved.length === 0;
        diagnosticsToggle.textContent = `Conflicts (${unresolved.length})`;
        if (!unresolved.length && inspectorMode === "conflicts") setInspector("");
        if (!unresolved.length) return;
        conflicts.append(element("h2", "", "Unresolved (multiple producers)"));
        for (const conflict of unresolved) {
            const parent = topology.components.get(conflict.source).get(conflict.scope);
            const names = conflict.outputs.map(({ port }) => port.node.title);
            conflicts.append(element("h3", "", conflict.name));
            conflicts.append(element("p", "", `${parent?.title || conflict.source} · ${names.join(", ")}`));
        }
    }

    function inspectorLink(node, item, field, label) {
        const button = element("button", "layout-graph-inspector-link", label);
        button.type = "button";
        button.addEventListener("click", () => inspect(node, item, field, true));
        return button;
    }

    function showSelection() {
        connections.replaceChildren();
        fieldList.replaceChildren();
        fieldRows = [];
        const trace = selected?.item ? traceLayoutPort(topology, selected.source, selected.item.id, selected.field) : null;
        const highlighted = new Set(trace?.links);
        const peers = new Set((trace?.links || []).flatMap(link => [link.from, link.to]));
        for (const { links, path, from, to } of drawnLinks) {
            const active = links.some(link => highlighted.has(link));
            if (active) {
                peers.add(from.node);
                peers.add(to.node);
            }
            path.classList.toggle("layout-graph-edge-muted", highlighted.size > 0 && !active);
            path.classList.toggle("layout-graph-edge-selected", active);
        }
        const selectedCard = selected?.item && cardFor(selected.node, selected.item);
        for (const { node, card, rows } of cards) {
            card.classList.toggle("layout-graph-node-selected", selected?.item
                ? card === selectedCard?.card : selected?.node === node);
            card.classList.toggle("layout-graph-node-peer", peers.has(node));
            for (const { port, row } of rows) {
                row.classList.toggle("layout-graph-port-selected", selected?.item === port.item);
            }
        }
        if (!selected) return;

        if (!trace) {
            const { node } = selected;
            if (node.topic) {
                const topicLinks = topology.links.filter(link => link.from === node || link.to === node);
                for (const link of topicLinks) {
                    const { port } = link;
                    connections.append(inspectorLink(port.node, port.item, undefined, `${port.node.title} · ${port.item.name || port.item.id}`));
                }
            } else if (node.script) {
                for (const child of topology.nodes.filter(candidate => candidate.parent === node)) {
                    fieldList.append(inspectorLink(child, undefined, undefined, child.title));
                }
            } else {
                for (const { item } of node.ports) {
                    fieldList.append(inspectorLink(node, item, undefined, item.name || item.id));
                }
            }
            return;
        }

        const { item, field, node } = selected;
        if (item.layout.fields.length) fieldList.append(element("h3", "", "Fields"));
        fieldRows = item.layout.fields.map(candidate => {
            const button = element("button", "layout-graph-field");
            button.type = "button";
            const active = candidate === field;
            button.setAttribute("aria-pressed", String(active));
            const label = element("span", "field-name", candidate.name);
            label.title = candidate.name;
            const value = element("span", "field-value");
            button.append(label, value);
            button.addEventListener("click", () => {
                inspect(node, item, active ? undefined : candidate);
                fieldRows.find(entry => entry.field === candidate)?.button.focus({ preventScroll: true });
            });
            fieldList.append(button);
            return { field: candidate, value, button };
        });

        const unbound = item.interface_type && item.direction === INPUT &&
            !trace.peers.some(peer => peer.direction === "From");
        if (!item.topic && !trace.peers.length && !trace.conflicts.length && !unbound) return;
        connections.append(element("h3", "", "Connections"));
        if (unbound) connections.append(element("p", "", "Unbound"));
        if (item.topic) {
            const verb = item.direction === INPUT ? "Subscribes to" : item.direction === OUTPUT ? "Publishes on" : "Advertises";
            connections.append(element("p", "", `${verb} ${item.topic}`));
        }
        for (const conflict of trace.conflicts) {
            connections.append(element("p", "layout-graph-conflict", `${conflict.name} · Unresolved (multiple producers)`));
        }
        for (const { port, label, pairs, direction } of trace.peers) {
            const { node: peer, item: other } = port;
            const portName = other.name || other.id;
            const targets = (field || label === "Scoped signal") && pairs.length ?
                [...new Set(pairs.map(pair => pair.to))] : [undefined];
            for (const target of targets) {
                const names = [direction, peer.title, portName].filter(Boolean);
                if (target && target.name !== portName) names.push(target.name);
                const button = inspectorLink(peer, other, target, names.join(" · "));
                button.title = `${label} · ${peer.source}`;
                connections.append(button);
            }
        }
    }

    function updateDetails() {
        sampleStatus.hidden = true;
        metadata.hidden = !selected || Boolean(selected.node.topic);
        if (!selected) {
            inspectorTitle.textContent = "Details";
            detailHint.textContent = "Select a component or interface.";
            details.textContent = "";
            return;
        }
        const { source, componentId, item, field, node } = selected;
        if (node.topic) {
            inspectorTitle.textContent = node.topic;
            detailHint.textContent = node.topicType === ESTIMATE_TYPE ? "EstimatorEstimate · Full state and covariance" :
                node.topicType || "ROS topic";
            return;
        }
        const record = latest.sources.get(source);
        const component = topology.components.get(source)?.get(componentId);
        inspectorTitle.textContent = item ? item.name || item.id : node.title;
        if (!item) {
            detailHint.textContent = [node.plugin, source].filter(Boolean).join(" · ");
            details.textContent = JSON.stringify({
                id: componentId, plugin: node.plugin, slot: node.component?.slot,
                parent: node.parent?.title || source,
            }, null, 2);
            return;
        }
        const sample = record.samples.get(item.id);
        const type = liveMessageType(item.topic_type || SAMPLE_TYPE);
        const age = sample ? sampleAge(sample) : null;
        const stale = age !== null && age > latest.stale_after;
        if (sample || (type && latest.sample_topics.has(liveStreamKey(item.topic, type)))) {
            sampleStatus.hidden = false;
            sampleStatus.classList.toggle("stale", stale);
            sampleStatus.textContent = sample
                ? `${stale ? "Stale" : "Last sample"} · ${age.toFixed(1)} s ago` : "Waiting for samples";
        }
        const description = item.interface_type ||
            (type === ESTIMATE_TYPE ? "Full state and covariance" :
                type === SAMPLE_TYPE && item.role === "state" ? "State resource" : item.role);
        detailHint.textContent = [node.title, directionLabel[item.direction], description].filter(Boolean).join(" · ");
        for (const { field: candidate, value } of fieldRows) {
            value.textContent = sample ? formatSampleValues(valuesFor(sample, candidate))
                : `[${candidate.width}]`;
            value.classList.toggle("stale", Boolean(stale));
        }
        const info = {
            layout_revision: record.layout.revision,
            component: component?.title || item.component,
            plugin: component?.plugin || item.plugin || undefined,
            name: item.name,
            direction: directionLabel[item.direction] || "Unspecified",
            role: item.role,
            interface_type: item.interface_type || undefined,
            interface_variant: item.interface_variant || undefined,
            topic: item.topic,
            topic_type: item.topic_type || undefined,
            value_count: item.interface_type ? undefined : item.layout.value_count,
        };
        if (field) info.field = field;
        if (sample) {
            info.latest_values = field ? valuesFor(sample, field) : sample.values;
            if (sample.covariance_diagonal) info.covariance_diagonal_in_state_tangent_order = sample.covariance_diagonal;
            info.stamp_ns = sample.stamp_ns;
            info.receipt_age_seconds = Number(sampleAge(sample).toFixed(2));
        }
        if (item.horizon_length) {
            info.horizon_length = item.horizon_length;
            info.horizon_offsets_ns = item.horizon_offsets_ns;
        }
        details.textContent = JSON.stringify(info, null, 2);
    }

    function updateLiveValues() {
        if (waiting) {
            waiting.textContent = latest.error || latest.waiting || (latest.sources.size
                ? "No interfaces were advertised for this selection."
                : latest.topic ? `Waiting for RPP layouts on ${latest.topic}…` : "Looking for an RPP layout topic…");
        }
        for (const { sampleRows = [] } of cards) {
            for (const { ports, preview } of sampleRows) {
                const { sample } = latestChannelSample(ports);
                const stale = Boolean(sample && sampleAge(sample) > latest.stale_after);
                preview.classList.toggle("stale", stale);
                if (!sample) {
                    preview.textContent = "Waiting for sample";
                } else {
                    const values = formatSampleValues(sample.values.slice(0, 3));
                    const more = sample.values.length > 3 ? ", …" : "";
                    preview.textContent = `${stale ? "Stale · " : ""}${values || "Empty sample"}${more}`;
                }
            }
        }
        updateDetails();
    }

    sourceFilter.addEventListener("change", () => {
        setScope(null);
        selected = null;
        drawGraph();
    });
    search.addEventListener("input", applySearch);
    search.addEventListener("keydown", event => {
        if (event.key !== "Enter" || !searchResults.length) return;
        event.preventDefault();
        jumpToResult(0);
    });
    resultSelect.addEventListener("change", () => {
        if (resultSelect.value !== "") jumpToResult(Number(resultSelect.value));
    });
    inspectorToggle.addEventListener("click", () => setInspector(inspectorMode === "details" ? "" : "details"));
    diagnosticsToggle.addEventListener("click", () => setInspector(inspectorMode === "conflicts" ? "" : "conflicts"));

    return {
        update(snapshot) {
            const newConnection = latest?.sources !== snapshot.sources;
            const redraw = newConnection || latest.revision !== snapshot.revision;
            latest = snapshot;
            if (redraw) {
                topology = buildLayoutTopology(latest.sources);
                colors = new Map([...latest.sources.keys()].sort().map((name, index) =>
                    [name, sourceColors[index % sourceColors.length]]));
                const source = newConnection ? "" : sourceFilter.value;
                if (newConnection) {
                    selected = null;
                    setScope(null);
                } else {
                    restoreSelection();
                }
                const all = element("option", "", "All sources");
                all.value = "";
                sourceFilter.replaceChildren(all);
                for (const name of [...latest.sources.keys()].sort()) {
                    sourceFilter.append(element("option", "", name));
                }
                sourceFilter.value = source;
                sourceFilter.disabled = latest.sources.size === 0;
                drawGraph();
            } else {
                updateLiveValues();
            }
        },
        destroy() {
            viewport?.disconnect();
            selected = latest = null;
            cards = [];
            root.replaceChildren();
        },
    };
}
