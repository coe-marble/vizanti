import assert from 'assert';
import { runTemplateContract } from './template_test_helpers.mjs';
import { loadFunctions, plain, spy } from './plugin_harness.mjs';
import * as guiMessages from '../../public/js/modules/gui_messages.js';

describe('satelite plugin interactions', function () {
    it('preserves required template assets and placeholders', function () {
        runTemplateContract('satelite');
    });

    function arrange(messageMode, activeConfiguration) {
        const ctx = loadFunctions('satelite', ['getGotoPointEditor', 'getGotoPointConfiguration', 'updateGotoPointAvailability', 'clamp'], {
            gotoMessageMode: messageMode,
            useGotoAction: false,
            gotoTopicEndpointConfigurationEditor: { activeConfiguration },
            gotoPointAction: { classList: { toggle: spy() }, setAttribute: spy(), title: '' },
        });
        return { ctx };
    }

    it('disables Go To Point until its active endpoint is configured', function () {
        const { ctx } = arrange('navsatfix', null);
        ctx.updateGotoPointAvailability();
        assert.deepStrictEqual(ctx.gotoPointAction.classList.toggle.calls, [['menu-item-disabled', true]]);
        assert.deepStrictEqual(ctx.gotoPointAction.setAttribute.calls, [['aria-disabled', 'true']]);
    });

    it('disables Go To Point when the configuration has no endpoint', function () {
        const { ctx } = arrange('navsatfix', { endpoint: null });
        ctx.updateGotoPointAvailability();
        assert.deepStrictEqual(ctx.gotoPointAction.classList.toggle.calls, [['menu-item-disabled', true]]);
        assert.deepStrictEqual(ctx.gotoPointAction.setAttribute.calls, [['aria-disabled', 'true']]);
    });

    it('enables a configured PoseStamped Go To endpoint and clamps tile bounds', function () {
        const { ctx } = arrange('pose_stamped', { endpoint: { topic: '/goto' } });
        ctx.updateGotoPointAvailability();
        assert.deepStrictEqual(ctx.gotoPointAction.classList.toggle.calls, [['menu-item-disabled', false]]);
        assert.deepStrictEqual(ctx.gotoPointAction.setAttribute.calls, [['aria-disabled', 'false']]);
        assert.strictEqual(ctx.clamp(-1, 0, 4), 0);
        assert.strictEqual(ctx.clamp(8, 0, 4), 4);
        assert.strictEqual(ctx.clamp(2, 0, 4), 2);
    });

    it('switches the grouped topic and action configurations', function () {
        const ctx = loadFunctions('satelite', ['updateGotoEndpointConfigurationVisibility'], {
            useGotoAction: false, useGotoActionBox: {}, gotoTopicOptions: { style: {} },
            gotoActionEndpointConfigurationContainer: { style: {} },
            gotoTopicEndpointConfigurationContainer: { style: {} },
            gotoEndpointHeading: {}, updateGotoPointAvailability: spy(),
        });
        ctx.updateGotoEndpointConfigurationVisibility();
        assert.equal(ctx.gotoTopicEndpointConfigurationContainer.style.display, '');
        assert.equal(ctx.gotoActionEndpointConfigurationContainer.style.display, 'none');
        ctx.useGotoAction = true;
        ctx.updateGotoEndpointConfigurationVisibility();
        assert.equal(ctx.gotoTopicEndpointConfigurationContainer.style.display, 'none');
        assert.equal(ctx.gotoActionEndpointConfigurationContainer.style.display, '');
    });

    it('shows the manual origin only when requested', function () {
        const ctx = loadFunctions('satelite', ['updateFixSourceVisibility'], {
            useManualFix: true,
            useManualFixBox: { checked: false },
            manualFixSection: { style: {} },
            navSatFixInputSection: { style: {} },
        });
        ctx.updateFixSourceVisibility();
        assert.equal(ctx.useManualFixBox.checked, true);
        assert.equal(ctx.manualFixSection.style.display, '');
        assert.equal(ctx.navSatFixInputSection.style.display, 'none');
    });

    it('centers the map view on the manual origin', function () {
        const view = {
            center: { x: 14, y: -8 },
            sendUpdateEvent: spy(),
        };
        const settings = {
            view: { center: { x: 14, y: -8 } },
            save: spy(),
        };
        const ctx = loadFunctions('satelite', ['centerViewOnOrigin'], { view, settings });

        ctx.centerViewOnOrigin();

        assert.deepStrictEqual(plain(view.center), { x: 0, y: 0 });
        assert.deepStrictEqual(plain(settings.view.center), { x: 0, y: 0 });
        assert.strictEqual(settings.save.calls.length, 1);
        assert.strictEqual(view.sendUpdateEvent.calls.length, 1);
    });

    it('publishes both coordinate representations through the selected endpoint', async function () {
        const configuration = { endpoint: { topic: '/goto_pose' } };
        const endpointService = { publish: spy() };
        const ctx = loadFunctions('satelite', ['getGotoPointEditor', 'getGotoPointConfiguration', 'getGotoPose', 'updateStopGotoPointAvailability', 'cancelGotoAction', 'stopGotoPoint', 'publishGotoPoint'], {
            useGotoAction: false, gotoTopicEndpointConfigurationEditor: { activeConfiguration: configuration },
            endpointService, guiMessages, tf: { fixed_frame: 'map' }, map_fix: { frameId: 'earth' },
            status: { setError: spy(), setOK: spy() },
        });
        await ctx.publishGotoPoint({ latitude: 45, longitude: 16, altitude: 120 }, { x: 12, y: -3 });
        assert.equal(ctx.status.setError.calls.length, 0);
        assert.strictEqual(endpointService.publish.calls[0][0], configuration);
        const message = plain(endpointService.publish.calls[0][1]);
        assert.equal(message.type, guiMessages.GUI_MESSAGE_TYPE.NAVIGATION_TARGET);
        assert.equal(message.pose.frameId, 'map');
        assert.deepStrictEqual(message.pose.position, { x: 12, y: -3, z: 0 });
        assert.equal(message.fix.latitude, 45);
        assert.equal(message.fix.longitude, 16);
    });

    it('reports an unconfigured Go To endpoint without publishing', async function () {
        const endpointService = { publish: spy() };
        const ctx = loadFunctions('satelite', ['getGotoPointEditor', 'getGotoPointConfiguration', 'getGotoPose', 'updateStopGotoPointAvailability', 'cancelGotoAction', 'stopGotoPoint', 'publishGotoPoint'], {
            gotoMessageMode: 'pose_stamped',
            useGotoAction: false,
            gotoTopicEndpointConfigurationEditor: { activeConfiguration: { endpoint: null } },
            endpointService,
            guiMessages: { createPoseStamped: spy() },
            status: { setError: spy(), setOK: spy() },
        });

        await ctx.publishGotoPoint({}, { x: 12, y: -3 });

        assert.strictEqual(endpointService.publish.calls.length, 0);
        assert.deepStrictEqual(ctx.status.setError.calls, [['No Go To Point endpoint configured.']]);
    });
    it('defaults action mode to Nav2 NavigateToPose', function () {
        const ctx = loadFunctions('satelite', ['defaultGotoActionConfiguration']);
        const config = plain(ctx.defaultGotoActionConfiguration());
        assert.equal(config.endpointConfiguration.manualEndpointId, 'navigate_to_pose');
        assert.equal(config.endpointConfiguration.endpointValues.actionType, 'nav2_msgs/action/NavigateToPose');
    });

    it('sends the configured action a native pose goal and reports completion', async function () {
        const configuration = { endpoint: { action: '/navigate_to_pose' } };
        const endpointService = { publish: spy(), runAction: spy(async () => ({ result: Promise.resolve({ status: 4 }) })) };
        const ctx = loadFunctions('satelite', ['getGotoPointEditor', 'getGotoPointConfiguration', 'getGotoPose', 'updateStopGotoPointAvailability', 'cancelGotoAction', 'stopGotoPoint', 'publishGotoPoint'], {
            useGotoAction: true,
            gotoActionSequence: 0, activeGotoAction: null, gotoReplacementPending: false,
            stopGotoPointAction: { classList: { toggle: spy() }, setAttribute: spy(), title: '' },
            gotoMessageMode: 'navsatfix',
            gotoActionEndpointConfigurationEditor: { activeConfiguration: configuration },
            endpointService, guiMessages,
            tf: { fixed_frame: 'map' },
            status: { setError: spy(), setOK: spy() },
        });
        await ctx.publishGotoPoint({}, { x: 12, y: -3 });
        assert.equal(endpointService.publish.calls.length, 0);
        assert.strictEqual(endpointService.runAction.calls[0][0], configuration);
        const goal = plain(endpointService.runAction.calls[0][1]);
        assert.equal(goal.pose.header.frame_id, 'map');
        assert.deepStrictEqual(goal.pose.pose.position, { x: 12, y: -3, z: 0 });
        assert.deepStrictEqual(goal.pose.pose.orientation, { x: 0, y: 0, z: 0, w: 1 });
        assert.equal(goal.behavior_tree, '');
        assert.equal(ctx.status.setError.calls.length, 0);
        assert.deepStrictEqual(ctx.status.setOK.calls.slice(-1), [['Go To Point completed.']]);
    });

    it('reports rejected action calls and unsuccessful results', async function () {
        for (const runAction of [async () => { throw new Error('rejected'); }, async () => ({ result: Promise.resolve({ status: 6 }) })]) {
            const ctx = loadFunctions('satelite', ['getGotoPose', 'updateStopGotoPointAvailability', 'cancelGotoAction', 'stopGotoPoint', 'publishGotoPoint'], {
                useGotoAction: true, gotoActionSequence: 0, activeGotoAction: null, gotoReplacementPending: false,
            stopGotoPointAction: { classList: { toggle: spy() }, setAttribute: spy(), title: '' }, gotoMessageMode: 'navsatfix',
                getGotoPointConfiguration: () => ({ endpoint: { action: '/navigate_to_pose' } }),
                endpointService: { runAction }, guiMessages, tf: { fixed_frame: 'map' },
                status: { setError: spy(), setOK: spy() },
            });
            await ctx.publishGotoPoint({}, { x: 1, y: 2 });
            assert.equal(ctx.status.setError.calls.length, 1);
        }
    });


    it('copies robot clicks into both output editors without selecting a map robot', async function () {
        const topic = { value: { mode: 'manual' }, selectRobotModel: spy(async () => {}) };
        const action = { value: { mode: 'manual' }, selectRobotModel: spy(async () => {}) };
        const selectVehicle = spy();
        const ctx = loadFunctions('satelite', ['syncGotoVehicleSelection'], {
            gotoTopicEndpointConfigurationEditor: topic, gotoActionEndpointConfigurationEditor: action,
            updateGotoPointAvailability: spy(), selectVehicle,
        });
        await ctx.syncGotoVehicleSelection({ id: 'robot-a' });
        assert.deepStrictEqual(topic.selectRobotModel.calls, [['robot-a']]);
        assert.deepStrictEqual(action.selectRobotModel.calls, [['robot-a']]);
        assert.equal(selectVehicle.calls.length, 0);
    });

    it('clears both vehicle selections on deselection', async function () {
        const topic = { value: { mode: 'robotmodel', robotModelId: 'robot-a' }, selectRobotModel: spy(async () => {}) };
        const action = { value: { mode: 'robotmodel', robotModelId: 'robot-a' }, selectRobotModel: spy(async () => {}) };
        const ctx = loadFunctions('satelite', ['syncGotoVehicleSelection'], {
            gotoTopicEndpointConfigurationEditor: topic, gotoActionEndpointConfigurationEditor: action,
            updateGotoPointAvailability: spy(),
        });
        await ctx.syncGotoVehicleSelection(null);
        assert.deepStrictEqual(topic.selectRobotModel.calls, [[null]]);
        assert.deepStrictEqual(action.selectRobotModel.calls, [[null]]);
    });

    it('keeps Manual endpoint configuration independent of map deselection', async function () {
        const editor = { value: { mode: 'manual' }, selectRobotModel: spy(async () => {}) };
        const ctx = loadFunctions('satelite', ['syncGotoVehicleSelection'], {
            gotoTopicEndpointConfigurationEditor: editor, gotoActionEndpointConfigurationEditor: undefined,
            updateGotoPointAvailability: spy(),
        });
        await ctx.syncGotoVehicleSelection(null);
        assert.equal(editor.selectRobotModel.calls.length, 0);
    });

});
