# Vizanti plugin reference

This is the plugin inventory for the COE Marble Vizanti fork. A plugin is a
template directory under `vizanti_server/public/templates/`. The **Robot Model
aware** column means the plugin can inherit adapter configuration from a
selected Robot Model instead of asking again for a namespace and TF frame.

ROS interface names describe the data or operation the plugin expects; the ROS
2 adapter may support more than one compatible native message type. Exact
discovery and conversion rules live in
`vizanti_server/public/js/modules/adapters/ros2.js`.

## Map and sensor visualization

| Plugin | ROS data / operation | What it does | Robot Model aware |
| --- | --- | --- | --- |
| Altimeter | Float data; optional float command endpoint | Shows a depth or altitude gauge. A click can mark and publish the current value when its command endpoint is configured. | Yes |
| Battery | `sensor_msgs/msg/BatteryState` | Displays charge and power-state information. | Yes |
| Compressed Image | Image data, including `sensor_msgs/msg/CompressedImage` through the image mapping | Displays a camera image. | Yes |
| Grid | TF frame only | Draws a configurable 2D XY grid relative to a selected frame. | No |
| Grid Cells | `nav_msgs/msg/GridCells` | Renders populated grid cells. It can render at the latest transform to match RViz-style visualization. | Yes |
| Laser Scan | `sensor_msgs/msg/LaserScan` | Renders a 2D laser scan with configurable visual style and delivery throttling. | Yes |
| Map | `nav_msgs/msg/OccupancyGrid` | Renders occupancy maps and costmaps. It can render at the latest transform to reduce apparent lag. | Yes |
| Marker Array | `visualization_msgs/msg/MarkerArray` | Renders supported marker types in the 2D view. `POINTS` and `MESH_RESOURCE` are not supported. | Yes |
| Navball | `sensor_msgs/msg/Imu` | Shows an attitude indicator from IMU orientation. | Yes |
| Path | `nav_msgs/msg/Path` | Draws a path in the map view. | Yes |
| Point Cloud | `sensor_msgs/msg/PointCloud2` | Draws a 2D projection of a point cloud with configurable colour handling and throttling. | Yes |
| Pose | `geometry_msgs/msg/PoseStamped` or `PoseWithCovarianceStamped` | Renders a pose and its 2D covariance representation. | Yes |
| Pose Array | `geometry_msgs/msg/PoseArray` or compatible particle cloud | Renders a set of poses, such as localization particles. | Yes |
| Pose Tracker | `nav_msgs/msg/Odometry` | Tracks pose history, displays it, and can export `x,y,yaw` data for analysis or mission import. | Yes |
| Range | `sensor_msgs/msg/Range` | Renders a range-sensor cone or reading. | Yes |
| Robot Model | TF frame | Renders a configurable 2D sprite attached to a robot TF link and registers the vehicle descriptor used by other plugins. It is not a URDF or 3D model plugin. | Defines the descriptor |
| Satellite Tiles | `sensor_msgs/msg/NavSatFix`; optional `PoseStamped` go-to endpoint | Overlays cached web-map tiles in a local ENU frame and can send a selected point to a configured navigation endpoint. | Yes |
| TF Frame Renderer | TF graph | Displays TF frames and axes in the 2D view. | No |
| Temperature | `sensor_msgs/msg/Temperature` | Displays temperature with configurable threshold colours. | Yes |

## Mission, command, and automation

| Plugin | ROS data / operation | What it does | Robot Model aware |
| --- | --- | --- | --- |
| 2D Nav Goal | Pose topic or compatible command endpoint | Lets an operator place a pose goal in the map view and publishes it to the configured endpoint. | Yes |
| 2D Pose Estimate | `geometry_msgs/msg/PoseWithCovarianceStamped` | Lets an operator set an initial localization pose with covariance. | Yes |
| Area | Polygon topic | Lets an operator drag a bounding area in the map and publishes the polygon. | Yes |
| Behavior Tree Manager | Configured behavior-tree action plus related services/topics | Creates, edits, deploys, runs, and inspects behavior trees. The selected Robot Model supplies the robot namespace. | Yes |
| Button | Bool or empty topic; Empty, Trigger, or SetBool service | Provides a configurable command button; Bool endpoints may also reflect state. | Yes |
| Joystick Teleop | `geometry_msgs/msg/Twist` or `TwistStamped` | Publishes virtual-joystick commands, with axis, key-binding, and deceleration options. | Yes |
| Parameter Reconfigure | ROS node parameter services | Lists supported node parameters and updates supported scalar values. | No; it has its own adapter configuration |
| Recorder | Adapter recording operation | Selects topics and controls ROS bag recording, including detached mode and time splitting. | No; it has its own adapter configuration |
| Shell | Server command API | Provides a browser terminal panel for permitted server-side commands. It is disabled by launch policy when `allow_shell_commands:=false`. | No |
| Survey Mission | Path topic | Builds a polygon-constrained survey/lawnmower path and publishes the resulting route. | Yes |
| Waypoint Mission | Path topic | Creates, edits, imports, and publishes a waypoint path. | Yes |

