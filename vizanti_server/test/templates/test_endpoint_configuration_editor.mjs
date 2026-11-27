import assert from 'assert';
import { createAdapterConfigurationEditor } from '../../public/js/modules/adapter_configuration_editor.js';
import { createEndpointConfiguration, createEndpointConfigurationEditor } from '../../public/js/modules/endpoint_configuration_editor.js';

import { withDocument } from './endpoint_test_helpers.mjs';

describe('endpoint configuration editor', function () {
	it('renders every adapter configuration field on its own row', async function () {
		await withDocument(async ({ created, document }) => {
			const endpointService = {
				listAdapters: () => [{ id: 'ros2', label: 'ROS2' }],
				configurationFields: () => [
					{ id: 'namespace', label: 'Namespace', defaultValue: '' },
					{ id: 'tfFrame', label: 'TF frame', defaultValue: 'base_link' },
				],
				endpointFields: () => [],
			};
			const container = document.createElement('div');
			const editor = createAdapterConfigurationEditor({ container, endpointService });
			editor.refresh();
			const labels = created.filter((element) => element.tagName === 'label').map((element) => element.textContent);
			assert.deepEqual(labels, ['Adapter:', 'Namespace:', 'TF frame:']);
			const rows = created.filter((element) => element.className === 'configuration-field');
			assert.equal(rows.length, 3);
		});
	});

	it('uses the manual address field when its checkbox is enabled', async function () {
		await withDocument(async ({ created, document }) => {
			const manualCalls = [];
			const endpointService = {
				listAdapters: () => [{ id: 'ros2', label: 'ROS2' }],
				configurationFields: () => [],
				endpointFields: () => [
					{ id: 'outputMessageId', label: 'Message', control: 'message' },
					{ id: 'endpointId', label: 'Topic', control: 'endpoint', manual: { label: 'Enter manually', placeholder: 'Topic name' } },
				],
				listOutputMessages: () => [{ id: 'std_msgs/msg/Float64', label: 'Float64' }],
				allowsDiscovery: () => true,
				async discoverEndpoints() { return []; },
				createManualEndpoint(...args) {
					manualCalls.push(args);
					const address = args[5];
					return address === '' ? null : {
						id: address,
						endpoint: { topic: `/robot/${address}`, nativeMessageType: 'std_msgs/msg/Float64' },
					};
				},
			};
			const container = document.createElement('div');
			const editor = createEndpointConfigurationEditor({
				container,
				endpointService,
				guiMessageType: 'vizanti/Float',
			});
			await editor.refresh();

			const checkbox = created.find((element) => element.type === 'checkbox');
			const manualInput = created.find((element) => element.placeholder === 'Topic name');
			assert.equal(manualInput.hidden, true);
			assert.strictEqual(manualInput.parentNode, checkbox.parentNode.parentNode);
			checkbox.checked = true;
			await checkbox.listeners.change();
			assert.equal(manualInput.hidden, false);
			manualInput.value = 'depth_target';
			await manualInput.listeners.input();

			assert.deepEqual(manualCalls[manualCalls.length - 1], [
				'ros2', {}, 'topic', 'vizanti/Float', 'std_msgs/msg/Float64', 'depth_target', {},
			]);
			assert.deepEqual(editor.value.endpoint, {
				topic: '/robot/depth_target', nativeMessageType: 'std_msgs/msg/Float64',
			});
			assert.equal(editor.value.endpointMode, 'manual');
		});
	});

	it('keeps a saved endpoint when discovery is temporarily empty', async function () {
		await withDocument(async ({ created, document }) => {
			const endpointService = {
				listAdapters: () => [{ id: 'ros2', label: 'ROS2' }],
				configurationFields: () => [],
				endpointFields: () => [
					{ id: 'outputMessageId', label: 'Message', control: 'message' },
					{ id: 'endpointId', label: 'Topic', control: 'endpoint', manual: { label: 'Enter manually', placeholder: 'Topic name' } },
				],
				listOutputMessages: () => [{ id: 'std_msgs/msg/Float64', label: 'Float64' }],
				allowsDiscovery: () => true,
				async discoverEndpoints() { return []; },
			};
			const savedEndpoint = {
				topic: '/robot/depth_target',
				nativeMessageType: 'std_msgs/msg/Float64',
			};
			const container = document.createElement('div');
			const editor = createEndpointConfigurationEditor({
				container,
				endpointService,
				guiMessageType: 'vizanti/Float',
				configuration: {
					adapterId: 'ros2',
					adapterValues: {},
					outputMessageId: 'std_msgs/msg/Float64',
					endpointMode: 'select',
					endpointId: '/robot/depth_target',
					endpoint: savedEndpoint,
				},
			});
			await editor.refresh();

			assert.equal(editor.value.endpointId, '/robot/depth_target');
			assert.deepEqual(editor.value.endpoint, savedEndpoint);
			const endpointSelect = created.filter((element) => element.tagName === 'select')[2];
			assert.equal(endpointSelect.children[1].value, '/robot/depth_target');
		});
	});

	it('renders service fields supplied by the adapter', async function () {
		await withDocument(async ({ created, document }) => {
			const endpointService = {
				listAdapters: () => [{ id: 'ros2', label: 'ROS2' }],
				configurationFields: () => [],
				endpointFields: () => [
					{ id: 'serviceType', label: 'Service Type', control: 'text', placeholder: 'package_name/srv/Service' },
					{ id: 'endpointId', label: 'Service', control: 'endpoint', manual: { label: 'Enter manually', placeholder: 'Service name' } },
				],
				allowsDiscovery: () => false,
				createManualEndpoint(adapterId, adapterValues, endpointType, guiMessageType, outputMessageId, address, endpointValues) {
					return address === '' || endpointValues.serviceType === '' ? null : {
						id: address,
						endpoint: { service: address, serviceType: endpointValues.serviceType },
					};
				},
			};
			const container = document.createElement('div');
			const editor = createEndpointConfigurationEditor({
				container,
				endpointService,
				guiMessageType: 'vizanti/Bool',
				endpointType: 'service',
				configuration: {
					adapterId: 'ros2', adapterValues: {},
					endpointValues: { serviceType: 'std_srvs/srv/Trigger' },
					manualEndpointId: '/reset',
				},
			});
			await editor.refresh();

			const labels = created.filter((element) => element.tagName === 'label').map((element) => element.textContent);
			assert.deepEqual(labels, ['Adapter:', 'Service Type:', 'Service:']);
			assert.equal(created.find((element) => element.placeholder === 'package_name/srv/Service').value, 'std_srvs/srv/Trigger');
			assert.equal(created.find((element) => element.placeholder === 'Service name').value, '/reset');
			assert.deepEqual(editor.value.endpoint, { service: '/reset', serviceType: 'std_srvs/srv/Trigger' });
			assert.equal(editor.value.endpointType, 'service');
		});
	});

	it('rebuilds a manual endpoint after namespace edits without waiting for discovery', async function () {
		await withDocument(async ({ created, document }) => {
			let discoveryCalls = 0;
			const endpointService = {
				listAdapters: () => [{ id: 'ros2', label: 'ROS2' }],
				configurationFields: () => [{ id: 'namespace', label: 'Namespace', defaultValue: '' }],
				endpointFields: () => [
					{ id: 'outputMessageId', label: 'Message', control: 'message' },
					{ id: 'endpointId', label: 'Topic', control: 'endpoint', manual: { label: 'Enter manually', placeholder: 'Topic name' } },
				],
				listOutputMessages: () => [{ id: 'geometry_msgs/msg/PoseStamped', label: 'PoseStamped' }],
				allowsDiscovery: () => true,
				discoverEndpoints() { discoveryCalls++; return new Promise(() => {}); },
				createManualEndpoint(adapterId, values, endpointType, guiType, messageType, address) {
					const ns = values.namespace.replace(/^\/+|\/+$/g, '');
					return { id: address, endpoint: { topic: `/${ns}/${address}`, nativeMessageType: messageType } };
				},
			};
			const editor = createEndpointConfiguration({
				container: document.createElement('div'), endpointService,
				guiMessageType: 'vizanti/NavigationTarget',
				configuration: {
					mode: 'manual',
					manualAdapterConfiguration: { adapterId: 'ros2', values: { namespace: 'old' } },
					endpointConfiguration: { endpointMode: 'manual', manualEndpointId: 'goal', outputMessageId: 'geometry_msgs/msg/PoseStamped' },
				},
			});
			await editor.refresh();
			assert.equal(editor.activeConfiguration.endpoint.topic, '/old/goal');
			const namespaceInput = created.find(element => element.value === 'old');
			for (const namespace of ['robot_a', '/robot_a', '/robot_b/']) {
				namespaceInput.value = namespace;
				await namespaceInput.listeners.input();
				const expectedNamespace = namespace.includes('robot_b') ? 'robot_b' : 'robot_a';
				assert.equal(editor.activeConfiguration.endpoint.topic, `/${expectedNamespace}/goal`);
				assert.equal(editor.activeConfiguration.adapterValues.namespace, namespace);
			}
			assert.equal(discoveryCalls, 0);
		});
	});

	it('shares one endpoint configuration across Manual and Robot Model modes', async function () {
		await withDocument(async ({ created, document }) => {
			let discoveryCalls = 0;
			const endpoint = {
				topic: '/alpha/goal', nativeMessageType: 'geometry_msgs/msg/PoseStamped',
			};
			const endpointService = {
				listAdapters: () => [{ id: 'ros2', label: 'ROS2' }],
				configurationFields: () => [],
				endpointFields: () => [
					{ id: 'outputMessageId', label: 'Message', control: 'message' },
					{ id: 'endpointId', label: 'Topic', control: 'endpoint', manual: { label: 'Enter manually', placeholder: 'Topic name' } },
				],
				listOutputMessages: () => [{ id: 'geometry_msgs/msg/PoseStamped', label: 'PoseStamped' }],
				allowsDiscovery: () => true,
				async discoverEndpoints() { discoveryCalls += 1; return []; },
			};
			const container = document.createElement('div');
			const configuration = createEndpointConfiguration({
				container,
				endpointService,
				guiMessageType: 'vizanti/Pose',
				endpointType: 'topic',
				configuration: {
					mode: 'robotmodel',
					robotModelId: 'robot-alpha',
					manualAdapterConfiguration: {
						adapterId: 'ros2', values: { namespace: '', tfFrame: 'base_link' },
					},
					endpointConfiguration: {
						outputMessageId: 'geometry_msgs/msg/PoseStamped',
						endpointMode: 'select', endpointId: '/alpha/goal', endpoint,
					},
				},
				getRobotModels: () => [{
					id: 'robot-alpha', name: 'Alpha', adapterConfiguration: {
						adapterId: 'ros2', values: { namespace: '/alpha', tfFrame: 'base_link' },
					},
				}],
			});
			await configuration.refresh();

			assert(created.some((element) => element.tagName === 'label' && element.textContent === 'Configuration:'));
			assert(created.some((element) => element.tagName === 'label' && element.textContent === 'Robot Model:'));
			assert.deepEqual(configuration.activeConfiguration, {
				...configuration.value.endpointConfiguration,
				endpointType: 'topic',
				adapterId: 'ros2',
				adapterValues: { namespace: '/alpha', tfFrame: 'base_link' },
			});
			const configurationMode = created.find((element) => element.tagName === 'select');
			configurationMode.value = 'manual';
			await configurationMode.listeners.change();
			assert.equal(discoveryCalls, 2);
			assert.deepEqual(configuration.activeConfiguration, {
				...configuration.value.endpointConfiguration,
				endpointType: 'topic',
				adapterId: 'ros2',
				adapterValues: { namespace: '', tfFrame: 'base_link' },
			});
			configurationMode.value = 'robotmodel';
			await configurationMode.listeners.change();
			assert.equal(discoveryCalls, 3);
			assert.deepEqual(configuration.value.endpointConfiguration, {
				outputMessageId: 'geometry_msgs/msg/PoseStamped',
				endpointMode: 'select', endpointId: '/alpha/goal', endpoint, endpointValues: {},
			});
			assert.deepEqual(configuration.activeConfiguration, {
				...configuration.value.endpointConfiguration,
				endpointType: 'topic',
				adapterId: 'ros2',
				adapterValues: { namespace: '/alpha', tfFrame: 'base_link' },
			});
			const savedEndpoint = configuration.value.endpointConfiguration;
			await configuration.selectRobotModel(null);
			assert.equal(configuration.value.mode, 'robotmodel');
			assert.equal(configuration.value.robotModelId, '');
			assert.equal(configuration.activeConfiguration, null);
			assert.deepEqual(configuration.value.endpointConfiguration, savedEndpoint);
			await configuration.selectRobotModel('robot-alpha');
			assert.equal(configuration.activeConfiguration.adapterValues.namespace, '/alpha');

		});
	});
});
