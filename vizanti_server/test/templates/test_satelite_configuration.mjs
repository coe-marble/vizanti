import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import { applyRotation } from '../../public/js/modules/adapters/tf_ros.js';
import { createEndpointConfiguration } from '../../public/js/modules/endpoint_configuration_editor.js';
import * as guiMessages from '../../public/js/modules/gui_messages.js';
import { withDocument } from './endpoint_test_helpers.mjs';
import { createEndpointFixture, registerActionCheckbox, registerStopMenu } from './satelite_test_helpers.mjs';
import { loadFunctions, plain, spy } from './plugin_harness.mjs';

const formats = [
    'geometry_msgs/msg/Pose',
    'geometry_msgs/msg/PoseStamped',
    'sensor_msgs/msg/NavSatFix',
];
const point = { x: 12, y: -3, z: 2 };
const lla = { latitude: 45, longitude: 16, altitude: 120 };

function arrangeWidget(endpointService, topicEditor, actionEditor, document) {
    const checkbox = document.createElement('input');
    const ctx = loadFunctions('satelite', [
        'getGotoPointEditor', 'getGotoPointConfiguration', 'getGotoPose', 'updateStopGotoPointAvailability', 'cancelGotoAction', 'stopGotoPoint', 'publishGotoPoint',
        'updateGotoPointAvailability', 'updateGotoEndpointConfigurationVisibility', 'syncGotoVehicleSelection',
    ], {
        endpointService, guiMessages, setTimeout,
        gotoTopicEndpointConfigurationEditor: topicEditor,
        gotoActionEndpointConfigurationEditor: actionEditor,
        useGotoAction: false, gotoActionSequence: 0, activeGotoAction: null, gotoReplacementPending: false,
            stopGotoPointAction: { classList: { toggle: spy() }, setAttribute: spy(), title: '',
            listeners: {}, addEventListener(type, callback) { this.listeners[type] = callback; } }, useGotoActionBox: checkbox,
        gotoTopicOptions: { style: {} }, gotoTopicEndpointConfigurationContainer: { style: {} },
        gotoActionEndpointConfigurationContainer: { style: {} }, gotoEndpointHeading: {},
        gotoPointAction: { classList: { toggle: spy() }, setAttribute: spy(), title: '' },
        tf: { fixed_frame: 'map' }, map_fix: { frameId: 'earth' },
        status: { setError: spy(), setOK: spy() }, saveSettings: spy(),
    });
    registerActionCheckbox(ctx);
    registerStopMenu(ctx);
    ctx.closeContextMenu = spy();
    return ctx;
}

async function makeEditor(fixture, document, mode, namespace, endpointType = 'topic', robotNamespace = namespace, robotFrame = undefined, selectRobot = true) {
    const container = document.createElement('div');
    const defaultAction = loadFunctions('satelite', ['defaultGotoActionConfiguration']).defaultGotoActionConfiguration();
    const endpointConfiguration = endpointType === 'action'
        ? plain(defaultAction.endpointConfiguration)
        : { endpointMode: 'manual', manualEndpointId: 'destination', outputMessageId: formats[2] };
    const editor = createEndpointConfiguration({
        container, endpointService: fixture.endpointService, endpointType,
        guiMessageType: endpointType === 'topic' ? guiMessages.GUI_MESSAGE_TYPE.NAVIGATION_TARGET : undefined,
        configuration: {
            mode, robotModelId: '', endpointConfiguration,
            manualAdapterConfiguration: { adapterId: 'ros2', values: { namespace: mode === 'manual' ? namespace : '/wrong_manual_namespace' } },
        },
        getRobotModels: () => [{ id: 'robot-a', name: 'Alpha', adapterConfiguration: { adapterId: 'ros2', values: { namespace: robotNamespace, tfFrame: robotFrame } } }],
    });
    await editor.refresh();
    if (mode === 'robotmodel') {
        assert.equal(editor.activeConfiguration, null);
        if (selectRobot) await editor.selectRobotModel('robot-a');
    }
    return { editor, container };
}

function findField(container, label) {
    for (const child of container.children || []) {
        if (child.tagName === 'label' && child.textContent === label) return child.parentNode.children[1];
        const nested = findField(child, label);
        if (nested) return nested;
    }
    return null;
}

function assertNativePayload(type, message) {
    const pose = type === formats[0] ? message : message.pose;
    if (type === formats[2]) {
        assert.equal(message.header.frame_id, 'earth');
        assert.equal(message.latitude, 45);
        assert.equal(message.longitude, 16);
        assert.equal(message.altitude, 120);
        assert.deepEqual(message.position_covariance, Array(9).fill(0));
    } else {
        assert.deepEqual(pose.position, point);
        assert.deepEqual(pose.orientation, { x: 0, y: 0, z: 0, w: 1 });
        if (type === formats[1]) {
            assert.equal(message.header.frame_id, 'map');
            assert(Number.isInteger(message.header.stamp.sec));
        } else {
            assert.equal(message.header, undefined);
        }
    }
}