## Dashboard and diagnostics

| Plugin | ROS data / operation | What it does | Robot Model aware |
| --- | --- | --- | --- |
| Add Widgets | ROS topic discovery | Lists plugin types and creates widgets; its topic view groups available widgets by discovered ROS topic type. | No |
| Folder | None | Groups taskbar widgets into a folder. | No |
| Global Settings | Browser persistence and TF/view settings | Selects global settings and imports, exports, or resets dashboard state. | No |
| Layout Inspector | `rpp_ros_interfaces/msg/ControlLayout` and sibling `NumericSample` topics | Graphs multiple layouts with live state/command values, field details, and stale-data indicators. | No; it has its own adapter configuration |
| Speedometer | TF transforms | Calculates speed from frame motion and displays current, minimum, and maximum values in selected units. | No |
| Topic Inspector | Any discovered ROS topic | Displays publisher/subscriber metadata and raw message contents for debugging. | No; it has its own endpoint configuration |

## Layout Inspector

Choose **Add Widgets → Layout Inspector**, then **Configure** in the graph panel.
Select an adapter connection and add discovered layout topics, or enter fully
qualified topic names, one per line. Press **Apply**. Each widget retains its own
configuration in the dashboard and can inspect several layout publishers.

For `/control_script/layout`, live values come from `/control_script/state` and
`/control_script/command`. Layout messages redraw the graph only when descriptions
change; live values refresh every 0.5 seconds. Invalid values are marked invalid;
old samples are marked stale using the configurable receipt-age threshold.
The graph retains the last layout when its publisher disconnects. Search fields,
resources, or component names; scroll to zoom, drag the background to pan, and click
fields for frames, shapes, offsets, timestamps, and controller horizon details.

Solid edges show compatible field descriptions within a layout. They do not claim
runtime routing. Dashed edges identify unreported actuation mapping; allocator
identities, cascade internals, and live controller/reference values are absent
from the current `ControlLayout` message. Retained-layout delivery uses rosbridge's
QoS selection: start publishers before subscribing, or press Apply after they start.
No separate Python process or HTTP server is needed.

## Robot Model endpoint workflow

The Robot Model plugin is the entry point for multi-robot configuration. It
combines a visual 2D sprite with a registered vehicle descriptor:

```text
Robot Model
  ├── Name: "survey-boat-01"
  ├── Adapter: ROS2
  ├── Namespace: /survey_boat_01
  └── TF frame: base_link
           │
           ▼
Endpoint-aware plugin
  ├── Configuration: Robot Model
  ├── Robot Model: survey-boat-01
  └── Plugin endpoint: camera/front/image, cmd_vel, battery_state, ...
```

When a plugin uses this mode, it inherits the robot's adapter configuration.
For ROS 2, discovery is filtered to the selected namespace, and a manually
entered relative endpoint such as `cmd_vel` is resolved as
`/survey_boat_01/cmd_vel`. An absolute endpoint remains absolute. The plugin
does not duplicate the namespace or TF-frame fields in its saved settings.

The endpoint itself deliberately remains plugin-owned. A Robot Model cannot
know whether a particular plugin should use `camera/front/image`, `cmd_vel`, or
`battery_state`; keeping that selection in the plugin makes one vehicle
descriptor reusable across many independent IO widgets.

## Adding custom Robot Model sprites

Place a PNG sprite in
`vizanti_server/public/assets/robot_model/` or one of its category directories.
The file name must start with an underscore. The Robot Model gallery uses the
file name as the label and rotates the sprite around its image centre. Set the
robot length and optional XY/yaw offsets in the plugin to align the sprite with
its configured TF frame.
