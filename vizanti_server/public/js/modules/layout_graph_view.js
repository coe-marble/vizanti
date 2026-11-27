// Shared DOM/SVG renderer. Each widget owns its graph and keeps pan/zoom until a layout changes.
export function createLayoutGraph(root) {
root.classList.add("layout-inspector-graph");
root.innerHTML = `
  <header>
    <div><h1>Layout Inspector</h1><p>Latest layouts and live state / command samples</p></div>
    <input class="layout-graph-search" type="search" placeholder="Find a field, resource, or component" aria-label="Find a field, resource, or component">
  </header>
  <p class="legend"><span class="state-color">━ Compatible measured fields</span>
    <span class="goal-color">━ Compatible goal fields</span><span>┄ Actuation routes not published</span>
    <span>Scroll to zoom · Drag background to pan · Click a field for details</span></p>
  <main><div class="layout-graph-topics"></div>
    <aside><h2>Field details</h2><p class="layout-graph-detail-hint">Select a field in the graph.</p><pre class="layout-graph-details"></pre>
      <p>Links show field compatibility, not confirmed runtime routes. Allocator routes, cascade internals,
        and live controller/reference values are not published by ControlLayout.</p></aside>
  </main>`;
const SVG = "http://www.w3.org/2000/svg";
const panels = new Map();
let latest = null;
let selected = null;
let clockOffset = 0;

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
function signature(field) {
  return JSON.stringify([field.name, field.coordinate_kind, field.quantity, field.width,
    field.frame_id, field.child_frame_id, field.resource]);
}
function displayValues(sample, field) {
  if (!sample) return "—";
  const values = sample.values.slice(field.offset, field.offset + field.width);
  if (values.length !== field.width) return "invalid width";
  return values.map(value => value === null ? "invalid" : Number(value.toPrecision(5)).toString()).join(", ");
}
function sampleAge(sample) {
  return Math.max(0, Date.now() / 1000 - clockOffset - sample.received_at);
}

function addCard(panel, spec) {
  spec.width = spec.role === "mapping" ? 230 : 300;
  spec.height = spec.role === "mapping" ? 125 : 100 + spec.groups.reduce(
    (height, group) => height + group.fields.length * 23 + (group.title ? 26 : 0), 0);
  const card = element("div", `node ${spec.role}`);
  card.append(element("div", "node-title", spec.name));
  card.append(element("div", "node-subtitle", spec.subtitle));
  spec.rows = [];
  for (const group of spec.groups) {
    if (group.title) card.append(element("div", "group-title", group.title));
    for (const field of group.fields) {
      const row = element("div", "field");
      row.title = `${field.name} · ${field.resource} · ${field.frame_id} → ${field.child_frame_id}`;
      row.append(element("span", "field-name", field.name));
      const value = element("span", "field-value", spec.live ? "—" : `×${field.width}`);
      row.append(value);
      row.addEventListener("click", () => {
        selected = {topic: panel.topic, revision: panel.revision, name: spec.name, role: spec.role, field};
        updateDetails();
      });
      card.append(row);
      spec.rows.push({field, value});
    }
  }
  if (spec.live) {
    spec.sampleStatus = element("div", "sample-status", "Waiting for samples");
    card.append(spec.sampleStatus);
  }
  if (spec.role === "mapping") card.append(element("p", "", "The layout exposes final actuators, but does not describe their allocator connections."));
  spec.card = card;
  panel.nodes.push(spec);
  return spec;
}

function drawGraph(panel, record) {
  panel.nodes = [];
  panel.fit.onclick = null;
  panel.revision = record.revision;
  panel.content.replaceChildren();
  if (!record.layout) {
    panel.content.append(element("div", "waiting", "Waiting for a ControlLayout message…"));
    return;
  }
  const layout = record.layout;
  const states = layout.state.map(item => addCard(panel, {
    role: "state", name: item.name, subtitle: `Measured state · ${item.layout.value_count} values`,
    groups: [{fields: item.layout.fields}], live: true, x: 24,
  }));
  const goals = layout.goals.map(item => addCard(panel, {
    role: "goal", name: item.name, subtitle: `Goal target · ${item.layout.value_count} values`,
    groups: [{fields: item.layout.fields}], x: 24,
  }));
  const controllers = layout.controllers.map(item => addCard(panel, {
    role: "controller", name: item.name,
    subtitle: item.horizon_length ? `Controller · horizon ${item.horizon_length}` : "Controller · current references",
    groups: [{title: "State", fields: item.state.fields},
      {title: "Reference", fields: item.reference.fields}, {title: "Control", fields: item.control.fields}],
    x: 444,
  }));
  const commands = layout.command.map(item => addCard(panel, {
    role: "command", name: item.name, subtitle: `Actuator command · ${item.layout.value_count} values`,
    groups: [{fields: item.layout.fields}], live: true, x: 1144,
  }));
  let height = 260;
  for (const column of [[...states, ...goals], controllers, commands]) {
    let y = 30;
    for (const node of column) { node.y = y; y += node.height + 24; }
    height = Math.max(height, y);
  }
  const mapping = controllers.length && commands.length ? addCard(panel, {
    role: "mapping", name: "Actuation mapping", subtitle: "Routes not published", groups: [], x: 824,
  }) : null;
  if (mapping) mapping.y = Math.max(30, (height - mapping.height) / 2);
  const svg = svgElement("svg", {viewBox: `0 0 1470 ${height}`, class: "graph", role: "img",
    "aria-label": `Layout graph for ${panel.topic}`});
  svg.style.height = `${Math.min(680, Math.max(340, height * 0.75))}px`;
  const scene = svgElement("g");
  svg.append(scene);
  function edge(source, destination, color, names, dashed = false) {
    const x1 = source.x + source.width, y1 = source.y + source.height / 2;
    const x2 = destination.x, y2 = destination.y + destination.height / 2;
    const bend = (x1 + x2) / 2;
    const path = svgElement("path", {d: `M ${x1} ${y1} C ${bend} ${y1}, ${bend} ${y2}, ${x2} ${y2}`,
      stroke: color, "stroke-width": 2, fill: "none"});
    if (dashed) path.setAttribute("stroke-dasharray", "6 5");
    path.append(svgElement("title"));
    path.firstChild.textContent = names;
    scene.append(path);
  }
  for (const controller of controllers) {
    for (const [sources, group, color] of [[states, 0, "#6bbcff"], [goals, 1, "#c89bff"]]) {
      const required = new Set(controller.groups[group].fields.map(signature));
      for (const source of sources) {
        const matched = source.groups[0].fields.filter(field => required.has(signature(field)));
        if (matched.length) edge(source, controller, color,
          "Compatible fields: " + matched.map(field => field.name).join(", "));
      }
    }
    if (mapping) edge(controller, mapping, "#718299", "Actuation route not published", true);
  }
  if (mapping) for (const command of commands) edge(mapping, command, "#718299", "Actuation route not published", true);
  for (const node of panel.nodes) {
    const object = svgElement("foreignObject", {x: node.x, y: node.y, width: node.width, height: node.height});
    object.append(node.card);
    scene.append(object);
  }
  let scale = 1, dx = 0, dy = 0, drag = null;
  function transform() { scene.setAttribute("transform", `translate(${dx} ${dy}) scale(${scale})`); }
  function point(event) {
    const p = svg.createSVGPoint(); p.x = event.clientX; p.y = event.clientY;
    return p.matrixTransform(svg.getScreenCTM().inverse());
  }
  svg.addEventListener("wheel", event => {
    event.preventDefault();
    const p = point(event), next = Math.min(8, Math.max(0.25, scale * Math.exp(-event.deltaY * 0.0015)));
    dx = p.x - (p.x - dx) * next / scale; dy = p.y - (p.y - dy) * next / scale;
    scale = next; transform();
  }, {passive: false});
  svg.addEventListener("pointerdown", event => {
    if (event.button !== 0 || event.target.closest(".node")) return;
    drag = point(event); svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener("pointermove", event => {
    if (!drag) return;
    const p = point(event); dx += p.x - drag.x; dy += p.y - drag.y; drag = p; transform();
  });
  svg.addEventListener("pointerup", () => { drag = null; });
  svg.addEventListener("pointercancel", () => { drag = null; });
  panel.fit.onclick = () => { scale = 1; dx = dy = 0; transform(); };
  panel.content.append(svg);
  applySearch();
}

function applySearch() {
  const query = root.querySelector(".layout-graph-search").value.toLowerCase();
  for (const panel of panels.values()) for (const node of panel.nodes) {
    const description = node.name + " " + node.groups.flatMap(group => group.fields.map(
      field => `${field.name} ${field.resource} ${field.frame_id} ${field.child_frame_id}`)).join(" ");
    node.card.style.opacity = !query || description.toLowerCase().includes(query) ? "1" : "0.2";
  }
}
function updateDetails() {
  if (!selected || !latest) return;
  const record = latest.topics[selected.topic];
  if (!record || selected.revision !== record.revision) {
    selected = null;
    root.querySelector(".layout-graph-detail-hint").textContent = "Layout changed. Select a field again.";
    root.querySelector(".layout-graph-details").textContent = "";
    return;
  }
  const sample = record?.samples[selected.role]?.[selected.name];
  const controller = record?.layout?.controllers.find(item => item.name === selected.name);
  root.querySelector(".layout-graph-detail-hint").textContent = `${selected.topic} · ${selected.name}`;
  const details = {field: selected.field};
  if (sample) {
    details.latest_values = sample.values.slice(selected.field.offset, selected.field.offset + selected.field.width);
    details.stamp_ns = sample.stamp_ns;
    details.receipt_age_seconds = Number(sampleAge(sample).toFixed(2));
  }
  if (selected.role === "controller" && controller) {
    details.horizon_length = controller.horizon_length;
    details.horizon_offsets_ns = controller.horizon_offsets_ns;
  }
  root.querySelector(".layout-graph-details").textContent = JSON.stringify(details, null, 2);
}
function updateLiveValues() {
  if (!latest) return;
  for (const [topic, record] of Object.entries(latest.topics)) {
    const panel = panels.get(topic);
    const count = record.publishers;
    panel.status.textContent = `${count} layout publisher${count === 1 ? "" : "s"}` +
      (count > 1 ? " · showing latest received layout" : count === 0 && record.layout ? " · retained layout" : "") +
      (record.received_at === null ? "" : ` · layout received ${new Date(record.received_at * 1000).toLocaleTimeString()}`);
    for (const node of panel.nodes) {
      if (!node.live) continue;
      const sample = record.samples[node.role][node.name];
      const age = sample ? sampleAge(sample) : null;
      const stale = age !== null && age > latest.stale_after;
      node.card.classList.toggle("stale", stale);
      for (const row of node.rows) row.value.textContent = displayValues(sample, row.field);
      node.sampleStatus.textContent = sample ? `${stale ? "Stale · " : ""}${age.toFixed(1)} s since receipt · stamp ${sample.stamp_ns} ns` : "Waiting for samples";
    }
  }
  updateDetails();
}

function update(snapshot) {
  latest = snapshot;
  clockOffset = Date.now() / 1000 - latest.now;
  for (const [topic, panel] of panels) {
    if (!Object.hasOwn(latest.topics, topic)) {
      panel.section.remove();
      panels.delete(topic);
    }
  }
  for (const [topic, record] of Object.entries(latest.topics)) {
    let panel = panels.get(topic);
    if (!panel) {
      const section = element("section", "panel");
      const heading = element("div", "panel-header");
      panel = {topic, section, revision: -1, nodes: [], status: element("span", "publisher-status"),
        fit: element("button", "", "Fit graph"), content: element("div")};
      heading.append(element("strong", "", topic), panel.status, panel.fit);
      section.append(heading, panel.content);
      root.querySelector(".layout-graph-topics").append(section);
      panels.set(topic, panel);
    }
    if (panel.revision !== record.revision) drawGraph(panel, record);
  }
  updateLiveValues();
}
root.querySelector(".layout-graph-search").addEventListener("input", applySearch);
return {
  update,
  destroy() { panels.clear(); selected = latest = null; root.replaceChildren(); },
};
}
