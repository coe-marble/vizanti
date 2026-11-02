# Vizanti development guide

This repository is the standalone COE Marble fork of Vizanti. It retains the
original BSD-3-Clause license, but its architecture, supported plugins, and
release decisions are maintained here. Do not assume that the upstream wiki or
an upstream branch describes this fork; use this guide and the source in this
repository as the project reference.

Vizanti is a browser-based ROS 2 dashboard and 2D mission-planning tool. It is
not an RViz2 replacement and does not render URDF geometry or a 3D scene. The
`Robot Model` plugin renders a 2D sprite attached to a TF frame.

Browser-native 3D rendering is a near-term roadmap item. It will complement
the existing 2D mission view; RViz2-equivalent feature coverage will be built
incrementally. Contributions are welcome, including design proposals, renderer
work, ROS message adapters, test coverage, documentation, and plugin work.

For the complete shipped-plugin inventory and their ROS interfaces, see
[PLUGINS.md](PLUGINS.md).

## Project layout

| Path | Responsibility |
| --- | --- |
| `vizanti/` | ROS package that depends on the server package. |
| `vizanti_server/` | Flask server, launch files, browser client, templates, and tests. |
| `vizanti_server/public/templates/` | One directory per plugin. Templates, views, and plugin JavaScript live together. |
| `vizanti_server/public/js/modules/` | Shared browser modules: persistence, TF, ROS adapters, endpoint editing, vehicle selection, and UI helpers. |
| `vizanti_cpp/` | C++ ROS utilities, currently including TF consolidation. |
| `vizanti_demos/` | Demo launch files, messages, and assets. |

## Runtime architecture

```text
ROS 2 graph
    │
    ├── rosbridge_server or rws ──────────────┐
    ├── rosapi (rosbridge launch only)        │
    └── vizanti_cpp/tf_consolidator           │
                                               ▼
Flask server (`vizanti_server/scripts/server.py`) ── static client/templates
                                               │
                                               ▼
Browser: adapters → endpoint service → plugins → 2D canvas / controls
```

The standard launch file starts rosbridge, rosapi, Flask, and the TF
consolidator. The RWS launch replaces rosbridge and rosapi with `rws_server`.
Both serve the application on port `5000` by default and use port `5001` for
the ROS websocket backend.

## Local development setup

This workspace targets ROS 2. The current branch's package metadata is the
source of truth for supported distributions and dependencies.

1. Clone this repository into a ROS 2 workspace's `src/` directory.
2. Resolve dependencies with `rosdep` for the packages in this repository.
3. Build the workspace with `colcon build`.
4. Source the workspace and launch one of the following:

   ```bash
   ros2 launch vizanti_server vizanti_server.launch.py
   # or, when the RWS backend is installed:
   ros2 launch vizanti_server vizanti_rws.launch.py
   ```

5. Open `http://<robot-or-host-ip>:5000` in a browser.

Launch arguments include `port`, `port_rosbridge`, `base_url`,
`default_widget_config`, and `flask_debug`. The behavior-tree storage path and
shell execution policy are also launch-configurable.

### Security boundary

Vizanti is intended for a trusted robot network. The standard launch file
binds the web server and websocket backend to all interfaces. The Shell plugin
can execute commands only when `allow_shell_commands` is enabled; disable it
for any shared or untrusted deployment:

```bash
ros2 launch vizanti_server vizanti_server.launch.py allow_shell_commands:=false
```

Never expose a Vizanti instance directly to the public internet.

## Client conventions

The frontend is vanilla ES modules plus HTML templates. On startup the server
collects the contents of `public/templates/`; `main.js` instantiates plugin
templates and replaces every `{uniqueID}` token with the instance identifier.
Each plugin can provide these files:

| File | Required | Purpose |
| --- | --- | --- |
| `<plugin>_icon.html` | Yes | Taskbar icon and entry point. |
| `<plugin>_modal.html` | Usually | Configuration and status UI. |
| `<plugin>_view.html` | For map renderers | Canvas layer; declare its Z-order. |
| `<plugin>_script.js` | Yes | Plugin behavior and shared-module imports. |
| `<plugin>_worker.js` | Optional | Off-main-thread decoding or rendering work. |

Plugin state belongs in the `persistent` module's settings object and must be
keyed by `{uniqueID}`. Avoid module-global configuration that would couple two
instances of the same plugin. Use the shared `Status` helper for errors and
warnings, and unsubscribe or dispose resources when a plugin is removed.

