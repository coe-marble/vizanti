#!/usr/bin/env python3

import os
import threading
import logging
import json
import math
import re
import gzip
import hashlib
import shutil
import sys
from copy import deepcopy
from functools import lru_cache
from urllib.parse import urlencode
from urllib.request import urlopen
from uuid import uuid4

from flask import Flask, jsonify, render_template, send_from_directory, make_response, request
from waitress import wasyncore
from waitress.server import create_server
from bt_file_manager import BtFileManager, register_routes
from bt_run_manager import BtRunManager, register_routes as register_run_routes
from service_handler import ServiceHandler

from pathlib import Path

GZIP_CACHE_MAX_ENTRIES = 256
COMPRESSIBLE_MIMETYPES = {'application/javascript', 'text/javascript', 'text/css', 'text/html', 'application/json', 'image/svg+xml', 'text/plain'}
gzip_cache = {}
OPENSEAMAP_DEPTH_SERVICE = "https://depth.openseamap.org/geoserver/openseamap/wms"
OPENSEAMAP_WMS_LAYERS = {
	"gebco": ("https://geoserver.openseamap.org/geoserver/gwc/service/wms", "gebco2021:gebco_2021"),
	"10m": (OPENSEAMAP_DEPTH_SERVICE, "openseamap:tracks_10m"),
	"100m": (OPENSEAMAP_DEPTH_SERVICE, "openseamap:tracks_100m"),
	"contours": (OPENSEAMAP_DEPTH_SERVICE, "openseamap:contour2,openseamap:contour"),
}
WEB_MERCATOR_LIMIT = 20037508.342789244
VEHICLE_ACTIVITY_SESSION = uuid4().hex

node = None
param_base_url = ""
param_port = 5000
param_port_rosbridge = 5001
param_compression = "none"
param_default_widget_config = ""
param_default_operator_settings = ""
param_behavior_tree_folder = os.path.join(
	os.environ.get("XDG_DATA_HOME", os.path.expanduser("~/.local/share")),
	"vizanti/btmanager/behavior_trees",
)
param_behavior_tree_runs_folder = os.path.join(
	os.environ.get("XDG_DATA_HOME", os.path.expanduser("~/.local/share")),
	"vizanti/btmanager/runs",
)
param_copy_demo_trees = False
param_demo_behavior_tree_source = ""
param_allow_shell_commands = True
param_shell_command_max_timeout_seconds = 30
bt_file_manager = BtFileManager()
bt_run_manager = BtRunManager()
service_handler = None
manual_tf = None
operator_workspace_lock = threading.Lock()
operator_workspace_state = None


class ManualMapTransforms:
	def __init__(self, ros_node):
		from geometry_msgs.msg import TransformStamped
		from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy
		from tf2_msgs.msg import TFMessage

		self.message_type = TFMessage
		self.transform_type = TransformStamped
		self.lock = threading.Lock()
		self.observed_frames = set()
		self.published_frames = {}
		static_qos = QoSProfile(depth=1, durability=DurabilityPolicy.TRANSIENT_LOCAL,
		                        reliability=ReliabilityPolicy.RELIABLE)
		self.publisher = ros_node.create_publisher(TFMessage, '/tf_static', static_qos)
		ros_node.create_subscription(TFMessage, '/tf_static', self.observe, QoSProfile(
			depth=100, durability=DurabilityPolicy.TRANSIENT_LOCAL,
			reliability=ReliabilityPolicy.BEST_EFFORT))
		ros_node.create_subscription(TFMessage, '/tf', self.observe, QoSProfile(
			depth=100, reliability=ReliabilityPolicy.BEST_EFFORT))

	def publish(self):
		# Late subscribers receive all of Vizanti's frames in the latched message.
		self.publisher.publish(self.message_type(transforms=list(self.published_frames.values())))

	def observe(self, message):
		with self.lock:
			changed = False
			for transform in message.transforms:
				child = transform.child_frame_id
				if self.published_frames.get(child) == transform:
					continue
				self.observed_frames.update((transform.header.frame_id, child))
				if self.published_frames.pop(child, None) is not None:
					changed = True
			if changed:
				self.publish()

	def add(self, frame_id, translation, rotation):
		with self.lock:
			if frame_id in self.observed_frames or frame_id in self.published_frames:
				return False
			transform = self.transform_type()
			transform.header.frame_id = 'earth'
			transform.child_frame_id = frame_id
			for axis, value in translation.items():
				setattr(transform.transform.translation, axis, value)
			for axis, value in rotation.items():
				setattr(transform.transform.rotation, axis, value)
			self.published_frames[frame_id] = transform
			try:
				self.publish()
			except Exception:
				del self.published_frames[frame_id]
				raise
			return True


