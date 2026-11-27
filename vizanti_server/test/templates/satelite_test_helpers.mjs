import fs from 'node:fs';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import * as guiMessages from '../../public/js/modules/gui_messages.js';
import { ENDPOINT_TYPE, assertAdapterContract } from '../../public/js/modules/adapters/contract.js';
import { binaryToUint8Array } from '../../public/js/modules/adapters/binary.js';
import { binaryToBase64 } from '../../public/js/modules/adapters/encoded_image.js';

// Use the real adapter and endpoint service; replace only the ROS transport.
export function createEndpointFixture() {
    const publications = [];
    const operations = [];
    const socketListeners = [];
    class Topic {
        constructor(options) { this.options = options; }
        publish(message) { publications.push({ options: this.options, message }); }
        unadvertise() {}
    }
    class Service {}
    class Message { constructor(value) { Object.assign(this, value); } }
    const ros = new EventEmitter();
    ros.socket = { addEventListener(type, callback) { socketListeners.push(callback); } };
    ros.callOnConnection = operation => operations.push(operation);
    const context = vm.createContext({
        ...guiMessages, ENDPOINT_TYPE, assertAdapterContract, binaryToUint8Array, binaryToBase64,
        ROSLIB: { Topic, Service, Message },
        rosbridge: { ros, get_all_topics: async () => ({ topics: [], types: [] }) },
        createRosTf: () => ({}), serverApi: {}, setTimeout, clearTimeout,
    });
    for (const filename of ['adapters/ros2.js', 'endpoint_service.js']) {
        const source = fs.readFileSync(new URL(`../../public/js/modules/${filename}`, import.meta.url), 'utf8')
            .replace(/^import .*;\n/gm, '')
            .replace(/export const /g, 'const ')
            .replace(/export function /g, 'function ');
        new vm.Script(source, { filename }).runInContext(context);
    }
    return {
        endpointService: vm.runInContext('endpointService', context),
        publications, operations, ros,
        receive(message) {
            for (const callback of socketListeners) callback({ data: JSON.stringify(message) });
        },
    };
}

// Register the production checkbox callback, so tests exercise its event handler.
export function registerActionCheckbox(context) {
    const source = fs.readFileSync(new URL('../../public/templates/satelite/satelite_script.js', import.meta.url), 'utf8');
    const start = source.indexOf('useGotoActionBox.addEventListener("change"');
    if (start < 0) throw new Error('Satellite action checkbox handler not found');
    const end = source.indexOf('\n});', start);
    if (end < 0) throw new Error('Satellite action checkbox handler is incomplete');
    new vm.Script(source.slice(start, end + 4)).runInContext(context);
}

export function registerStopMenu(context) {
    const source = fs.readFileSync(new URL('../../public/templates/satelite/satelite_script.js', import.meta.url), 'utf8');
    const start = source.indexOf('stopGotoPointAction.addEventListener("click"');
    if (start < 0) throw new Error('Satellite stop menu handler not found');
    const end = source.indexOf('\n});', start);
    if (end < 0) throw new Error('Satellite stop menu handler is incomplete');
    new vm.Script(source.slice(start, end + 4)).runInContext(context);
}
