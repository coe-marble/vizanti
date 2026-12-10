import assert from 'assert';
import { ESTIMATE_TYPE, GRAPH_TYPE, SAMPLE_TYPE, LayoutGraphStore, layoutMessageType, layoutTopicFor, liveMessageType, liveStreamKey, migrateLayoutTopic } from '../../public/js/modules/layout_graph_model.js';
import { buildLayoutTopology, layoutLinksForView, layoutScriptOverview, positionLayoutNodes, routeLayoutEdges, traceLayoutPort, visibleLayoutNodes } from '../../public/js/modules/layout_graph_topology.js';
import { subscribeToLayouts } from '../../public/js/modules/rpp_layout_stream.js';
import { runTemplateContract } from './template_test_helpers.mjs';
import { loadFunctions, plain, spy } from './plugin_harness.mjs';

function layout(source = '/boat/controller', topic = '/boat/feedback') {
    return { source, revision: 1, interfaces: [{
        id: 'base-state', name: 'base', component: 'control', direction: 2, role: 'state', topic,
        horizon_length: 0, horizon_offsets_ns: [],
        layout: { value_count: 2, fields: [
            { name: 'x', offset: 0, width: 1 }, { name: 'y', offset: 1, width: 1 },
        ] },
    }] };
}

function component(id, parent_id = '', name = id) {
    return { id, parent_id, name, plugin: `rpp::${name}` };
}

function signal(owner, direction, name, offset = 0) {
    return {
        id: `${owner}-${direction}-${name}`, component: owner, name, direction,
        role: 'signal', topic: '', horizon_length: 0, horizon_offsets_ns: [],
        layout: { value_count: offset + 1, fields: [{ name, offset, width: 1 }] },
    };
}

function sample(values, sec = 1, name = 'base') {
    return { interface_name: name, values, stamp: { sec, nanosec: 1 } };
}

function graphPort(id, direction, fields = [], topic = '', topic_type = '', name = id) {
    return {
        id, direction, name, topic, topic_type, role: '', horizon_length: 0, horizon_offsets_ns: [],
        layout: { value_count: Math.max(0, ...fields.map(field => field.offset + field.width)), fields },
    };
}

function scriptGraph(source = '/boat/localization') {
    const gps = graphPort('gps/pose', 2, [{ name: 'sensorYaw', offset: 0, width: 1 }]);
    const measurement = graphPort('ekf/measurement_0', 1, [{ name: 'measuredYaw', offset: 3, width: 1 }]);
    const model = graphPort('model/input', 1, [{ name: 'modelYaw', offset: 4, width: 1 }]);
    const mappedFields = [{ from_field: 0, to_field: 0 }];
    return {
        source, revision: 1, ports: [],
        components: [
            { ...component('gps', '', 'SimGpsPose'), slot: 'signal_source', ports: [gps] },
            { ...component('ekf', '', 'simulation_ekf'), slot: 'estimator', ports: [measurement] },
            { ...component('model', 'ekf'), slot: 'model', ports: [model, graphPort('model/trigger', 1)] },
            { ...component('monitor', 'ekf'), slot: 'monitor', ports: [] },
        ],
        bindings: [
            { from_port: gps.id, to_port: measurement.id, scope_component: '', fields: mappedFields },
            { from_port: measurement.id, to_port: model.id, scope_component: 'ekf', fields: mappedFields },
            { from_port: measurement.id, to_port: 'model/trigger', scope_component: 'ekf', fields: [] },
        ],
    };
}