def get_public_dir():
	p = Path(__file__).resolve()
	path = p.parents[1] / 'public'
	if path.exists():
		return path #for --symlink-install
	from ament_index_python.packages import get_package_share_directory
	return get_package_share_directory('vizanti_server')+ '/public/'

app = Flask(__name__, static_folder=get_public_dir(), template_folder=get_public_dir())

def get_file(path):
	with open(param_default_widget_config, 'r') as f:
		file_content = f.read()

	if param_default_widget_config == os.path.join(app.static_folder, "assets/default_layout.json"):
		config = json.loads(file_content)
		robot_config = config.get("robot_default")
		if robot_config is not None:
			robot_name = os.environ.get("ROS_ROBOT_NAME", robot_config["robotName"])
			namespace = os.environ.get("ROS_ROBOT_NAMESPACE", robot_config["namespace"])
			namespace = namespace.strip().strip("/")
			namespace = f"/{namespace}" if namespace else ""
			robot_config["robotName"] = robot_name
			robot_config["namespace"] = namespace
			robot_config["frame"] = f"{namespace}/base_link" if namespace else "base_link"
		file_content = json.dumps(config)

	js_module = f"const content = {json.dumps(file_content)};\nexport default content;"
	response = make_response(js_module)
	response.headers['Content-Type'] = 'application/javascript'
	return response

def get_files(path, valid_extensions):
	templates_dir = os.path.join(app.static_folder, path)
	file_list = []

	for root, dirs, files in os.walk(templates_dir):
		for file in files:
			if os.path.splitext(file)[1] in valid_extensions:
				file_path = os.path.join(root, file)
				with open(file_path, 'r') as f:
					file_content = f.read()
				file_list.append({'path': os.path.relpath(file_path, templates_dir), 'content': file_content})

	js_module = f"const files = {json.dumps(file_list)};\nexport default files;"

	#fetch workaround hackery for webkit support on HTTP
	response = make_response(js_module)
	response.headers['Content-Type'] = 'application/javascript'
	return response

def get_paths(path, valid_extensions):
	templates_dir = os.path.join(app.static_folder, path)
	file_list = []

	for root, dirs, files in os.walk(templates_dir):
		for file in files:
			if os.path.splitext(file)[1] in valid_extensions:
				file_list.append(os.path.relpath(os.path.join(root, file), templates_dir))

	js_module = f"const paths = {json.dumps(file_list)};\nexport default paths;"

	response = make_response(js_module)
	response.headers['Content-Type'] = 'application/javascript'
	return response

def index():
	return render_template(
		'index.html', base_url=param_base_url, vehicle_activity_session=VEHICLE_ACTIVITY_SESSION,
	)

def operator_page():
	return render_template(
		'operator.html', base_url=param_base_url, vehicle_activity_session=VEHICLE_ACTIVITY_SESSION,
	)

def operator_settings_directory():
	source = Path(__file__).resolve().parents[2] / "vizanti" / "settings"
	if source.is_dir():
		return source
	return Path(app.static_folder).parent / "settings"

def operator_settings_files():
	root = operator_settings_directory().resolve()
	return sorted(
		path.name for path in root.glob("*.json")
		if path.is_file() and path.resolve().parent == root
	)

def operator_workspace_file():
	root = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state")) / "vizanti"
	address = hashlib.sha256(f"{param_port}:{param_base_url}/operator".encode()).hexdigest()[:16]
	return root / f"operator-{address}.json"

def load_operator_workspace():
	global operator_workspace_state
	if operator_workspace_state is None:
		try:
			operator_workspace_state = json.loads(operator_workspace_file().read_text(encoding="utf-8"))
		except FileNotFoundError:
			operator_workspace_state = {"selected": "", "layouts": {}}
	return operator_workspace_state

def save_operator_workspace(state):
	global operator_workspace_state
	path = operator_workspace_file()
	path.parent.mkdir(parents=True, exist_ok=True)
	temporary = path.with_suffix(".tmp")
	try:
		temporary.write_text(json.dumps(state, allow_nan=False), encoding="utf-8")
		temporary.replace(path)
	finally:
		temporary.unlink(missing_ok=True)
	operator_workspace_state = state

def operator_workspace_snapshot(state, files):
	default = param_default_operator_settings or next(iter(files), "")
	selected = state["selected"] if state["selected"] in files else default
	profile = state["layouts"].get(selected)
	version = ""
	if selected in files:
		try:
			stat = (operator_settings_directory() / selected).stat()
			version = f"{stat.st_mtime_ns}:{stat.st_size}"
		except FileNotFoundError:
			pass
	return dict(selected=selected, layoutVersion=version, entries=profile["entries"] if profile else {},
	            pristine=profile is None)