describe('Satellite configuration and dispatch matrix', function () {
    for (const mode of ['manual', 'robotmodel']) {
        for (const namespace of ['alpha', '/alpha']) {
            for (const type of formats) {
                it(`${mode}: selects and publishes ${type} with namespace ${namespace}`, async function () {
                    await withDocument(async ({ document }) => {
                        const fixture = createEndpointFixture();
                        const { editor, container } = await makeEditor(fixture, document, mode, namespace);
                        const messageControl = findField(container, 'Message:');
                        assert(messageControl);
                        assert.deepEqual(messageControl.children.map(option => option.value).sort(), formats.slice().sort());
                        messageControl.value = type;
                        await messageControl.listeners.change();
                        const ctx = arrangeWidget(fixture.endpointService, editor, null, document);
                        await ctx.publishGotoPoint(lla, point);
                        assert.equal(ctx.status.setError.calls.length, 0);
                        assert.equal(fixture.operations.length, 0);
                        assert.equal(fixture.publications.length, 1);
                        const { options, message } = fixture.publications[0];
                        assert.equal(options.name, '/alpha/destination');
                        assert.equal(options.messageType, type);
                        assertNativePayload(type, plain(message));
                    });
                });
            }
        }

        it(`${mode}: action checkbox dispatches the configured NavigateToPose action`, async function () {
            await withDocument(async ({ document }) => {
                const fixture = createEndpointFixture();
                const { editor: topicEditor } = await makeEditor(fixture, document, mode, 'alpha');
                const { editor: actionEditor, container } = await makeEditor(fixture, document, mode, 'alpha', 'action');
                assert.equal(findField(container, 'Action Type:').value, 'nav2_msgs/action/NavigateToPose');
                const actionName = findField(container, 'Action:');
                actionName.value = 'custom_navigate_to_pose';
                await actionName.listeners.input();
                const ctx = arrangeWidget(fixture.endpointService, topicEditor, actionEditor, document);
                ctx.useGotoActionBox.checked = true;
                ctx.useGotoActionBox.listeners.change();
                assert.equal(ctx.useGotoAction, true);
                assert.equal(ctx.gotoActionEndpointConfigurationContainer.style.display, '');
                assert.equal(ctx.gotoTopicEndpointConfigurationContainer.style.display, 'none');
                assert.equal(ctx.saveSettings.calls.length, 1);
                const pending = ctx.publishGotoPoint(lla, point);
                const op = plain(fixture.operations[0]);
                assert.equal(op.op, 'send_action_goal');
                assert.equal(op.action, '/alpha/custom_navigate_to_pose');
                assert.equal(op.action_type, 'nav2_msgs/action/NavigateToPose');
                assert.equal(op.args.pose.header.frame_id, 'map');
                assert.deepEqual(op.args.pose.pose.position, point);
                assert.equal(op.args.behavior_tree, '');
                fixture.receive({ op: 'action_feedback', id: op.id, action: op.action, values: {} });
                fixture.receive({ op: 'action_result', id: op.id, action: op.action, status: 4, values: {} });
                await pending;
                assert.equal(ctx.status.setError.calls.length, 0);
                assert.equal(ctx.status.setOK.calls.slice(-1)[0][0], 'Go To Point completed.');
                assert.equal(fixture.publications.length, 0);
                ctx.useGotoActionBox.checked = false;
                ctx.useGotoActionBox.listeners.change();
                await ctx.publishGotoPoint(lla, point);
                assert.equal(fixture.operations.length, 1);
                assert.equal(fixture.publications.length, 1);
            });
        });
    }

    for (const endpointType of ['topic', 'action']) {
        it(`Robot Model ${endpointType}: deselection blocks dispatch until another vehicle is selected`, async function () {
            await withDocument(async ({ document }) => {
                const fixture = createEndpointFixture();
                const { editor } = await makeEditor(fixture, document, 'robotmodel', '/alpha', endpointType);
                const ctx = arrangeWidget(fixture.endpointService, endpointType === 'topic' ? editor : null, endpointType === 'action' ? editor : null, document);
                ctx.useGotoActionBox.checked = endpointType === 'action';
                ctx.useGotoActionBox.listeners.change();
                await ctx.syncGotoVehicleSelection(null);
                assert.equal(editor.value.robotModelId, '');
                assert.equal(ctx.getGotoPointConfiguration(), null);
                await ctx.publishGotoPoint(lla, point);
                assert.equal(fixture.publications.length, 0);
                assert.equal(fixture.operations.length, 0);
                assert.equal(ctx.status.setError.calls[0][0], 'No Go To Point endpoint configured.');
                await ctx.syncGotoVehicleSelection({ id: 'robot-a' });
                assert(ctx.getGotoPointConfiguration().endpoint);
            });
        });
    }
});


