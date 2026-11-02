let endpointServiceModule = await import(`${base_url}/js/modules/endpoint_service.js`);
let adapterConfigurationEditorModule = await import(`${base_url}/js/modules/adapter_configuration_editor.js`);
let persistentModule = await import(`${base_url}/js/modules/persistent.js`);

let endpointService = endpointServiceModule.endpointService;
let createAdapterConfigurationEditor = adapterConfigurationEditorModule.createAdapterConfigurationEditor;
let settings = persistentModule.settings;

const savePathBox = document.getElementById("{uniqueID}_savepath");
const selectAllButton = document.getElementById('{uniqueID}_selectall');
const selectNoneButton = document.getElementById('{uniqueID}_selectnone');
const startButton = document.getElementById('{uniqueID}_toggle');
const detachedModeBox = document.getElementById('{uniqueID}_detached');
const splitDurationBox = document.getElementById('{uniqueID}_split_duration');
const statusText = document.getElementById('{uniqueID}_status');

const icon = document.getElementById("{uniqueID}_icon").getElementsByTagName('img')[0];
const adapterConfigurationContainer = document.getElementById("{uniqueID}_adapter_configuration");

let path = "~/recording";
let topic_list = new Set();
let detached = false;
let splitDurationSeconds = 0;
let active = false;
let adapterConfiguration = null;
let adapterConfigurationEditor;
let heartbeatTimer = null;

const heartbeatPeriodMilliseconds = 2000;
const statusPollPeriodMilliseconds = 5000;

if(settings.hasOwnProperty("{uniqueID}")){
	const loaded_data  = settings["{uniqueID}"];
	path = typeof loaded_data.path === "string" ? loaded_data.path : path;
	topic_list = new Set(Array.isArray(loaded_data.topic_list) ? loaded_data.topic_list : []);
	detached = loaded_data.detached === true;
	splitDurationSeconds = Number.isSafeInteger(loaded_data.split_duration_seconds)
		&& loaded_data.split_duration_seconds >= 0 ? loaded_data.split_duration_seconds : 0;
	adapterConfiguration = loaded_data.adapter_configuration || null;
}else{
	saveSettings();
}

savePathBox.value = path;
detachedModeBox.checked = detached;
splitDurationBox.value = splitDurationSeconds;

function saveSettings(){
	settings["{uniqueID}"] = {
		path: path,
		topic_list: Array.from(topic_list),
		detached: detached,
		split_duration_seconds: splitDurationSeconds,
		adapter_configuration: adapterConfiguration,
	}
	settings.save();
}

function setStatus(message) {
	statusText.textContent = message;
}

function updateHeartbeat() {
	if (heartbeatTimer !== null) {
		window.clearInterval(heartbeatTimer);
		heartbeatTimer = null;
	}
	if (active && !detached) {
		heartbeatTimer = window.setInterval(() => {
			void sendHeartbeat();
		}, heartbeatPeriodMilliseconds);
	}
}

async function sendHeartbeat() {
	try {
		const recording = await endpointService.setRecording(adapterConfiguration, {
			topics: [],
			start: false,
			path: "",
			heartbeat: true,
		});
		setState(recording.active, recording.detached);
		if (!recording.active) {
			setStatus(recording.message || "Recorder stopped.");
		}
	} catch (error) {
		setStatus("Vehicle connection lost. Attached recording will stop on timeout.");
	}
}

async function getRecordingStatus() {
	try {
		const recording = await endpointService.recordingStatus(adapterConfiguration);
		setState(recording.active, recording.detached);
		setStatus(recording.message || (recording.active ? "Recording in progress." : "Recorder idle."));
		return recording;
	} catch (error) {
		setStatus("Vehicle recorder is unavailable.");
		return null;
	}
}

function setState(state, recordingDetached = false){
	const nextActive = state === true;
	const nextDetached = nextActive ? recordingDetached === true : detached;
	const heartbeatStateChanged = active !== nextActive || detached !== nextDetached;
	active = nextActive;
	detached = nextDetached;
	detachedModeBox.checked = detached;

	if(active){
		startButton.style.backgroundColor = "#e14044ff";
		startButton.style.color = "black";
		startButton.innerText = "Stop recording";
		icon.src = "assets/rosbag_active.svg";
	}else{
		startButton.style.backgroundColor = "rgb(38, 104, 31)";
		startButton.style.color = "white";
		startButton.innerText = "Start recording";
		icon.src = "assets/rosbag.svg";
	}

	detachedModeBox.disabled = active;
	splitDurationBox.disabled = active;
	if (heartbeatStateChanged) {
		updateHeartbeat();
	}
}