def finite_operator_number(value):
	return type(value) in (float, int) and -sys.float_info.max <= value <= sys.float_info.max

def valid_operator_mission(value):
	if not isinstance(value, dict) or value.get("type") not in ("waypoints", "survey"):
		return False
	settings = value.get("settings")
	if not isinstance(settings, dict):
		return False

	def valid_point(point):
		return (isinstance(point, dict) and finite_operator_number(point.get("x"))
		        and finite_operator_number(point.get("y"))
		        and (point.get("z") is None or finite_operator_number(point["z"])))

	for field in ("points", "polygon"):
		if field in settings and (not isinstance(settings[field], list) or not all(map(valid_point, settings[field]))):
			return False
	for field in ("start_marker", "end_marker"):
		if settings.get(field) is not None and not valid_point(settings[field]):
			return False
	for field in ("fixed_frame", "mission_name", "operator_vehicle_id"):
		if field in settings and not isinstance(settings[field], str):
			return False
	reference = settings.get("mission_georeference")
	if reference is None:
		return True
	if not isinstance(reference, dict) or not isinstance(reference.get("frameId"), str):
		return False
	if reference.get("datum") is not None:
		for name, fields in (
			("datum", ("latitude", "longitude", "altitude")),
			("mapPlane", ("a", "b", "c", "d", "x", "y")),
			("framePlane", ("a", "b", "c", "d", "x", "y")),
		):
			coordinates = reference.get(name)
			if not isinstance(coordinates, dict) or not all(finite_operator_number(coordinates.get(field)) for field in fields):
				return False
	return True

def valid_operator_entry(key, value):
	if key == "language":
		return value is None or value in ("en", "hr")
	if key == "radius":
		return value is None or finite_operator_number(value) and value >= 0
	if re.fullmatch(r"(?:grid|layer):[a-zA-Z0-9_-]+", key) and key.split(":")[1] != "__proto__":
		return value is None or isinstance(value, bool)
	if re.fullmatch(r"chart:[a-zA-Z0-9_-]+:[a-z]+", key) and key.split(":")[1] != "__proto__":
		return value is None or isinstance(value, bool) or value in ("street", "satellite", "none", "off", "10m", "100m")
	if re.fullmatch(r"mission:operator_mission_\d{1,15}", key):
		return value is None or valid_operator_mission(value)
	return False

def operator_workspace():
	files = operator_settings_files()
	with operator_workspace_lock:
		state = load_operator_workspace()
		if request.method == "GET":
			return jsonify(operator_workspace_snapshot(state, files))
		update = request.get_json(silent=True)
		if not isinstance(update, dict):
			return jsonify(error="workspaceUnavailable"), 400
		snapshot = operator_workspace_snapshot(state, files)
		if update.get("selected") != snapshot["selected"]:
			return jsonify(snapshot), 409
		state = deepcopy(state)
		if "select" in update:
			filename = update["select"]
			if filename not in files:
				return jsonify(error="settingsNotFound"), 404
			state["selected"] = filename
			save_operator_workspace(state)
			return jsonify(operator_workspace_snapshot(state, files))
		selected = snapshot["selected"]
		if selected not in files:
			return jsonify(error="settingsNotFound"), 404
		if update.get("initialize") and not snapshot["pristine"]:
			return jsonify(snapshot)
		profile = state["layouts"].setdefault(selected, {"entries": {}, "nextMissionId": 0})
		if update.get("reserveMission"):
			mission_id = profile["nextMissionId"]
			profile["nextMissionId"] += 1
			save_operator_workspace(state)
			return jsonify(id=f"operator_mission_{mission_id}")
		changes = update.get("changes")
		if not isinstance(changes, dict):
			return jsonify(error="workspaceUnavailable"), 400
		entries = profile["entries"]
		conflicts = []
		for key, change in changes.items():
			if not isinstance(change, dict) or "value" not in change or not valid_operator_entry(key, change["value"]):
				return jsonify(error="workspaceUnavailable"), 400
			current = entries.get(key)
			value = change["value"]
			# Compare only the record being edited, so independent changes can merge.
			if current != change.get("before") and current != value:
				conflicts.append(key)
			elif value is None:
				entries.pop(key, None)
			else:
				entries[key] = value
				if key.startswith("mission:"):
					profile["nextMissionId"] = max(profile["nextMissionId"], int(key.rsplit("_", 1)[1]) + 1)
		if entries != snapshot["entries"]:
			try:
				save_operator_workspace(state)
			except ValueError:
				return jsonify(error="workspaceUnavailable"), 400
		return jsonify(**operator_workspace_snapshot(state, files), conflicts=conflicts)