describe('Satellite transitions within one widget', function () {
    for (const type of formats) {
        it(`${type}: Robot Model topic → Manual topic → Manual action → Robot Model action → Robot Model topic`, async function () {
            await withDocument(async ({ document }) => {
                const fixture = createEndpointFixture();
                const topic = await makeEditor(fixture, document, 'robotmodel', '/alpha');
                const action = await makeEditor(fixture, document, 'manual', 'charlie', 'action', '/alpha');
                const ctx = arrangeWidget(fixture.endpointService, topic.editor, action.editor, document);
                const messageControl = findField(topic.container, 'Message:');
                messageControl.value = type;
                await messageControl.listeners.change();

                // Establish that the Robot Model endpoint actually publishes first.
                await ctx.publishGotoPoint(lla, point);
                assert.equal(fixture.publications.length, 1);
                assert.equal(fixture.publications[0].options.name, '/alpha/destination');
                assert.equal(fixture.publications[0].options.messageType, type);
                assertNativePayload(type, plain(fixture.publications[0].message));

                // Use the Configuration dropdown and edit the namespace and topic,
                // without rebuilding the editors or widget between commands.
                const topicMode = findField(topic.container, 'Configuration:');
                topicMode.value = 'manual';
                await topicMode.listeners.change();
                const namespace = findField(topic.container, 'Namespace:');
                namespace.value = 'bravo';
                await namespace.listeners.input();
                // The manual input sits beside the manual-address checkbox.
                const manualTopic = findManualInput(topic.container, 'Topic name');
                manualTopic.value = 'manual_destination';
                await manualTopic.listeners.input();
                await ctx.publishGotoPoint(lla, point);
                assert.equal(fixture.publications.length, 2);
                assert.equal(fixture.publications[1].options.name, '/bravo/manual_destination');
                assert.equal(fixture.publications[1].options.messageType, type);
                assertNativePayload(type, plain(fixture.publications[1].message));
                assert.equal(fixture.operations.length, 0);

                // Switch the same widget to its independently configured Manual action.
                const manualAction = findField(action.container, 'Action:');
                manualAction.value = 'manual_navigate_to_pose';
                await manualAction.listeners.input();
                ctx.useGotoActionBox.checked = true;
                ctx.useGotoActionBox.listeners.change();
                await sendAndComplete('/charlie/manual_navigate_to_pose');
                assert.equal(fixture.publications.length, 2);
                assert.equal(fixture.operations.length, 1);

                // Switch the action Configuration dropdown to Robot Model and choose
                // a vehicle. The previous manual namespace must no longer be used.
                const actionMode = findField(action.container, 'Configuration:');
                actionMode.value = 'robotmodel';
                await actionMode.listeners.change();
                assert.equal(ctx.getGotoPointConfiguration(), null);
                const actionRobot = findField(action.container, 'Robot Model:');
                actionRobot.value = 'robot-a';
                await actionRobot.listeners.change();
                await sendAndComplete('/alpha/manual_navigate_to_pose');
                assert.equal(fixture.publications.length, 2);
                assert.equal(fixture.operations.length, 2);

                // Return from action dispatch to the Robot Model topic, preserving
                // the selected Message and topic name while replacing the namespace.
                ctx.useGotoActionBox.checked = false;
                ctx.useGotoActionBox.listeners.change();
                topicMode.value = 'robotmodel';
                await topicMode.listeners.change();
                await ctx.publishGotoPoint(lla, point);
                assert.equal(fixture.publications.length, 3);
                assert.equal(fixture.publications[2].options.name, '/alpha/manual_destination');
                assert.equal(fixture.publications[2].options.messageType, type);
                assertNativePayload(type, plain(fixture.publications[2].message));
                assert.equal(fixture.operations.length, 2);
                assert.equal(ctx.status.setError.calls.length, 0);

                async function sendAndComplete(expectedEndpoint) {
                    const previousCount = fixture.operations.length;
                    const pending = ctx.publishGotoPoint(lla, point);
                    assert.equal(fixture.operations.length, previousCount + 1);
                    const operation = plain(fixture.operations[previousCount]);
                    assert.equal(operation.op, 'send_action_goal');
                    assert.equal(operation.action, expectedEndpoint);
                    assert.equal(operation.action_type, 'nav2_msgs/action/NavigateToPose');
                    assert.equal(operation.args.pose.header.frame_id, 'map');
                    assert.deepEqual(operation.args.pose.pose.position, point);
                    fixture.receive({ op: 'action_result', id: operation.id, action: operation.action, status: 4, values: {} });
                    await pending;
                    assert.equal(ctx.status.setOK.calls.slice(-1)[0][0], 'Go To Point completed.');
                }
            });
        });
    }
});

function findManualInput(container, placeholder) {
    if (container.placeholder === placeholder) return container;
    for (const child of container.children || []) {
        const found = findManualInput(child, placeholder);
        if (found) return found;
    }
    return null;
}


