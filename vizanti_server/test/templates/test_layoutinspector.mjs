import assert from 'assert';
import { LayoutGraphStore, parseLayoutTopics } from '../../public/js/modules/layout_graph_model.js';
import { runTemplateContract } from './template_test_helpers.mjs';
import { element, loadFunctions, plain, spy } from './plugin_harness.mjs';

function layout() {
    return {
        state: [{ name: 'base', layout: { value_count: 2, fields: [
            { name: 'x', offset: 0, width: 1 }, { name: 'y', offset: 1, width: 1 },
        ] } }],
        command: [], controllers: [], goals: [],
    };
}

function sample(values, sec = 1) {
    return { interface_name: 'base', values, stamp: { sec, nanosec: 1 } };
}

describe('layout inspector plugin', function () {
    it('provides a native widget with persisted configuration', function () {
        runTemplateContract('layoutinspector');
    });

    it('parses a topic list without duplicating subscriptions', function () {
        assert.deepStrictEqual(parseLayoutTopics('/a/layout, /b/layout\n/a/layout'), ['/a/layout', '/b/layout']);
        assert.throws(() => parseLayoutTopics('relative/layout'), /fully qualified/);
    });

    it('isolates equal resource names across topics and accepts a restarted ROS clock', function () {
        const store = new LayoutGraphStore(['/a/layout', '/b/layout']);
        store.updateLayout('/a/layout', layout());
        store.updateLayout('/b/layout', layout());
        store.updateSample('/a/layout', 'state', sample([1, 2], 10));
        store.updateSample('/b/layout', 'state', sample([3, 4], 20));
        store.updateSample('/a/layout', 'state', sample([5, 6], 0));
        const topics = store.snapshot(2).topics;
        assert.deepStrictEqual(topics['/a/layout'].samples.state.base.values, [5, 6]);
        assert.strictEqual(topics['/a/layout'].samples.state.base.stamp_ns, '1');
        assert.deepStrictEqual(topics['/b/layout'].samples.state.base.values, [3, 4]);
    });

    it('retains duplicate layouts but clears old values when field offsets change', function () {
        const store = new LayoutGraphStore(['/a/layout']);
        store.updateLayout('/a/layout', layout());
        store.updateSample('/a/layout', 'state', sample([1, 2]));
        store.updateLayout('/a/layout', layout());
        assert.strictEqual(store.topics.get('/a/layout').revision, 1);
        assert.deepStrictEqual(store.topics.get('/a/layout').samples.state.base.values, [1, 2]);
        const reordered = layout();
        reordered.state[0].layout.fields[0].offset = 1;
        reordered.state[0].layout.fields[1].offset = 0;
        store.updateLayout('/a/layout', reordered);
        assert.strictEqual(store.topics.get('/a/layout').revision, 2);
        assert.deepStrictEqual(Object.keys(store.topics.get('/a/layout').samples.state), []);
    });

    it('rejects malformed layouts and samples without losing a valid layout', function () {
        const store = new LayoutGraphStore(['/a/layout']);
        store.updateLayout('/a/layout', layout());
        assert.strictEqual(store.updateSample('/a/layout', 'state', sample([1])), false);
        assert.strictEqual(store.updateLayout('/a/layout', { data: 'wrong topic type' }), false);
        assert.deepStrictEqual(store.topics.get('/a/layout').layout, layout());
        store.updateSample('/a/layout', 'state', sample([NaN, Infinity], 2147483647));
        const received = store.topics.get('/a/layout').samples.state.base;
        assert.deepStrictEqual(received.values, [null, null]);
        assert.strictEqual(received.stamp_ns, '2147483647000000001');
    });

    it('keeps its own latest values when rosbridge delivers CBOR typed arrays', function () {
        const store = new LayoutGraphStore(['/a/layout']);
        store.updateLayout('/a/layout', layout());
        const values = new Float64Array([1, 2]);
        assert.strictEqual(store.updateSample('/a/layout', 'state', sample(values)), true);
        values[0] = 99;
        assert.deepStrictEqual(store.topics.get('/a/layout').samples.state.base.values, [1, 2]);
    });

    function connectionContext() {
        return loadFunctions('layoutinspector', ['rawConfiguration', 'disconnect', 'connect'], {
            adapterConfiguration: { adapterId: 'ros2', values: { namespace: '/boat' } },
            modelModule: { LayoutGraphStore, parseLayoutTopics },
            endpointService: { subscribeRaw: spy(() => ({ unsubscribe: spy() })) },
            topicsInput: element('/a/layout'), staleInput: element('2'),
            disposed: false, generation: 0, subscriptions: [], topicList: [], staleAfter: 2,
            store: new LayoutGraphStore([]), configurationError: '',
            graph: { update: spy() }, status: { setError: spy(), setWarn: spy() },
            saveSettings: spy(), render: spy(), refreshPublisherInfo: spy(),
        });
    }

    it('uses the adapter for layout, state, and command subscriptions and ignores old callbacks', function () {
        const ctx = connectionContext();
        ctx.connect();
        const calls = ctx.endpointService.subscribeRaw.calls;
        assert.deepStrictEqual(calls.map(call => call[0].endpoint.topic), ['/a/layout', '/a/state', '/a/command']);
        assert.strictEqual(calls[0][0].endpoint.nativeMessageType, 'rpp_ros_interfaces/msg/ControlLayout');
        assert.deepStrictEqual(plain(calls[0][2]), { throttleRate: 0, queueLength: 1 });
        assert.deepStrictEqual(plain(calls[1][2]), { throttleRate: 100, queueLength: 1 });
        const oldCallback = calls[0][1];
        const oldSubscriptions = [...ctx.subscriptions];
        ctx.topicsInput.value = '/b/layout';
        ctx.connect();
        for (const subscription of oldSubscriptions) assert.strictEqual(subscription.unsubscribe.calls.length, 1);
        oldCallback(layout());
        assert.strictEqual(ctx.store.topics.get('/b/layout').layout, null);
        assert.strictEqual(ctx.store.topics.has('/a/layout'), false);
    });

    it('releases subscriptions and timers when the widget is removed', function () {
        const subscription = { unsubscribe: spy() };
        const ctx = loadFunctions('layoutinspector', ['disconnect', 'onWidgetRemoved'], {
            disposed: false, generation: 0, subscriptions: [subscription],
            renderTimer: 10, publisherTimer: 11,
            window: { clearInterval: spy(), removeEventListener: spy() },
            graph: { destroy: spy() },
        });
        ctx.onWidgetRemoved({ uniqueID: 'another_widget' });
        assert.strictEqual(subscription.unsubscribe.calls.length, 0);
        ctx.onWidgetRemoved({ uniqueID: '{uniqueID}' });
        assert.strictEqual(subscription.unsubscribe.calls.length, 1);
        assert.deepStrictEqual(ctx.window.clearInterval.calls, [[10], [11]]);
        assert.strictEqual(ctx.graph.destroy.calls.length, 1);
        assert.strictEqual(ctx.disposed, true);
    });
});