def operator_layout():
	"""Read developer settings and expose only the fields used by the operator view."""
	root = operator_settings_directory().resolve()
	files = operator_settings_files()
	with operator_workspace_lock:
		workspace = operator_workspace_snapshot(load_operator_workspace(), files)
	selected = workspace["selected"]
	result = dict(files=files, selected=selected, vehicles=[], settings=None, workspace=workspace)
	if not selected:
		return jsonify(result)
	if selected not in files:
		return jsonify(**result, error="settingsNotFound"), 404

	try:
		settings = json.loads((root / selected).read_text(encoding="utf-8"))
		if not isinstance(settings, dict) or not isinstance(settings.get("navbar"), list):
			raise ValueError("Expected exported Vizanti settings with a navbar")
	except (OSError, ValueError):
		app.logger.exception("Could not read operator settings %r", selected)
		return jsonify(**result, error="invalidLayout"), 400

	visible_types = {"satelite", "map", "grid", "gridcells", "ais", "path", "robotmodel"}
	view = settings.get("view")
	operator_settings = dict(navbar=[], view=view if isinstance(view, dict) else {})
	missions = {}
	fixed_frame = ""
	seen = set()
	for widget in settings["navbar"]:
		if not isinstance(widget, dict) or not isinstance(widget.get("id"), str):
			continue
		vehicle_id = widget["id"]
		if not re.fullmatch(r"[a-zA-Z0-9_-]+", vehicle_id):
			continue
		widget_type = widget.get("type")
		if not isinstance(widget_type, str):
			continue
		model = settings.get(vehicle_id)
		# The default developer layout lists its Grid before any grid settings are saved.
		if widget_type == "grid" and model is None:
			model = {}
		if not isinstance(model, dict):
			continue
		if widget_type == "settings" and isinstance(model.get("fixed_frame"), str):
			fixed_frame = fixed_frame or model["fixed_frame"]
		if widget_type == "tf" and isinstance(model.get("origin_frame"), str):
			fixed_frame = model["origin_frame"] or fixed_frame
		if widget_type in ("waypoints", "survey"):
			config = model.get("navigate_through_poses_endpoint_configuration")
			if isinstance(config, dict) and config.get("mode") == "robotmodel":
				robot_id = config.get("robotModelId")
				endpoint = config.get("endpointConfiguration") or {}
				if isinstance(robot_id, str) and isinstance(endpoint, dict):
					missions[(robot_id, widget_type)] = (
						model.get("fixed_frame"),
						endpoint.get("manualEndpointId") or endpoint.get("endpointId"),
					)
		if widget_type in visible_types and vehicle_id not in operator_settings:
			operator_settings["navbar"].append(dict(id=vehicle_id, type=widget_type))
			operator_settings[vehicle_id] = model
		if widget_type != "robotmodel" or vehicle_id in seen:
			continue
		adapter = model.get("adapter_configuration") or {}
		if not isinstance(adapter, dict) or adapter.get("adapterId", "ros2") != "ros2":
			continue
		values = adapter.get("values") or {}
		if not isinstance(values, dict):
			continue
		namespace = values.get("namespace", model.get("namespace", ""))
		frame = values.get("tfFrame") or model.get("frame")
		name = model.get("robotName") or vehicle_id
		if not all(isinstance(value, str) for value in (namespace, frame, name)):
			continue
		namespace = namespace.strip().strip("/")
		frame = frame.strip().lstrip("/")
		if not frame:
			continue
		result["vehicles"].append(dict(
			id=vehicle_id, name=name.strip() or vehicle_id, namespace=namespace,
			frame=frame, allowCancel=model.get("operator_allow_cancel") is not False,
		))
		seen.add(vehicle_id)
	for vehicle in result["vehicles"]:
		namespace = vehicle["namespace"]
		default_frame = f"{namespace}/map" if namespace else "map"
		vehicle["missions"] = {}
		for mission_type in ("waypoints", "survey"):
			frame, action = missions.get((vehicle["id"], mission_type), (None, None))
			vehicle["missions"][mission_type] = dict(
				frame=frame if isinstance(frame, str) and frame else default_frame,
				action=action if isinstance(action, str) and action else "navigate_through_poses",
			)
	if not fixed_frame and result["vehicles"]:
		fixed_frame = result["vehicles"][0]["missions"]["waypoints"]["frame"]
	result["fixedFrame"] = fixed_frame
	result["settings"] = operator_settings
	return jsonify(result)