describe('Satellite action namespace and bridge failures', function () {
    for (const namespace of ['jetski', '/jetski']) {
        for (const actionName of ['navigate_to_pose', '/navigate_to_pose', '/jetski/navigate_to_pose']) {
            it(`calls /jetski/navigate_to_pose for namespace ${namespace} and action ${actionName}`, async function () {
                await withDocument(async ({ document }) => {
                    const fixture = createEndpointFixture();
                    const { editor, container } = await makeEditor(fixture, document, 'manual', namespace, 'action');
                    const input = findField(container, 'Action:');
                    input.value = actionName;
                    await input.listeners.input();
                    const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
                    ctx.useGotoActionBox.checked = true;
                    ctx.useGotoActionBox.listeners.change();
                    const pending = ctx.publishGotoPoint(lla, point);
                    const op = fixture.operations[0];
                    assert.equal(op.action, '/jetski/navigate_to_pose');
                    fixture.receive({ op: 'action_result', id: op.id, action: op.action, status: 4, result: true, values: {} });
                    await pending;
                    assert.equal(ctx.status.setError.calls.length, 0);
                });
            });
        }
    }

    for (const reason of ['No action server available', 'Goal rejected', 'Invalid action goal']) {
        it(`shows the bridge error instead of only status 0: ${reason}`, async function () {
            await withDocument(async ({ document }) => {
                const fixture = createEndpointFixture();
                const { editor } = await makeEditor(fixture, document, 'manual', 'jetski', 'action');
                const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
                ctx.useGotoActionBox.checked = true;
                ctx.useGotoActionBox.listeners.change();
                const pending = ctx.publishGotoPoint(lla, point);
                const op = fixture.operations[0];
                // Exact error envelope sent by rosbridge SendActionGoal._failure.
                fixture.receive({ op: 'action_result', id: op.id, action: op.action, status: 0, result: false, values: reason });
                await pending;
                assert.equal(ctx.status.setError.calls.length, 1);
                assert.equal(ctx.status.setError.calls[0][0], `Go To Point failed: Action /jetski/navigate_to_pose: ${reason}`);
            });
        });
    }
});


describe('ROS action events after reconnect', function () {
    it('attaches result handling to the replacement WebSocket', async function () {
        const fixture = createEndpointFixture();
        const configuration = fixture.endpointService.createManualConfiguration({
            endpointType: 'action', address: 'navigate_to_pose', adapterValues: { namespace: 'alpha' },
            endpointValues: { actionType: 'nav2_msgs/action/NavigateToPose' },
        });
        const first = await fixture.endpointService.runAction(configuration, {});
        const firstOp = fixture.operations[0];
        fixture.receive({ op: 'action_result', id: firstOp.id, action: firstOp.action, result: true, status: 4, values: {} });
        assert.equal((await first.result).status, 4);
        let socketCallback;
        fixture.ros.socket = { addEventListener(type, callback) { socketCallback = callback; } };
        const second = await fixture.endpointService.runAction(configuration, {});
        assert.equal(typeof socketCallback, 'function');
        const secondOp = fixture.operations[1];
        socketCallback({ data: JSON.stringify({ op: 'action_result', id: secondOp.id, action: secondOp.action, result: true, status: 4, values: {} }) });
        assert.equal((await second.result).status, 4);
    });
});


const quaternionContext = vm.createContext({});
new vm.Script(fs.readFileSync(new URL('../../public/js/lib/quaternion.min.js', import.meta.url), 'utf8')).runInContext(quaternionContext);
const Quaternion = quaternionContext.Quaternion;

function attachFrameTransforms(ctx) {
    ctx.tf.getAbsoluteTransform = spy(({ frame_id }) => {
        if (frame_id === 'jetski/map') return {
            translation: { x: 10, y: -5, z: 1 },
            rotation: new Quaternion(Math.SQRT1_2, 0, 0, Math.SQRT1_2),
        };
        if (frame_id === 'manual/map') return {
            translation: { x: 1, y: 2, z: 0 }, rotation: new Quaternion(1, 0, 0, 0),
        };
        return undefined;
    });
    ctx.tf.applyRotation = applyRotation;
}

function assertRobotFramePose(pose) {
    assert(Math.abs(pose.position.x - 2) < 1e-9);
    assert(Math.abs(pose.position.y + 2) < 1e-9);
    assert(Math.abs(pose.position.z - 1) < 1e-9);
    assert(Math.abs(pose.orientation.z + Math.SQRT1_2) < 1e-9);
    assert(Math.abs(pose.orientation.w - Math.SQRT1_2) < 1e-9);
}