describe('layout inspector plugin', function () {
    it('provides a native widget with persisted configuration', function () {
        runTemplateContract('layoutinspector');
    });

    it('defaults to the shared topic and migrates older script topics', function () {
        assert.strictEqual(layoutTopicFor(''), '/rpp_layout');
        assert.strictEqual(layoutTopicFor('', '/fleet/boat/'), '/fleet/boat/rpp_layout');
        assert.strictEqual(layoutTopicFor('/other/rpp_layout', '/boat'), '/other/rpp_layout');
        assert.strictEqual(migrateLayoutTopic('/boat/controller/layout'), '/boat/rpp_layout');
        assert.strictEqual(migrateLayoutTopic('/controller/layout'), '/rpp_layout');
        assert.throws(() => layoutTopicFor('relative/layout'), /fully qualified/);
    });

    it('draws the published ScriptGraph bindings in their source and component scopes', function () {
        const message = scriptGraph();
        const other = scriptGraph('/other/localization');
        const store = new LayoutGraphStore('/boat/rpp_layout');
        assert.strictEqual(layoutMessageType(GRAPH_TYPE), GRAPH_TYPE);
        assert.strictEqual(layoutMessageType('rpp_ros_interfaces/ScriptGraph'), GRAPH_TYPE);
        assert.strictEqual(store.updateLayout(message, GRAPH_TYPE), true);
        assert.strictEqual(store.updateLayout(other, GRAPH_TYPE), true);

        const topology = buildLayoutTopology(store.sources);
        const overview = visibleLayoutNodes(topology, message.source, new Set());
        assert.deepStrictEqual(overview.links.map(link => [link.from.title, link.to.title]), [
            ['SimGpsPose', 'simulation_ekf'],
        ]);
        const ekf = topology.components.get(message.source).get('ekf');
        assert.deepStrictEqual(ekf.children.map(child => child.component.id), ['model', 'monitor']);
        const nestedLinks = layoutLinksForView(topology, new Set(ekf.children), message.source, ekf);
        assert.deepStrictEqual(nestedLinks.map(link => [link.output.item.id, link.input.item.id]), [
            ['ekf/measurement_0', 'model/input'], ['ekf/measurement_0', 'model/trigger'],
        ]);
        const trace = traceLayoutPort(topology, message.source, 'ekf/measurement_0');
        assert.deepStrictEqual(trace.peers.map(peer => [peer.direction, peer.port.item.id]), [
            ['From', 'gps/pose'], ['To', 'model/input'], ['To', 'model/trigger'],
        ]);
        assert.deepStrictEqual(nestedLinks[0].pairs.map(pair => [pair.from.offset, pair.to.offset]), [[3, 4]]);
        assert.deepStrictEqual(nestedLinks[1].pairs, []);
        const field = topology.ports.get(message.source).get('ekf/measurement_0').item.layout.fields[0];
        assert.deepStrictEqual(traceLayoutPort(topology, message.source, 'ekf/measurement_0', field)
            .peers.map(peer => peer.port.item.id), ['gps/pose', 'model/input']);
        const restarted = scriptGraph(message.source);
        restarted.revision = 0;
        restarted.components[0].ports[0].layout.fields[0].name = 'measuredYaw';
        restarted.bindings = [];
        assert.strictEqual(store.updateLayout(restarted, GRAPH_TYPE), true);
        const updated = buildLayoutTopology(store.sources);
        assert.deepStrictEqual(visibleLayoutNodes(updated, message.source, new Set()).links, []);
        assert.deepStrictEqual(updated.conflicts, []);
        assert.strictEqual(visibleLayoutNodes(updated, other.source, new Set()).links.length, 1);
    });

    it('traces typed capabilities through a component without indexing a numeric stream', function () {
        const source = '/boat/control';
        const capabilityPort = (id, direction) => ({
            ...graphPort(id, direction),
            interface_type: 'maps::GridReader', interface_variant: '2D',
        });
        const provider = capabilityPort('provider/grid', 2);
        const parent = capabilityPort('cascade/grid', 1);
        const child = capabilityPort('pursuit/grid', 1);
        const unbound = capabilityPort('unbound/grid', 1);
        const message = {
            source, revision: 1, ports: [],
            components: [
                { ...component('provider'), slot: 'map', ports: [provider] },
                { ...component('cascade'), slot: 'controller', ports: [parent] },
                { ...component('pursuit', 'cascade'), slot: 'outer', ports: [child] },
                { ...component('unbound'), slot: 'controller', ports: [unbound] },
            ],
            bindings: [
                { from_port: provider.id, to_port: parent.id, scope_component: '', fields: [] },
                { from_port: parent.id, to_port: child.id, scope_component: 'cascade', fields: [] },
            ],
        };
        const store = new LayoutGraphStore('/boat/rpp_layout');
        assert.strictEqual(store.updateLayout(message, GRAPH_TYPE), true);
        assert.strictEqual(store.streams.size, 0);

        const topology = buildLayoutTopology(store.sources);
        const overview = visibleLayoutNodes(topology, source, new Set());
        assert.deepStrictEqual(overview.links.map(link => [link.kind, link.output.item.id, link.input.item.id]), [
            ['capability', provider.id, parent.id],
        ]);
        const cascade = topology.components.get(source).get('cascade');
        const nestedLinks = layoutLinksForView(topology, new Set(cascade.children), source, cascade);
        assert.deepStrictEqual(nestedLinks.map(link => [link.kind, link.output.item.id, link.input.item.id]), [
            ['capability', parent.id, child.id],
        ]);
        assert.deepStrictEqual(traceLayoutPort(topology, source, child.id).peers.map(peer => [
            peer.direction, peer.label, peer.port.item.id,
        ]), [['From', 'maps::GridReader · 2D', parent.id]]);
        assert.deepStrictEqual(traceLayoutPort(topology, source, unbound.id).peers, []);

        child.interface_type = 'maps::OtherReader';
        assert.strictEqual(store.updateLayout(message, GRAPH_TYPE), false);
        assert.match(store.error, /matching interface types/);
    });

    it('keeps the previous complete ScriptGraph when a replacement has an invalid hierarchy or binding', function () {
        const message = scriptGraph();
        const store = new LayoutGraphStore('/boat/rpp_layout');
        store.updateLayout(message, GRAPH_TYPE);
        const previous = store.sources.get(message.source);
        const invalidChanges = [
            graph => { graph.components.push(graph.components[0]); },
            graph => { graph.components[0].parent_id = 'missing'; },
            graph => { graph.components[1].parent_id = 'model'; },
            graph => { graph.ports.push(graph.components[0].ports[0]); },
            graph => { graph.components[0].ports[0].direction = 3; },
            graph => { graph.bindings[0].from_port = 'missing'; },
            graph => { graph.bindings[1].scope_component = ''; },
            graph => { graph.bindings[0].fields[0].to_field = 3; },
        ];
        for (const change of invalidChanges) {
            const updated = scriptGraph();
            change(updated);
            assert.strictEqual(store.updateLayout(updated, GRAPH_TYPE), false);
            assert.ok(store.error);
            assert.strictEqual(store.sources.get(message.source), previous);
        }
    });

    it('joins advertised ROS ports by type and attaches NumericSamples only to matching boundary channels', function () {
        const publisher = scriptGraph();
        const subscriber = scriptGraph('/boat/control');
        const fields = [{ name: 'yaw', offset: 0, width: 1 }];
        const topic = '/boat/state';
        const otherType = 'nav_msgs/msg/Odometry';
        publisher.ports.push(graphPort('state', 2, fields, topic, SAMPLE_TYPE, 'base'));
        subscriber.ports.push(
            graphPort('state', 1, fields, topic, 'rpp_ros_interfaces/NumericSample', 'base'),
            graphPort('odometry', 1, [], topic, otherType),
        );
        subscriber.bindings.push({
            from_port: 'state', to_port: 'ekf/measurement_0', scope_component: '',
            fields: [{ from_field: 0, to_field: 0 }],
        });
        const store = new LayoutGraphStore('/boat/rpp_layout');
        store.updateLayout(publisher, GRAPH_TYPE);
        store.updateLayout(subscriber, GRAPH_TYPE);
        const topology = buildLayoutTopology(store.sources);
        assert.deepStrictEqual(topology.nodes.filter(node => node.topic === topic).map(node => node.topicType).sort(),
            [otherType, SAMPLE_TYPE]);
        const trace = traceLayoutPort(topology, subscriber.source, 'state');
        assert.ok(trace.peers.some(peer => peer.port.node.source === publisher.source));
        assert.strictEqual(store.updateSample(topic, sample([4, 5])), false);
        assert.strictEqual(store.updateSample(topic, sample([4], 1, 'other')), false);
        assert.strictEqual(store.updateSample(topic, sample([4])), true);
        assert.deepStrictEqual([...store.sources.get(publisher.source).samples.keys()], ['state']);
        assert.deepStrictEqual([...store.sources.get(subscriber.source).samples.keys()], ['state']);
    });

    it('keeps sources on the same layout topic and routes samples by advertised topic and name', function () {
        const second = '/boat/estimator';
        const store = new LayoutGraphStore('/boat/rpp_layout');
        store.updateLayout(layout());
        store.updateLayout(layout(second, '/boat/estimate'));
        store.updateSample('/boat/feedback', sample([1, 2], 10));
        store.updateSample('/boat/estimate', sample([3, 4], 20));
        store.updateSample('/boat/feedback', sample([5, 6], 0));
        assert.strictEqual(store.updateSample('/boat/estimate', sample([7, 8], 1, 'other')), false);
        const firstSample = store.sources.get('/boat/controller').samples.get('base-state');
        assert.deepStrictEqual(firstSample.values, [5, 6]);
        assert.strictEqual(firstSample.stamp_ns, '1');
        assert.deepStrictEqual(store.sources.get(second).samples.get('base-state').values, [3, 4]);
    });

    it('traces a field through a shared topic and distinguishes compatible internal fields', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        const publisher = layout('/boat/localization', '/boat/state');
        publisher.interfaces[0].layout.fields[0].frame_id = 'boat/map';
        const subscriber = layout('/boat/controller', '/boat/state');
        const input = subscriber.interfaces[0];
        input.component = '';
        input.direction = 1;
        input.layout.fields[0].frame_id = 'map';
        const state = {
            ...input, component: 'controller', topic: '', id: 'controller-state',
            layout: { ...input.layout, fields: [input.layout.fields[0]] },
        };
        subscriber.interfaces.push(state);
        store.updateLayout(publisher);
        store.updateLayout(subscriber);

        const graph = buildLayoutTopology(store.sources);
        const port = graph.ports.get(subscriber.source).get(input.id);
        const trace = traceLayoutPort(graph, subscriber.source, input.id, port.item.layout.fields[0]);
        assert.deepStrictEqual(trace.peers.map(peer => peer.label).sort(), ['Compatible state', 'Shared ROS stream']);
        const topic = graph.nodes.find(node => node.topic === '/boat/state');
        const columns = positionLayoutNodes(graph.nodes, graph.links);
        assert.ok(columns.get(topic) < columns.get(port.node));
        const other = traceLayoutPort(graph, subscriber.source, input.id, port.item.layout.fields[1]);
        assert.deepStrictEqual(other.peers.map(peer => peer.label), ['Shared ROS stream']);
    });

    it('matches one producer to multiple readers without crossing cascade scopes', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        const source = '/boat/control';
        const first = component('cascade-a');
        const second = component('cascade-b');
        const sender = signal('writer-a', 2, 'cmdYaw');
        const reader = signal('reader-a', 1, 'cmdYaw', 3);
        store.updateLayout({
            source, revision: 1,
            components: [
                component('writer-a', first.id, 'ctl1'),
                component('reader-a', first.id, 'ctl0'),
                component('reader-a-2', first.id, 'monitor'),
                first, second,
                component('writer-b', second.id, 'ctl1'),
                component('reader-b', second.id, 'ctl0'),
            ],
            interfaces: [sender, reader, signal('reader-a-2', 1, 'cmdYaw'),
                signal('writer-b', 2, 'cmdYaw'), signal('reader-b', 1, 'cmdYaw')],
        });
        store.updateLayout({
            source: '/other/control', revision: 1,
            components: [first, component('writer-a', first.id, 'ctl1'), component('reader-a', first.id, 'ctl0')],
            interfaces: [sender, reader],
        });
        const topology = buildLayoutTopology(store.sources);
        assert.strictEqual(topology.links.filter(link => link.kind === 'signal').length, 4);
        const trace = traceLayoutPort(topology, source, sender.id);
        assert.deepStrictEqual(trace.peers.map(peer => peer.port.node.component.id), ['reader-a', 'reader-a-2']);
        assert.strictEqual(trace.peers[0].pairs[0].to.offset, 3);
        assert.deepStrictEqual(topology.conflicts, []);
        assert.notStrictEqual(topology.components.get(source).get(first.id).key,
            topology.components.get('/other/control').get(first.id).key);
    });

    it('keeps estimator outputs separate from measurement inputs with the same field name', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        const source = '/boat/estimation';
        const estimate = { ...signal('ekf', 2, 'yaw'), role: 'state', topic: '/boat/estimate' };
        const internal = { ...signal('other-ekf', 2, 'yaw'), role: 'state' };
        const measurement = { ...signal('ekf', 1, 'yaw'), role: 'measurement' };
        const actualSensor = { ...signal('imu', 2, 'yaw'), role: 'measurement' };
        const components = [component('ekf'), component('other-ekf'), component('imu')];
        store.updateLayout({ source, revision: 1, components, interfaces: [estimate, internal, measurement] });
        let graph = buildLayoutTopology(store.sources);
        assert.strictEqual(graph.links.filter(link => link.kind === 'signal').length, 0);
        store.updateLayout({ source, revision: 2, components, interfaces: [estimate, measurement, actualSensor] });
        graph = buildLayoutTopology(store.sources);
        assert.deepStrictEqual(graph.links.filter(link => link.kind === 'signal').map(link => link.from.title), ['imu']);
        assert.strictEqual(graph.links.filter(link => link.kind === 'ros').length, 1);
    });

    it('puts a shared state topic between separate script groups', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        const localization = layout('/boat/localization', '/boat/state');
        const controller = layout('/boat/control', '/boat/state');
        localization.interfaces[0].component = '';
        controller.interfaces[0].component = '';
        controller.interfaces[0].direction = 1;
        store.updateLayout(localization);
        store.updateLayout(controller);
        const graph = buildLayoutTopology(store.sources);
        const cards = graph.nodes.map(node => ({ node, width: 252, height: 100 }));
        const [first, second] = layoutScriptOverview(cards, graph.links, [controller.source, localization.source]);
        const topic = cards.find(card => card.node.topic === '/boat/state');
        assert.strictEqual(first.source, localization.source);
        assert.strictEqual(second.source, controller.source);
        assert.ok(first.y + first.height < topic.y);
        assert.ok(topic.y + topic.height < second.y);
        assert.ok(cards.find(card => card.node.source === localization.source).x >
            cards.find(card => card.node.source === controller.source).x);
    });

    it('places each slot in its own column and recognizes older component IDs', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        const source = '/boat/control';
        store.updateLayout({
            source, revision: 1, interfaces: [],
            components: [
                { ...component('opaque-a', '', 'Primary'), slot: 'controller' },
                component('state_provider/Buffered state', '', 'Buffered state'),
                { ...component('opaque-b', '', 'Secondary'), slot: 'controller' },
                { ...component('opaque-c', '', 'Waterjet'), slot: 'allocator' },
            ],
        });
        const graph = buildLayoutTopology(store.sources);
        const cards = graph.nodes.filter(node => node.component).map(node => ({ node, width: 220, height: 80 }));
        const [band] = layoutScriptOverview(cards, graph.links, [source]);
        assert.deepStrictEqual(band.columns.map(column => column.slot), ['state_provider', 'controller', 'allocator']);
        const first = cards.find(card => card.node.component.id === 'opaque-a');
        const second = cards.find(card => card.node.component.id === 'opaque-b');
        assert.strictEqual(first.x, second.x);
        assert.ok(first.y < second.y);
    });

    it('keeps estimator models under their own expandable parent and shows components without ports', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        const source = '/boat/estimation';
        store.updateLayout({
            source, revision: 1,
            components: [component('model-a', 'ekf-a', 'model'), component('ekf-b'),
                component('model-b', 'ekf-b', 'model'), component('ekf-a'), component('monitor')],
            interfaces: [signal('model-a', 1, 'readYaw'), signal('model-b', 2, 'predictedYaw')],
        });
        const topology = buildLayoutTopology(store.sources);
        const nodes = topology.components.get(source);
        assert.strictEqual(nodes.get('model-a').parent, nodes.get('ekf-a'));
        assert.strictEqual(nodes.get('model-b').parent, nodes.get('ekf-b'));
        assert.strictEqual(nodes.get('ekf-a').parent, nodes.get('ekf-b').parent);
        assert.deepStrictEqual(nodes.get('monitor').ports, []);
        assert.ok(visibleLayoutNodes(topology, source, new Set()).nodes.includes(nodes.get('monitor')));
        const expanded = new Set([nodes.get('ekf-a').key]);
        const visible = visibleLayoutNodes(topology, source, expanded).nodes;
        assert.ok(visible.includes(nodes.get('model-a')));
        assert.ok(!visible.includes(nodes.get('model-b')));
        assert.strictEqual(nodes.get('model-a').ports[0].item.layout.fields[0].name, 'readYaw');
    });

    it('reports competing producers without drawing a signal arrow', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        const source = '/boat/control';
        const reader = signal('reader', 1, 'cmdYaw');
        store.updateLayout({
            source, revision: 1,
            components: [component('writer-a'), component('writer-b'), component('reader')],
            interfaces: [signal('writer-a', 2, 'cmdYaw'), signal('writer-b', 2, 'cmdYaw'), reader],
        });
        const topology = buildLayoutTopology(store.sources);
        const trace = traceLayoutPort(topology, source, reader.id);
        assert.deepStrictEqual(topology.links, []);
        assert.strictEqual(trace.conflicts[0].name, 'cmdYaw');
        assert.strictEqual(trace.conflicts[0].outputs.length, 2);
    });

    it('keeps flat grouping for an empty tree and rejects malformed replacements', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        const flat = { ...layout(), components: [] };
        store.updateLayout(flat);
        const topology = buildLayoutTopology(store.sources);
        assert.ok(topology.nodes.some(node => node.title === 'control'));
        assert.strictEqual(topology.components.get(flat.source).size, 0);
        const original = store.sources.get(flat.source);
        for (const [components, error] of [
            [[component('control'), component('control')], /Duplicate/],
            [[component('control', 'missing')], /Unknown RPP parent/],
            [[component('control', 'child'), component('child', 'control')], /cycle/],
            [[component('different')], /Unknown RPP interface owner/],
        ]) {
            assert.strictEqual(store.updateLayout({ ...flat, components }), false);
            assert.match(store.error, error);
            assert.strictEqual(store.sources.get(flat.source), original);
        }
    });

    it('routes links around cards in intermediate columns in both directions', function () {
        const from = { column: 0, x: 24, y: 24, width: 290, height: 110 };
        const middle = { column: 1, x: 454, y: 24, width: 320, height: 190 };
        const to = { column: 2, x: 884, y: 124, width: 320, height: 110 };
        const { paths: [path, reverse] } = routeLayoutEdges([from, middle, to], [
            { from, to, startY: 90, endY: 184 },
            { from: to, to: from, startY: 184, endY: 90 },
        ]);
        for (const points of [path, reverse]) {
            assert.strictEqual(points[2][1], points[3][1]);
            assert.ok(points[2][1] < middle.y || points[2][1] > middle.y + middle.height);
        }
        assert.deepStrictEqual(path[0], [from.x + from.width, 90]);
        assert.deepStrictEqual(path.at(-1), [to.x, 184]);
        assert.deepStrictEqual(reverse[0], [to.x, 184]);
        assert.deepStrictEqual(reverse.at(-1), [from.x + from.width, 90]);
    });

    it('widens congested gutters and keeps overlapping vertical segments on separate tracks', function () {
        const from = { column: 0, x: 24, y: 24, width: 220, height: 310 };
        const to = { column: 1, x: 308, y: 40, width: 220, height: 310 };
        const originalX = to.x;
        const edges = Array.from({ length: 10 }, (_, index) => ({
            from, to, startY: 60 + index, endY: 200 + index,
        }));
        edges.push({ from, to, startY: 260, endY: 290 });
        const { paths } = routeLayoutEdges([from, to], edges);
        const lanes = paths.slice(0, 10).map(points => points[1][0]).sort((a, b) => a - b);
        assert.ok(to.x > originalX);
        assert.ok(lanes.every((lane, index) => index === 0 || lane - lanes[index - 1] >= 10));
        assert.ok(lanes[0] > from.x + from.width && lanes.at(-1) < to.x);
        assert.ok(lanes.includes(paths.at(-1)[1][0]));
        assert.ok(paths.every(points => points.at(-1)[0] === to.x));
    });

    it('keeps same-column routes outside the widest card when the outer gutter is busy', function () {
        const from = { column: 0, x: 24, y: 24, width: 220, height: 110 };
        const to = { column: 0, x: 24, y: 160, width: 200, height: 110 };
        const edges = Array.from({ length: 10 }, (_, index) => ({
            from, to, startY: 60 + index, endY: 200 + index,
        }));
        const { paths } = routeLayoutEdges([from, to], edges);
        assert.ok(paths.every(points => points[1][0] > from.x + from.width));
        assert.strictEqual(new Set(paths.map(points => points[1][0])).size, 10);
    });

    it('keeps duplicate snapshots and clears only the updated source when field order changes', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        const other = '/boat/other';
        store.updateLayout(layout());
        store.updateLayout(layout(other));
        store.updateSample('/boat/feedback', sample([1, 2]));
        assert.strictEqual(store.updateLayout(layout()), false);
        assert.strictEqual(store.sources.get('/boat/controller').revision, 1);
        assert.deepStrictEqual(store.sources.get('/boat/controller').samples.get('base-state').values, [1, 2]);
        const reordered = layout();
        reordered.revision = 2;
        reordered.interfaces[0].layout.fields[0].offset = 1;
        reordered.interfaces[0].layout.fields[1].offset = 0;
        store.updateLayout(reordered);
        assert.strictEqual(store.sources.get('/boat/controller').samples.size, 0);
        assert.deepStrictEqual(store.sources.get(other).samples.get('base-state').values, [1, 2]);
    });

    it('rejects malformed layouts and samples and copies CBOR typed arrays', function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        store.updateLayout(layout());
        const entry = store.sources.get('/boat/controller');
        assert.strictEqual(store.updateSample('/boat/feedback', sample([1])), false);
        assert.strictEqual(store.updateLayout({ source: '/boat/controller', interfaces: [{}] }), false);
        assert.deepStrictEqual(entry.layout, layout());
        const values = new Float64Array([1, NaN]);
        store.updateSample('/boat/feedback', sample(values, 2147483647));
        values[0] = 99;
        const received = entry.samples.get('base-state');
        assert.deepStrictEqual(received.values, [1, null]);
        assert.strictEqual(received.stamp_ns, '2147483647000000001');
    });

    it('shares the retained stream and replays all sources to a second widget', function () {
        const subscription = { unsubscribe: spy() };
        const service = { subscribeRaw: spy(() => subscription) };
        const configuration = { adapterId: 'ros2', endpoint: { topic: '/boat/rpp_layout', nativeMessageType: GRAPH_TYPE } };
        const first = subscribeToLayouts(service, configuration, spy());
        const [endpoint, callback, options] = service.subscribeRaw.calls[0];
        assert.strictEqual(endpoint.endpoint.nativeMessageType, GRAPH_TYPE);
        assert.deepStrictEqual(options, { replayRetained: true });
        callback(scriptGraph('/boat/controller'));
        callback(scriptGraph('/boat/estimator'));
        const restarted = scriptGraph('/boat/controller');
        restarted.revision = 0;
        restarted.bindings = [];
        callback(restarted);
        const receive = spy();
        const second = subscribeToLayouts(service, configuration, receive);
        assert.strictEqual(service.subscribeRaw.calls.length, 1);
        assert.deepStrictEqual(receive.calls.map(([message]) => message.source), ['/boat/controller', '/boat/estimator']);
        assert.deepStrictEqual(receive.calls[0][0], restarted);
        first.unsubscribe();
        assert.strictEqual(subscription.unsubscribe.calls.length, 0);
        second.unsubscribe();
        assert.strictEqual(subscription.unsubscribe.calls.length, 1);
    });

    it('decodes an estimate only against its advertised layout revision and tangent width', function () {
        const graph = scriptGraph();
        const topic = '/boat/estimate';
        graph.ports.push(graphPort('estimate', 2, [
            { name: 'x', offset: 0, width: 1, coordinate_kind: 1 },
            { name: 'orientation', offset: 1, width: 4, coordinate_kind: 3 },
        ], topic, ESTIMATE_TYPE));
        const store = new LayoutGraphStore('/boat/rpp_layout');
        store.updateLayout(graph, GRAPH_TYPE);
        const message = {
            layout_revision: '1',
            stamp: { sec: 1, nanosec: 2 },
            state: new Float64Array([2, 0, 0, 0, 1]),
            covariance: new Float64Array([
                1, 0, 0, 0,
                0, 2, 0, 0,
                0, 0, 3, 0,
                0, 0, 0, 4,
            ]),
        };
        assert.strictEqual(store.updateSample(topic, { ...message, layout_revision: 0 }, ESTIMATE_TYPE), false);
        assert.strictEqual(store.updateSample(topic, { ...message, covariance: new Float64Array(25) }, ESTIMATE_TYPE), false);
        assert.strictEqual(store.updateSample(topic, message, ESTIMATE_TYPE), true);
        const estimate = store.sources.get(graph.source).samples.get('estimate');
        assert.deepStrictEqual(estimate.values, [2, 0, 0, 0, 1]);
        assert.deepStrictEqual(estimate.covariance_diagonal, [1, 2, 3, 4]);
    });

    it('subscribes to advertised live samples and estimator estimates and cleans up on removal', async function () {
        const store = new LayoutGraphStore('/boat/rpp_layout');
        store.updateLayout(layout());
        store.updateLayout(layout('/boat/estimator'));
        store.updateLayout(layout('/boat/goal', '/boat/goals'));
        const graph = scriptGraph();
        graph.ports.push(graphPort('estimate', 2, [{ name: 'x', offset: 0, width: 1 }],
            '/boat/estimate', ESTIMATE_TYPE));
        store.updateLayout(graph, GRAPH_TYPE);
        const layoutSubscription = { unsubscribe: spy() };
        const endpointService = {
            discoverEndpoints: spy(async () => [
                { id: '/boat/feedback', messageType: SAMPLE_TYPE },
                { id: '/boat/goals', messageType: 'rpp_ros_interfaces/msg/NumericGoal' },
                { id: '/boat/estimate', messageType: 'rpp_ros_interfaces/EstimatorEstimate' },
            ]),
            subscribeRaw: spy(() => ({ unsubscribe: spy() })),
        };
        const ctx = loadFunctions('layoutinspector', [
            'rawConfiguration', 'disconnect', 'discoverTopics', 'syncSampleSubscriptions', 'refreshStreams', 'onWidgetRemoved',
        ], {
            layoutSubscription, subscribedLayoutType: null, endpointService, store, liveMessageType, liveStreamKey,
            adapterConfiguration: { adapterId: 'ros2', values: {} }, connectedAdapter: {},
            disposed: false, generation: 0, discovery: null, publisherCount: null, discoveryError: '',
            sampleTopics: new Set(), sampleSubscriptions: new Map(),
            renderTimer: 10, publisherTimer: 11,
            window: { clearInterval: spy(), removeEventListener: spy() },
            graph: { destroy: spy() },
        });
        await ctx.refreshStreams();
        const [[configuration, onSample], [estimateConfiguration, onEstimate]] = endpointService.subscribeRaw.calls;
        assert.deepStrictEqual(plain(configuration.endpoint), { topic: '/boat/feedback', nativeMessageType: SAMPLE_TYPE });
        assert.deepStrictEqual(plain(estimateConfiguration.endpoint), { topic: '/boat/estimate', nativeMessageType: ESTIMATE_TYPE });
        assert.strictEqual(endpointService.subscribeRaw.calls.length, 2);
        onSample(sample([1, 2]));
        assert.deepStrictEqual(store.sources.get('/boat/estimator').samples.get('base-state').values, [1, 2]);
        onEstimate({ stamp: { sec: 1, nanosec: 0 }, layout_revision: 1, state: [3], covariance: [4] });
        assert.deepStrictEqual(store.sources.get(graph.source).samples.get('estimate').values, [3]);
        const subscription = ctx.sampleSubscriptions.get(liveStreamKey('/boat/feedback', SAMPLE_TYPE));
        const estimateSubscription = ctx.sampleSubscriptions.get(liveStreamKey('/boat/estimate', ESTIMATE_TYPE));
        ctx.onWidgetRemoved({ uniqueID: '{uniqueID}' });
        assert.strictEqual(subscription.unsubscribe.calls.length, 1);
        assert.strictEqual(estimateSubscription.unsubscribe.calls.length, 1);
        assert.strictEqual(layoutSubscription.unsubscribe.calls.length, 1);
        onSample(sample([3, 4]));
        assert.deepStrictEqual(store.sources.get('/boat/estimator').samples.get('base-state').values, [1, 2]);
        assert.deepStrictEqual(ctx.window.clearInterval.calls, [[10], [11]]);
        assert.strictEqual(ctx.graph.destroy.calls.length, 1);
    });
});