def get_openseamap_tile(layer, z, x, y):
	"""Serve fixed OpenSeaMap WMS layers as same-origin tiles for the canvas cache."""
	if layer not in OPENSEAMAP_WMS_LAYERS or not 0 <= z <= 19 or max(x, y) >= (1 << z):
		return "", 404
	try:
		image = fetch_openseamap_tile(layer, z, x, y)
	except OSError:
		return "", 502
	return app.response_class(image, mimetype="image/png", headers={"Cache-Control": "public, max-age=86400"})

@lru_cache(maxsize=256)
def fetch_openseamap_tile(layer, z, x, y):
	service, layers = OPENSEAMAP_WMS_LAYERS[layer]
	tile_span = 2 * WEB_MERCATOR_LIMIT / (1 << z)
	west = x * tile_span - WEB_MERCATOR_LIMIT
	north = WEB_MERCATOR_LIMIT - y * tile_span
	bounds = (west, north - tile_span, west + tile_span, north)
	query = urlencode({
		"service": "WMS", "version": "1.1.1", "request": "GetMap",
		"layers": layers, "styles": "", "srs": "EPSG:3857",
		"bbox": ",".join(map(str, bounds)), "width": 256, "height": 256,
		"format": "image/png", "transparent": "true",
	})
	max_bytes = 1024 * 1024
	with urlopen(f"{service}?{query}", timeout=3) as upstream:
		image = upstream.read(max_bytes + 1)
	if len(image) > max_bytes or not image.startswith(b"\x89PNG\r\n\x1a\n"):
		raise OSError("Invalid OpenSeaMap tile")
	return image

def list_template_files():
	return get_files("templates", ['.html', '.js', '.css'])

def list_robot_model_files():
	templates_dir = os.path.join(app.static_folder, "assets/robot_model")
	categorized_files = {
		'ground': [],
		'air': [],
		'sea': [],
		'misc': []
	}
	
	for root, dirs, files in os.walk(templates_dir):
		for file in files:
			if os.path.splitext(file)[1] == '.png':
				rel_path = os.path.relpath(root, templates_dir)
				category = rel_path if rel_path in categorized_files else 'misc'
				if category == '.':  # files in root directory
					category = 'misc'
				categorized_files[category].append(file)
	
	js_module = f"const categorizedPaths = {json.dumps(categorized_files)};\nexport default categorizedPaths;"
	response = make_response(js_module)
	response.headers['Content-Type'] = 'application/javascript'
	return response


def get_default_widget_config():
	return get_file(param_default_widget_config)

def copy_demo_trees(destination, source):
	os.makedirs(destination, exist_ok=True)
	for root, _, files in os.walk(source):
		relative_root = os.path.relpath(root, source)
		destination_root = destination if relative_root == '.' else os.path.join(destination, relative_root)
		os.makedirs(destination_root, exist_ok=True)
		for filename in files:
			source_file = os.path.join(root, filename)
			destination_file = os.path.join(destination_root, filename)
			if not os.path.exists(destination_file):
				shutil.copy2(source_file, destination_file)


def is_ros_launch(arguments):
	return "--ros-args" in arguments


def configure_ros_node(arguments):
	"""Create the one ROS node used by the server when launched by ROS2."""
	import rclpy

	global node, manual_tf, param_base_url, param_port, param_port_rosbridge, param_compression
	global param_default_widget_config, param_default_operator_settings
	global param_behavior_tree_folder, param_behavior_tree_runs_folder
	global param_copy_demo_trees, param_demo_behavior_tree_source
	global param_allow_shell_commands, param_shell_command_max_timeout_seconds

	rclpy.init(args=arguments)
	node = rclpy.create_node('vizanti_flask_node')
	manual_tf = ManualMapTransforms(node)
	node.declare_parameter('host', '0.0.0.0')
	node.declare_parameter('port', param_port)
	node.declare_parameter('port_rosbridge', param_port_rosbridge)
	node.declare_parameter('flask_debug', False)
	node.declare_parameter('base_url', param_base_url)
	node.declare_parameter('compression', param_compression)
	node.declare_parameter('default_widget_config', param_default_widget_config)
	node.declare_parameter('default_operator_settings', param_default_operator_settings)
	node.declare_parameter('behavior_tree_folder', param_behavior_tree_folder)
	node.declare_parameter('behavior_tree_runs_folder', param_behavior_tree_runs_folder)
	node.declare_parameter('copy_demo_trees', param_copy_demo_trees)
	node.declare_parameter('demo_behavior_tree_source', param_demo_behavior_tree_source)
	node.declare_parameter('allow_shell_commands', param_allow_shell_commands)
	node.declare_parameter('shell_command_max_timeout_seconds', param_shell_command_max_timeout_seconds)

	param_host = node.get_parameter('host').value
	param_port = node.get_parameter('port').value
	param_port_rosbridge = node.get_parameter('port_rosbridge').value
	param_base_url = node.get_parameter('base_url').value
	param_compression = node.get_parameter('compression').value
	param_default_widget_config = node.get_parameter('default_widget_config').value
	param_default_operator_settings = node.get_parameter('default_operator_settings').value
	param_behavior_tree_folder = os.path.expanduser(node.get_parameter('behavior_tree_folder').value)
	param_behavior_tree_runs_folder = os.path.expanduser(
		node.get_parameter('behavior_tree_runs_folder').value)
	param_copy_demo_trees = node.get_parameter('copy_demo_trees').value
	param_demo_behavior_tree_source = os.path.expanduser(node.get_parameter('demo_behavior_tree_source').value)
	param_allow_shell_commands = node.get_parameter('allow_shell_commands').value
	param_shell_command_max_timeout_seconds = node.get_parameter('shell_command_max_timeout_seconds').value
	return rclpy, param_host