describe('Satellite configured goal frames', function () {
    for (const type of formats) {
        it(`uses the Robot Model frame for ${type} without changing geodetic coordinates`, async function () {
            await withDocument(async ({ document }) => {
                const fixture = createEndpointFixture();
                const { editor, container } = await makeEditor(fixture, document, 'robotmodel', 'jetski', 'topic', 'jetski', 'jetski/map');
                const message = findField(container, 'Message:');
                message.value = type;
                await message.listeners.change();
                const ctx = arrangeWidget(fixture.endpointService, editor, null, document);
                attachFrameTransforms(ctx);
                await ctx.publishGotoPoint(lla, point);
                assert.equal(ctx.status.setError.calls.length, 0);
                const payload = plain(fixture.publications[0].message);
                if (type === formats[2]) {
                    assertNativePayload(type, payload);
                    assert.equal(ctx.tf.getAbsoluteTransform.calls.length, 0);
                } else {
                    assertRobotFramePose(type === formats[0] ? payload : payload.pose);
                    if (type === formats[1]) assert.equal(payload.header.frame_id, 'jetski/map');
                    assert.equal(ctx.tf.getAbsoluteTransform.calls[0][0].frame_id, 'jetski/map');
                }
            });
        });
    }

    it('Robot Model action → Manual action sends each goal with its own namespace and frame', async function () {
        await withDocument(async ({ document }) => {
            const fixture = createEndpointFixture();
            const { editor, container } = await makeEditor(fixture, document, 'robotmodel', 'jetski', 'action', 'jetski', 'jetski/map');
            const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
            attachFrameTransforms(ctx);
            ctx.useGotoActionBox.checked = true;
            ctx.useGotoActionBox.listeners.change();
            const robotPending = ctx.publishGotoPoint(lla, point);
            const robotOp = plain(fixture.operations[0]);
            assert.equal(robotOp.action, '/jetski/navigate_to_pose');
            assert.equal(robotOp.args.pose.header.frame_id, 'jetski/map');
            assertRobotFramePose(robotOp.args.pose.pose);
            fixture.receive({ op: 'action_result', id: robotOp.id, action: robotOp.action, status: 4, result: true, values: {} });
            await robotPending;

            const mode = findField(container, 'Configuration:');
            mode.value = 'manual';
            await mode.listeners.change();
            const namespace = findField(container, 'Namespace:');
            namespace.value = '/manual_vehicle';
            await namespace.listeners.input();
            const frame = findField(container, 'TF frame:');
            frame.value = 'manual/map';
            await frame.listeners.input();
            // Deselecting the robot must leave this Manual action callable.
            await ctx.syncGotoVehicleSelection(null);
            assert.equal(editor.value.mode, 'manual');
            const manualPending = ctx.publishGotoPoint(lla, point);
            const manualOp = plain(fixture.operations[1]);
            assert.equal(manualOp.action, '/manual_vehicle/navigate_to_pose');
            assert.equal(manualOp.args.pose.header.frame_id, 'manual/map');
            assert.deepEqual(manualOp.args.pose.pose.position, { x: 11, y: -5, z: 2 });
            assert.deepEqual(manualOp.args.pose.pose.orientation, { x: 0, y: 0, z: 0, w: 1 });
            fixture.receive({ op: 'action_result', id: manualOp.id, action: manualOp.action, status: 4, result: true, values: {} });
            await manualPending;
            assert.equal(fixture.operations.length, 2);
            assert.equal(fixture.publications.length, 0);
            assert.equal(ctx.status.setError.calls.length, 0);
        });
    });

    it('blocks an action when the configured frame transform is unavailable', async function () {
        await withDocument(async ({ document }) => {
            const fixture = createEndpointFixture();
            const { editor } = await makeEditor(fixture, document, 'robotmodel', 'jetski', 'action', 'jetski', 'missing/map');
            const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
            attachFrameTransforms(ctx);
            ctx.useGotoActionBox.checked = true;
            ctx.useGotoActionBox.listeners.change();
            await ctx.publishGotoPoint(lla, point);
            assert.equal(fixture.operations.length, 0);
            assert.equal(ctx.status.setError.calls[0][0], 'Go To Point failed: No transform from map to configured frame missing/map.');
        });
    });
});