async function startRecording() {
	if (topic_list.size === 0) {
		setStatus("Select at least one topic before recording.");
		return;
	}
	if (window.confirm("Are you sure you want to start recording?")) {
		try {
			const result = await endpointService.setRecording(adapterConfiguration, {
				topics: Array.from(topic_list), start: true, path, detached,
				split_duration_seconds: splitDurationSeconds,
			});
			setState(result.active, result.detached);
			setStatus(result.message);
			window.alert(result.message);
			window.setTimeout(() => void getRecordingStatus(), 500);
		} catch (error) {
			setStatus(`Could not start recording: ${error.message}`);
		}
	}
}

async function stopRecording() {
	if (window.confirm("Are you sure you want to stop recording?")) {
		try {
			const result = await endpointService.setRecording(adapterConfiguration, {
				topics: [], start: false, path: "",
			});
			setState(result.active, result.detached);
			setStatus(result.message);
			window.alert(result.message);
		} catch (error) {
			setStatus(`Could not stop recording: ${error.message}`);
		}
	}
}

startButton.addEventListener('click', async () => {
	if(active){
		await stopRecording();
	}else{
		await startRecording();
	}
	saveSettings();
});

selectAllButton.addEventListener('click', async () => {
	const topics = await endpointService.discoverEndpoints({ adapterConfiguration });
	topics.forEach((topic) => topic_list.add(topic.id));
	
	updateTopics();
	saveSettings();
});

selectNoneButton.addEventListener('click', async () => {
	topic_list = new Set();	
	updateTopics();
	saveSettings();
});

savePathBox.addEventListener('input', async () => {
	path = savePathBox.value;
	saveSettings();
});

detachedModeBox.addEventListener('change', () => {
	detached = detachedModeBox.checked;
	saveSettings();
});

splitDurationBox.addEventListener('change', () => {
	const duration = Number(splitDurationBox.value);
	if (!Number.isSafeInteger(duration) || duration < 0) {
		splitDurationSeconds = 0;
		splitDurationBox.value = splitDurationSeconds;
		setStatus("Split duration must be a non-negative whole number.");
	} else {
		splitDurationSeconds = duration;
	}
	saveSettings();
});

const topicsDiv = document.getElementById('{uniqueID}_topics');

async function updateTopics(){
	//recheck in case another client started a recording
	await getRecordingStatus();

	const topics = await endpointService.discoverEndpoints({ adapterConfiguration });

	topicsDiv.innerHTML = '';

	// Group topics by type
	let topicsByType = new Map();
	topics.forEach((topic) => {
		const type = topic.messageType || "Unknown";
		if (topicsByType.has(type)) {
			topicsByType.get(type).push(topic.id);
		} else {
			topicsByType.set(type, [topic.id]);
		}
	});

	// Create checkboxes for each group of topics
	topicsByType.forEach((topics, type) => {
		const brBefore = document.createElement('div');
		brBefore.className = 'spacer';
		topicsDiv.appendChild(brBefore);

		const button = document.createElement('button');
		button.textContent = type;
		button.className = 'collapsible';

		const div = document.createElement('div');
		div.className = 'content';
	   	div.style.display = 'none';  // Initially hide the content

		topics.forEach(topic => {
			const checkbox = document.createElement('input');
			checkbox.type = 'checkbox';
			checkbox.id = "{uniqueID}_" + topic;
			checkbox.checked = topic_list.has(topic);
			checkbox.addEventListener('change', (event) => {
				if(checkbox.checked){
					topic_list.add(topic);
				}else{
					topic_list.delete(topic);
				}
				saveSettings();
			});

			const label = document.createElement('label');
			label.textContent = ` ${topic}`;

			const span = document.createElement('span');
			span.style.whiteSpace = "nowrap";
			span.appendChild(checkbox);
			span.appendChild(label);
			div.appendChild(span);

			const br = document.createElement('div');
			br.className = 'spacer';
			div.appendChild(br);

			if(checkbox.checked)
				div.style.display = 'block';
		});

		topicsDiv.appendChild(button);
		topicsDiv.appendChild(div);
	});

	// Add event listener to all collapsible buttons
	let coll = document.getElementsByClassName('collapsible');
	for (let i = 0; i < coll.length; i++) {
		coll[i].addEventListener('click', function() {
			this.classList.toggle('active');
			let content = this.nextElementSibling;
			if (content.style.display === 'block') {
				content.style.display = 'none';
			} else {
				content.style.display = 'block';
			}
		});
	}

	saveSettings();
}

icon.addEventListener("click", updateTopics);

adapterConfigurationEditor = createAdapterConfigurationEditor({
	container: adapterConfigurationContainer,
	endpointService,
	configuration: adapterConfiguration,
	onChange(configuration) {
		adapterConfiguration = configuration;
		saveSettings();
		updateTopics();
	},
});
adapterConfigurationEditor.refresh();

window.setInterval(() => {
	void getRecordingStatus();
}, statusPollPeriodMilliseconds);
void getRecordingStatus();

console.log("Rosbag Widget Loaded {uniqueID}")