def list_ros_launch_params():
	params = {
		"port": param_port,
		"port_rosbridge": param_port_rosbridge,
		"compression": param_compression
	}
	js_module = f"const params = {json.dumps(params)};\nexport default params;"
	response = make_response(js_module)
	response.headers['Content-Type'] = 'application/javascript'
	return response


def api_error(message, status=400):
	return jsonify({"error": message}), status


def request_json_object():
	payload = request.get_json(silent=True)
	return payload if isinstance(payload, dict) else None


def add_manual_map_frame():
	if manual_tf is None:
		return api_error("ROS is unavailable on the Vizanti server.", 503)
	payload = request_json_object() or {}
	frame_id = payload.get('frameId')
	if (not isinstance(frame_id, str) or frame_id == 'earth'
	    or not re.fullmatch(r'[\w.-]+(?:/[\w.-]+)*', frame_id, re.ASCII)):
		return api_error("Invalid manual map frame ID.")

	def read_vector(name, axes):
		values = payload.get(name)
		if not isinstance(values, dict) or any(type(values.get(axis)) not in (int, float) for axis in axes):
			raise ValueError(f"Invalid {name}.")
		vector = {axis: float(values[axis]) for axis in axes}
		if not all(math.isfinite(value) for value in vector.values()):
			raise ValueError(f"Invalid {name}.")
		return vector

	try:
		translation = read_vector('translation', 'xyz')
		rotation = read_vector('rotation', 'xyzw')
		if not math.isclose(math.hypot(*rotation.values()), 1, abs_tol=1e-6):
			raise ValueError("Invalid rotation quaternion.")
	except (ValueError, OverflowError) as error:
		return api_error(str(error))
	return jsonify({"published": manual_tf.add(frame_id, translation, rotation)})


def execute_shell_command():
	payload = request_json_object()
	if payload is None:
		return api_error("Request body must be a JSON object.")
	try:
		return jsonify(service_handler.execute_command(
			payload.get("command"),
			payload.get("timeoutSeconds", 10),
			payload.get("background", False),
			payload.get("sessionId", "default"),
			payload.get("persistent", False),
		))
	except PermissionError as error:
		return api_error(str(error), 403)
	except ValueError as error:
		return api_error(str(error))


def read_shell_output():
	payload = request_json_object()
	if payload is None:
		return api_error("Request body must be a JSON object.")
	try:
		return jsonify(service_handler.read_shell_output(
			payload.get("sessionId", "default"),
			payload.get("outputCursor", 0),
		))
	except PermissionError as error:
		return api_error(str(error), 403)
	except ValueError as error:
		return api_error(str(error))
	except RuntimeError as error:
		return api_error(str(error), 503)


def complete_shell_command():
	payload = request_json_object()
	if payload is None:
		return api_error("Request body must be a JSON object.")
	try:
		return jsonify(service_handler.complete_command(
			payload.get("sessionId", "default"),
			payload.get("command", ""),
			payload.get("cursor"),
			payload.get("tabCount", 1),
		))
	except PermissionError as error:
		return api_error(str(error), 403)
	except ValueError as error:
		return api_error(str(error))
	except RuntimeError as error:
		return api_error(str(error), 503)


def send_shell_control():
	payload = request_json_object()
	if payload is None:
		return api_error("Request body must be a JSON object.")
	try:
		return jsonify(service_handler.send_control(
			payload.get("sessionId", "default"),
			payload.get("key"),
		))
	except PermissionError as error:
		return api_error(str(error), 403)
	except ValueError as error:
		return api_error(str(error))
	except RuntimeError as error:
		return api_error(str(error), 503)