describe('Satellite endpoint editing before selecting a robot', function () {
    for (const type of [...formats, 'action']) {
        it(`${type}: edits fields with no robot, preserves them after deselection, and switches to Manual`, async function () {
            await withDocument(async ({ document }) => {
                const fixture = createEndpointFixture();
                const endpointType = type === 'action' ? 'action' : 'topic';
                const { editor, container } = await makeEditor(fixture, document, 'robotmodel', '/alpha', endpointType, '/alpha', undefined, false);
                const ctx = arrangeWidget(fixture.endpointService, endpointType === 'topic' ? editor : null, endpointType === 'action' ? editor : null, document);
                ctx.useGotoActionBox.checked = type === 'action';
                ctx.useGotoActionBox.listeners.change();
                assert.equal(editor.activeConfiguration, null);
                if (endpointType === 'topic') {
                    const message = findField(container, 'Message:');
                    assert(message, 'Message must render before a robot is selected');
                    assert.deepEqual(message.children.map(option => option.value).sort(), formats.slice().sort());
                    message.value = type;
                    await message.listeners.change();
                } else {
                    assert.equal(findField(container, 'Action Type:').value, 'nav2_msgs/action/NavigateToPose');
                }
                const address = findManualInput(container, endpointType === 'topic' ? 'Topic name' : 'Action name');
                assert(address, 'Endpoint address must render before a robot is selected');
                address.value = 'configured_before_selection';
                await address.listeners.input();
                assert.equal(editor.activeConfiguration, null);
                await ctx.publishGotoPoint(lla, point);
                assert.equal(fixture.publications.length, 0);
                assert.equal(fixture.operations.length, 0);
                assert.equal(ctx.status.setError.calls.length, 1);

                await editor.selectRobotModel('robot-a');
                await sendAndCheck('/alpha/configured_before_selection');
                const saved = plain(editor.value.endpointConfiguration);
                await ctx.syncGotoVehicleSelection(null);
                assert.equal(editor.activeConfiguration, null);
                assert.deepEqual(plain(editor.value.endpointConfiguration), saved);
                assert.equal(findManualInput(container, endpointType === 'topic' ? 'Topic name' : 'Action name').value, 'configured_before_selection');
                if (endpointType === 'topic') assert.equal(findField(container, 'Message:').value, type);
                else assert.equal(findField(container, 'Action Type:').value, 'nav2_msgs/action/NavigateToPose');

                const mode = findField(container, 'Configuration:');
                mode.value = 'manual';
                await mode.listeners.change();
                const namespace = findField(container, 'Namespace:');
                namespace.value = 'manual_robot';
                await namespace.listeners.input();
                await sendAndCheck('/manual_robot/configured_before_selection');
                assert.equal(ctx.status.setError.calls.length, 1, 'Only the attempted send without a robot should fail');

                async function sendAndCheck(expectedAddress) {
                    const previousOperations = fixture.operations.length;
                    const previousPublications = fixture.publications.length;
                    const pending = ctx.publishGotoPoint(lla, point);
                    if (endpointType === 'action') {
                        assert.equal(fixture.operations.length, previousOperations + 1);
                        const operation = fixture.operations[previousOperations];
                        assert.equal(operation.action, expectedAddress);
                        assert.equal(operation.action_type, 'nav2_msgs/action/NavigateToPose');
                        fixture.receive({ op: 'action_result', id: operation.id, action: operation.action, status: 4, result: true, values: {} });
                    }
                    await pending;
                    if (endpointType === 'topic') {
                        assert.equal(fixture.publications.length, previousPublications + 1);
                        const publication = fixture.publications[previousPublications];
                        assert.equal(publication.options.name, expectedAddress);
                        assert.equal(publication.options.messageType, type);
                        assertNativePayload(type, plain(publication.message));
                    }
                }
            });
        });
    }
});