## Endpoint and Robot Model model

### Terminology

An **adapter configuration** identifies how Vizanti reaches a robot. The
current `ros2` adapter owns two fields:

| Field | Meaning |
| --- | --- |
| `namespace` | ROS namespace used to filter discovered topics and services. A manually entered relative endpoint is resolved under this namespace. |
| `tfFrame` | Robot frame used by the Robot Model sprite and by plugins that need the robot's frame. |

An **endpoint configuration** identifies a plugin's own ROS interface: its
topic, service, or action; native message type; and any endpoint-specific
fields. The adapter owns discovery and conversion between a native ROS message
and Vizanti's GUI message type.

### Robot Model is the vehicle descriptor

The UI calls this plugin **Robot Model**. It is a 2D sprite renderer, not a
URDF robot-model renderer. In addition to its visual settings, each Robot
Model registers a vehicle descriptor containing:

- a stable widget ID and operator-facing robot name;
- the selected adapter and its configuration (`namespace` and `tfFrame` for
  ROS 2); and
- the TF frame used to place the sprite.

Configure one Robot Model per robot. Name it clearly, select its namespace,
and set the frame that identifies the vehicle, normally `base_link`. Selecting
the Robot Model in the dashboard makes it the current vehicle for plugins that
act on the selected vehicle.

### Reusing a robot descriptor in an IO plugin

Endpoint-aware plugins offer a **Configuration** choice:

- **Manual** exposes adapter fields and endpoint fields in the plugin.
- **Robot Model** lets the operator select a registered Robot Model. The
  plugin inherits that model's adapter configuration and only shows fields it
  owns, such as the camera topic, command topic, service, or action.

This removes repeated namespace and TF-frame entry while preserving an
important distinction: a Robot Model identifies *which robot*; a plugin still
selects *which interface on that robot* it uses. For example, a battery plugin
still needs a battery topic, while its topic picker is filtered to the selected
robot's namespace.

For contributors, use `createEndpointConfiguration()` from
`public/js/modules/endpoint_configuration_editor.js`, provide
`getRobotModels: vehicleSelectionModule.getRegisteredVehicles`, and persist
the returned configuration. Do not copy the robot namespace into a plugin's
settings. At runtime use the editor's `activeConfiguration`; it combines the
selected Robot Model's adapter configuration with the plugin-owned endpoint.

The current Robot Model-aware plugins are: Altimeter, Area, Battery,
Behavior Tree Manager, Button, Compressed Image, Grid Cells, Initial Pose,
Map, Marker Array, Navball, Pose Tracker, Path, Point Cloud, Pose Array,
Pose, Range, Satellite Tiles, Laser Scan, 2D Nav Goal, Survey Mission,
Joystick Teleop, Temperature, and Waypoint Mission.

## Adding a plugin

1. Create a lowercase directory in `vizanti_server/public/templates/`.
2. Add an icon, modal, script, and, for a map renderer, a view canvas. Add the
   plugin to `add/add_modal.html` so it is discoverable.
3. Import shared services rather than duplicating ROS, TF, persistence, or
   vehicle-selection logic.
4. For ROS data, define the GUI message type and use `endpointService` through
   `createEndpointConfiguration()`. This preserves adapter independence and
   enables Robot Model inheritance.
5. Use the adapter contract in `public/js/modules/adapters/contract.js` when
   adding a protocol or a native message mapping. Adapters own endpoint
   discovery, namespace resolution, serialization, and ROS operations.
6. Add or extend a Node/Mocha plugin-harness test under
   `vizanti_server/test/templates/` for behavior that can be tested without a
   live robot.
7. Document the new plugin in [PLUGINS.md](PLUGINS.md), including its ROS
   interface, whether it is Robot Model-aware, and any safety implications.

## Validation

The server package includes Python and Node/Mocha tests. Do not assume a
browser-only change is safe because it loads: verify template instantiation,
persistence migration, endpoint selection, and cleanup. Run only the tests
relevant to the change, for example:

```bash
colcon test --packages-select vizanti_server
colcon test-result --verbose
```

For a plugin change, also check a live ROS graph with both manual endpoint
configuration and Robot Model configuration. Confirm that a relative manual
endpoint resolves under the selected namespace and that selecting a different
Robot Model refreshes endpoint discovery.