def get_node_parameters():
	node_name = request.args.get("node", "")
	try:
		return jsonify({"parameters": service_handler.get_node_parameters(node_name)})
	except ValueError as error:
		return api_error(str(error))
	except RuntimeError as error:
		return api_error(str(error), 503)
	except Exception as error:
		if node is not None:
			node.get_logger().warning(f"Failed to fetch parameters from {node_name}: {error}")
		return api_error("Could not fetch parameters from the requested node.", 502)


def set_node_parameter():
	payload = request_json_object()
	if payload is None:
		return api_error("Request body must be a JSON object.")
	node_name = payload.get("node")
	name = payload.get("name")
	value = payload.get("value")
	try:
		return jsonify(service_handler.set_node_parameter(node_name, name, value))
	except LookupError as error:
		return api_error(str(error), 404)
	except ValueError as error:
		return api_error(str(error))
	except RuntimeError as error:
		return api_error(str(error), 503)
	except Exception as error:
		if node is not None:
			node.get_logger().warning(f"Failed to set {node_name}/{name}: {error}")
		return api_error("Could not set the requested parameter.", 502)


def recording_status():
	return jsonify(service_handler.recording_status())


def set_recording():
	payload = request_json_object()
	if payload is None:
		return api_error("Request body must be a JSON object.")
	try:
		return jsonify(service_handler.set_recording(
			payload.get("topics"), payload.get("start"), payload.get("path"),
			payload.get("detached", False), payload.get("heartbeat", False),
			payload.get("split_duration_seconds", 0)))
	except ValueError as error:
		return api_error(str(error))

def serve_static(path):
	return send_from_directory(app.static_folder, path)

@app.after_request
def add_caching_and_compression(response):
	if response.status_code != 200:
		return response

	# images and other binary assets are safe to cache for a day,
	# text content stays no-cache so the browser revalidates via ETag and gets cheap 304s
	if response.mimetype in COMPRESSIBLE_MIMETYPES:
		response.headers['Cache-Control'] = 'no-cache'
	else:
		response.headers['Cache-Control'] = 'public, max-age=86400'
		return response

	response.direct_passthrough = False
	data = response.get_data()

	content_hash = hashlib.md5(data).hexdigest()
	accepts_gzip = 'gzip' in request.headers.get('Accept-Encoding', '').lower()

	if accepts_gzip and len(data) > 512:
		compressed = gzip_cache.get(content_hash)
		if compressed is None:
			compressed = gzip.compress(data, 6)
			if len(gzip_cache) >= GZIP_CACHE_MAX_ENTRIES:
				gzip_cache.clear()
			gzip_cache[content_hash] = compressed

		if len(compressed) < len(data):
			response.set_data(compressed)
			response.headers['Content-Encoding'] = 'gzip'
			response.headers['Vary'] = 'Accept-Encoding'
			response.set_etag(content_hash + '-gz')
		else:
			response.set_etag(content_hash)
	else:
		response.set_etag(content_hash)

	# turns the response into a 304 if the client's If-None-Match matches
	return response.make_conditional(request)

class ServerThread(threading.Thread):
	def __init__(self, app, host='0.0.0.0', port=5000):
		threading.Thread.__init__(self)
		self.daemon = True

		self.log = logging.getLogger('waitress')
		self.log.setLevel(logging.INFO)
		handler = logging.StreamHandler()
		handler.setFormatter(logging.Formatter(
			'[%(levelname)s] [%(asctime)s] [waitress]: %(message)s '
		))
		self.log.addHandler(handler)

		self.app = app
		self.host = host
		self.port = port
		self.ctx = app.app_context()
		self.ctx.push()
		
		self._server = None
		self._stop_event = threading.Event()

	def run(self):
		sockets = {}
		self._server = create_server(self.app, map=sockets, host=self.host, port=self.port)
		try:
			while sockets and not self._stop_event.is_set():
				wasyncore.loop(timeout=0.25, count=1, map=sockets,
				               use_poll=self._server.adj.asyncore_use_poll)
		finally:
			# Waitress workers notify the I/O loop on completion. Keep the
			# trigger open while they finish and queued requests are cancelled.
			try:
				self._server.task_dispatcher.shutdown()
			finally:
				wasyncore.close_all(sockets)
		
	def shutdown(self):
		self._stop_event.set()
		self.log.info("Waitress server shutting down...")