describe('Satellite right-click action cancellation', function () {
    function enableAction(ctx) {
        ctx.useGotoActionBox.checked = true;
        ctx.useGotoActionBox.listeners.change();
    }

    function complete(fixture, op, status = 5) {
        fixture.receive({ op: 'action_result', id: op.id, action: op.action, result: true, status, values: {} });
    }

    for (const mode of ['manual', 'robotmodel']) {
        it(`${mode}: right-click Stop cancels the original goal after selection and mode changes`, async function () {
            await withDocument(async ({ document }) => {
                const fixture = createEndpointFixture();
                const { editor, container } = await makeEditor(fixture, document, mode, '/alpha', 'action');
                const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
                enableAction(ctx);
                ctx.updateStopGotoPointAvailability();
                assert.equal(ctx.stopGotoPointAction.setAttribute.calls.slice(-1)[0][1], 'true');
                const pending = ctx.publishGotoPoint(lla, point);
                await new Promise(resolve => setImmediate(resolve));
                const goal = plain(fixture.operations[0]);
                assert.equal(ctx.stopGotoPointAction.setAttribute.calls.slice(-1)[0][1], 'false');
                if (mode === 'manual') {
                    const namespace = findField(container, 'Namespace:');
                    namespace.value = '/other_robot';
                    await namespace.listeners.input();
                }
                await ctx.syncGotoVehicleSelection(null);
                ctx.useGotoActionBox.checked = false;
                ctx.useGotoActionBox.listeners.change();
                ctx.stopGotoPointAction.listeners.click();
                await new Promise(resolve => setImmediate(resolve));
                assert.equal(ctx.closeContextMenu.calls.length, 1);
                assert.equal(fixture.operations.length, 2);
                const cancel = plain(fixture.operations[1]);
                assert.deepEqual(cancel, { op: 'cancel_action_goal', id: goal.id, action: '/alpha/navigate_to_pose' });
                assert.equal(ctx.activeGotoAction.cancelRequested, true);
                assert.equal(ctx.stopGotoPointAction.setAttribute.calls.slice(-1)[0][1], 'true');
                // Duplicate clicks cannot send another cancellation request.
                ctx.stopGotoPointAction.listeners.click();
                assert.equal(fixture.operations.length, 2);
                complete(fixture, goal);
                await pending;
                assert.equal(ctx.activeGotoAction, null);
                assert.equal(ctx.status.setOK.calls.slice(-1)[0][0], 'Go To Point cancelled.');
                assert.equal(ctx.status.setError.calls.length, 0);
                await ctx.stopGotoPoint();
                assert.equal(fixture.operations.length, 2);
            });
        });
    }

    it('queues Stop during submission and cancels when the handle arrives', async function () {
        await withDocument(async ({ document }) => {
            const fixture = createEndpointFixture();
            const { editor } = await makeEditor(fixture, document, 'manual', 'alpha', 'action');
            const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
            enableAction(ctx);
            const pending = ctx.publishGotoPoint(lla, point);
            assert.equal(ctx.activeGotoAction.handle, null);
            ctx.stopGotoPointAction.listeners.click();
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(fixture.operations[1].op, 'cancel_action_goal');
            assert.equal(fixture.operations[1].id, fixture.operations[0].id);
            complete(fixture, fixture.operations[0]);
            await pending;
            assert.equal(ctx.activeGotoAction, null);
            assert.equal(ctx.status.setError.calls.length, 0);
        });
    });

    it('keeps the action tracked and allows retry when cancellation cannot be sent', async function () {
        await withDocument(async ({ document }) => {
            const fixture = createEndpointFixture();
            const { editor } = await makeEditor(fixture, document, 'manual', 'alpha', 'action');
            const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
            enableAction(ctx);
            const pending = ctx.publishGotoPoint(lla, point);
            await new Promise(resolve => setImmediate(resolve));
            const send = fixture.ros.callOnConnection;
            fixture.ros.callOnConnection = () => { throw new Error('connection unavailable'); };
            assert.equal(await ctx.stopGotoPoint(), false);
            assert(ctx.activeGotoAction);
            assert.equal(ctx.activeGotoAction.cancelRequested, false);
            assert.equal(ctx.stopGotoPointAction.setAttribute.calls.slice(-1)[0][1], 'false');
            assert.equal(ctx.status.setError.calls[0][0], 'Could not stop Go To Point: connection unavailable');
            fixture.ros.callOnConnection = send;
            assert.equal(await ctx.stopGotoPoint(), true);
            complete(fixture, fixture.operations[0]);
            await pending;
            assert.equal(ctx.activeGotoAction, null);
        });
    });

    it('cancels a replaced goal and ignores its late result while the new goal runs', async function () {
        await withDocument(async ({ document }) => {
            const fixture = createEndpointFixture();
            const { editor } = await makeEditor(fixture, document, 'manual', 'alpha', 'action');
            const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
            enableAction(ctx);
            const timers = [];
            ctx.setTimeout = (callback, milliseconds) => timers.push({ callback, milliseconds });
            const first = ctx.publishGotoPoint(lla, point);
            await new Promise(resolve => setImmediate(resolve));
            const firstGoal = plain(fixture.operations[0]);
            const second = ctx.publishGotoPoint(lla, { x: 22, y: 33 });
            await new Promise(resolve => setImmediate(resolve));
            assert.deepEqual(fixture.operations.map(op => op.op), ['send_action_goal', 'cancel_action_goal']);
            assert.equal(timers.length, 1);
            assert.equal(timers[0].milliseconds, 1000);
            timers[0].callback();
            await new Promise(resolve => setImmediate(resolve));
            assert.deepEqual(fixture.operations.map(op => op.op), ['send_action_goal', 'cancel_action_goal', 'send_action_goal']);
            const secondGoal = plain(fixture.operations[2]);
            assert.equal(fixture.operations[1].id, firstGoal.id);
            assert.notEqual(firstGoal.id, secondGoal.id);
            assert.deepEqual(secondGoal.args.pose.pose.position, { x: 22, y: 33, z: 0 });
            const current = ctx.activeGotoAction;
            complete(fixture, firstGoal);
            await first;
            assert.strictEqual(ctx.activeGotoAction, current);
            assert.equal(ctx.stopGotoPointAction.setAttribute.calls.slice(-1)[0][1], 'false');
            await ctx.stopGotoPoint();
            assert.equal(fixture.operations[3].id, secondGoal.id);
            complete(fixture, secondGoal);
            await second;
            assert.equal(ctx.activeGotoAction, null);
            assert.equal(ctx.status.setError.calls.length, 0);
        });
    });

    it('starts only the latest replacement when several new goals arrive together', async function () {
        await withDocument(async ({ document }) => {
            const fixture = createEndpointFixture();
            const { editor } = await makeEditor(fixture, document, 'manual', 'alpha', 'action');
            const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
            enableAction(ctx);
            const timers = [];
            ctx.setTimeout = (callback, milliseconds) => timers.push({ callback, milliseconds });
            const original = ctx.publishGotoPoint(lla, point);
            await new Promise(resolve => setImmediate(resolve));
            const originalGoal = plain(fixture.operations[0]);
            const intermediate = ctx.publishGotoPoint(lla, { x: 22, y: 33 });
            const latest = ctx.publishGotoPoint(lla, { x: 44, y: 55 });
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(fixture.operations.filter(op => op.op === 'send_action_goal').length, 1);
            assert.equal(timers.length, 1);
            assert.equal(timers[0].milliseconds, 1000);
            timers[0].callback();
            await new Promise(resolve => setImmediate(resolve));
            const goals = fixture.operations.filter(op => op.op === 'send_action_goal');
            assert.equal(goals.length, 2);
            assert.deepEqual(plain(goals[1].args.pose.pose.position), { x: 44, y: 55, z: 0 });
            assert.equal(fixture.operations.filter(op => op.op === 'cancel_action_goal').length, 1);
            complete(fixture, originalGoal);
            await original;
            await intermediate;
            assert(ctx.activeGotoAction);
            complete(fixture, goals[1], 4);
            await latest;
            assert.equal(ctx.activeGotoAction, null);
            assert.equal(ctx.status.setOK.calls.slice(-1)[0][0], 'Go To Point completed.');
            assert.equal(ctx.status.setError.calls.length, 0);
        });
    });

    it('Stop during the one-second wait prevents the queued replacement from starting', async function () {
        await withDocument(async ({ document }) => {
            const fixture = createEndpointFixture();
            const { editor } = await makeEditor(fixture, document, 'manual', 'alpha', 'action');
            const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
            enableAction(ctx);
            const timers = [];
            ctx.setTimeout = (callback, milliseconds) => timers.push({ callback, milliseconds });
            const first = ctx.publishGotoPoint(lla, point);
            await new Promise(resolve => setImmediate(resolve));
            const originalGoal = fixture.operations[0];
            const replacement = ctx.publishGotoPoint(lla, { x: 22, y: 33 });
            await new Promise(resolve => setImmediate(resolve));
            complete(fixture, originalGoal);
            await first;
            assert.equal(ctx.activeGotoAction, null);
            assert.equal(ctx.gotoReplacementPending, true);
            assert.equal(ctx.stopGotoPointAction.setAttribute.calls.slice(-1)[0][1], 'false');
            ctx.stopGotoPointAction.listeners.click();
            timers[0].callback();
            await replacement;
            assert.equal(ctx.gotoReplacementPending, false);
            assert.equal(fixture.operations.filter(op => op.op === 'send_action_goal').length, 1);
            assert.equal(ctx.stopGotoPointAction.setAttribute.calls.slice(-1)[0][1], 'true');
        });
    });

    it('a newer goal during the delay still waits after the old action has completed cancellation', async function () {
        await withDocument(async ({ document }) => {
            const fixture = createEndpointFixture();
            const { editor } = await makeEditor(fixture, document, 'manual', 'alpha', 'action');
            const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
            enableAction(ctx);
            const timers = [];
            ctx.setTimeout = (callback, milliseconds) => timers.push({ callback, milliseconds });
            const first = ctx.publishGotoPoint(lla, point);
            await new Promise(resolve => setImmediate(resolve));
            const originalGoal = fixture.operations[0];
            const intermediate = ctx.publishGotoPoint(lla, { x: 22, y: 33 });
            await new Promise(resolve => setImmediate(resolve));
            complete(fixture, originalGoal);
            await first;
            const latest = ctx.publishGotoPoint(lla, { x: 44, y: 55 });
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(timers.length, 2);
            assert.equal(timers[1].milliseconds, 1000);
            timers[0].callback();
            await intermediate;
            assert.equal(fixture.operations.filter(op => op.op === 'send_action_goal').length, 1);
            timers[1].callback();
            await new Promise(resolve => setImmediate(resolve));
            const newGoal = fixture.operations.filter(op => op.op === 'send_action_goal')[1];
            assert.deepEqual(plain(newGoal.args.pose.pose.position), { x: 44, y: 55, z: 0 });
            complete(fixture, newGoal, 4);
            await latest;
            assert.equal(ctx.gotoReplacementPending, false);
            assert.equal(ctx.status.setError.calls.length, 0);
        });
    });

    for (const outcome of ['complete', 'reject']) {
        it(`disables Stop when the action ${outcome === 'complete' ? 'completes' : 'is rejected'}`, async function () {
            await withDocument(async ({ document }) => {
                const fixture = createEndpointFixture();
                const { editor } = await makeEditor(fixture, document, 'manual', 'alpha', 'action');
                const ctx = arrangeWidget(fixture.endpointService, null, editor, document);
                enableAction(ctx);
                const pending = ctx.publishGotoPoint(lla, point);
                const goal = fixture.operations[0];
                if (outcome === 'complete') complete(fixture, goal, 4);
                else fixture.receive({ op: 'action_result', id: goal.id, action: goal.action, result: false, status: 0, values: 'Goal rejected' });
                await pending;
                assert.equal(ctx.activeGotoAction, null);
                assert.equal(ctx.stopGotoPointAction.setAttribute.calls.slice(-1)[0][1], 'true');
                await ctx.stopGotoPoint();
                assert.equal(fixture.operations.length, 1);
            });
        });
    }
});