def main(args=None):
	global node, param_base_url, param_port, param_port_rosbridge, param_compression, param_default_widget_config
	global param_behavior_tree_folder, param_behavior_tree_runs_folder
	global param_copy_demo_trees, param_demo_behavior_tree_source
	global bt_run_manager
	global service_handler

	arguments = list(sys.argv[1:] if args is None else args)
	ros_runtime = None
	param_host = '0.0.0.0'
	flask_debug = False
	if is_ros_launch(arguments):
		ros_runtime, param_host = configure_ros_node(arguments)
		flask_debug = node.get_parameter('flask_debug').value
	os.makedirs(param_behavior_tree_folder, exist_ok=True)
	bt_file_manager.set_root(param_behavior_tree_folder)
	if not bt_run_manager.set_root(param_behavior_tree_runs_folder):
		raise RuntimeError(f'Unable to create behavior-tree run storage: {param_behavior_tree_runs_folder}')

	if param_copy_demo_trees:
		if not param_demo_behavior_tree_source:
			from ament_index_python.packages import get_package_share_directory
			param_demo_behavior_tree_source = os.path.join(
				get_package_share_directory('vizanti_demos'), 'behavior_trees')
		copy_demo_trees(param_behavior_tree_folder, param_demo_behavior_tree_source)
		logging.getLogger(__name__).info(
			"Demo behavior trees copied to %s", param_behavior_tree_folder)

	if param_default_widget_config != "":
		param_default_widget_config = os.path.expanduser(param_default_widget_config)
	else:
		param_default_widget_config = os.path.join(app.static_folder, "assets/default_layout.json")

	logging.getLogger(__name__).info("Default widget config set to %s", param_default_widget_config)

	app.debug = flask_debug
	service_handler = ServiceHandler(
		node,
		allow_shell_commands=param_allow_shell_commands,
		shell_command_max_timeout_seconds=param_shell_command_max_timeout_seconds,
	)
	app.add_url_rule(param_base_url + '/', 'index', index)
	app.add_url_rule(param_base_url + '/operator', 'operator', operator_page)
	app.add_url_rule(param_base_url + '/api/operator/layout', 'operator_layout', operator_layout)
	app.add_url_rule(param_base_url + '/api/operator/workspace', 'operator_workspace', operator_workspace,
	                 methods=['GET', 'POST'])
	app.add_url_rule(param_base_url + '/templates/files', 'list_template_files', list_template_files)
	app.add_url_rule(param_base_url + '/assets/robot_model/paths', 'list_robot_model_files', list_robot_model_files)
	app.add_url_rule(param_base_url + '/ros_launch_params', 'ros_launch_params', list_ros_launch_params)
	app.add_url_rule(param_base_url + '/default_widget_config', 'get_default_widget_config', get_default_widget_config)
	app.add_url_rule(param_base_url + '/api/shell/execute', 'execute_shell_command', execute_shell_command, methods=['POST'])
	app.add_url_rule(param_base_url + '/api/shell/output', 'read_shell_output', read_shell_output, methods=['POST'])
	app.add_url_rule(param_base_url + '/api/shell/complete', 'complete_shell_command', complete_shell_command, methods=['POST'])
	app.add_url_rule(param_base_url + '/api/shell/control', 'send_shell_control', send_shell_control, methods=['POST'])
	app.add_url_rule(param_base_url + '/api/ros2/parameters', 'get_node_parameters', get_node_parameters, methods=['GET'])
	app.add_url_rule(param_base_url + '/api/ros2/parameters', 'set_node_parameter', set_node_parameter, methods=['POST'])
	app.add_url_rule(param_base_url + '/api/ros2/recording', 'recording_status', recording_status, methods=['GET'])
	app.add_url_rule(param_base_url + '/api/ros2/recording', 'set_recording', set_recording, methods=['POST'])
	app.add_url_rule(param_base_url + '/api/ros2/manual-map-frame', 'add_manual_map_frame',
	                 add_manual_map_frame, methods=['POST'])
	app.add_url_rule(param_base_url + '/api/openseamap/<layer>/<int:z>/<int:x>/<int:y>.png',
	                 'openseamap_tile', get_openseamap_tile)
	register_routes(app, param_base_url, bt_file_manager)
	register_run_routes(app, param_base_url, bt_run_manager)
	app.add_url_rule(param_base_url + '/<path:path>', 'serve_static', serve_static)

	server = ServerThread(app, param_host, param_port)
	server.start()

	logging.getLogger(__name__).info(
		"Flask server running at http://%s:%s%s", param_host, param_port, param_base_url)
	logging.getLogger(__name__).info("Public directory set as %s", get_public_dir())

	try:
		if node is not None:
			ros_runtime.spin(node)
		else:
			server.join()
	except KeyboardInterrupt:
		pass
	finally:
		server.shutdown()
		server.join()
		if node is not None:
			node.destroy_node()
			ros_runtime.try_shutdown()

if __name__ == '__main__':
	main()
