# Vizanti AI agents and Jev decision service

**Status:** proposal

This design covers the Vizanti conversational AI plugin, a read-only background
agent, the marble_agents ROS 2 package, Jev decisions, and a BehaviorTree.CPP
adapter. It separates a model suggesting an operation from the system
authorising and executing it. A model response is never authority to alter a
robot, a configuration, or software.

## Goals

- Provide an AI Agent Vizanti widget with conversations, streaming responses,
  search, history, archive, and restore.
- Start every new agent in read-only mode. It can inspect explicitly allowed
  dashboard and robot snapshots, but cannot modify ROS, files, Vizanti, or the
  robot until an authorised user grants a narrowly scoped authoring workflow.
- Keep provider keys and ROS credentials on the server. The browser receives
  neither.
- Provide a concurrent Jev ROS 2 service for typed yes, no, and unknown
  decisions.
- Use Jev from a non-blocking BehaviorTree.CPP node.
- Allow a reviewed set of sensor and state context providers to be selected by
  a Jev decision profile.

## Non-goals

The first release does not execute shell commands, publish control commands,
change parameters, change behavior trees, or modify policy. It also does not
give an external AI provider an unbounded ROS graph or sensor stream.

RPP authoring is the exception to "read-only", but only through the controlled
workflow in this document. It creates a versioned plugin candidate in an
isolated RPP workspace, validates and starts it independently, then makes it
available to new work. It never overwrites or unloads the implementation used
by an active behavior.

## Architecture

~~~text
Vizanti AI Agent widget
  |
  | authenticated request; no provider or ROS secrets
  v
Vizanti AI gateway
  |- conversation store and audit log
  |- identity, policy, approval, redaction, and rate limits
  |- read-only context broker ---------------- ROS 2 and dashboard state
  |- RPP authoring controller ---------------- isolated build and activation
  '- provider adapters ----------------------- OpenAI-compatible or local AI
                                                    |
                                      model requests a declared tool
                                                    |
                                                    v
                                  gateway validates and executes the request

ROS 2
  marble_agents / jev_decision_server
       ^                       |
       | service requests      | typed decision result
       '--- labust_nav2_behavior_tree::JevCondition

RPP runtime
  versioned registry -> isolated component server -> newly active component
~~~

The gateway is the only component that calls an AI provider. A model can
request a declared tool, but the gateway owns its implementation, validates
arguments, applies policy, and supplies the result. This follows the normal
function-calling model described in the official OpenAI
[function-calling guide](https://developers.openai.com/api/docs/guides/function-calling).

## AI Agent Vizanti plugin

The browser plugin is a normal multi-instance Vizanti widget. One widget shows
one selected conversation.

### User experience

- Conversations display title, model/provider label, robot scope, last
  activity, archive state, and search.
- The response pane streams text and visibly records context sources, tool
  requests, approvals, denials, and final results.
- New conversations show an Observe capability badge. They do not imply robot
  control.
- Archive hides a conversation from the active list but preserves it. Restore
  returns the same conversation unchanged.
- An answer that used robot data links to its time-bounded context snapshot and
  the policy decision that allowed it.

The browser is only an interface. It must not be trusted to supply a user role,
a robot scope, or an approval. The gateway derives these from the authenticated
request.

### Conversation and audit persistence

The gateway owns a database with at least these records:

| Record | Required content |
| --- | --- |
| Conversation | Opaque ID, owner/tenant, title, timestamps, archive timestamp, selected robot scope |
| Message | Conversation ID, role, content, provider response ID, timestamp, content classification |
| Context snapshot | Immutable ID, source IDs, timestamps, schema version, redaction result, byte/token count |
| Tool request | Model request, validated arguments, policy outcome, approval ID, execution result, timestamps |
| Audit event | Authenticated principal, action, robot/resource scope, decision, reason, correlation ID |

Do not persist provider keys, ROS credentials, or unredacted secrets. By
default, persist bounded structured sensor summaries and source timestamps
instead of raw sensor payloads. Retention, export, and deletion are deployment
policy; they are not model tools.

## Identity, permissions, and approvals

Vizanti targets a trusted robot network today. That is not enough for
per-person permissions. Before enabling anything beyond read-only assistance,
a deployment needs a trusted identity boundary, such as an authenticated
reverse proxy using OIDC, client certificates, or an equivalent site identity
provider. The gateway accepts only identity claims verified by that boundary.

### Initial roles

| Role | Default authority |
| --- | --- |
| Viewer | Create, read, archive, and restore own read-only conversations; inspect allowed snapshots |
| Operator | Viewer authority plus request approved operational actions for assigned robots; cannot self-approve |
| Maintainer | Manage agent definitions, context registry, policy, deployment configuration, and approved RPP plugin lifecycles; does not bypass action approval |
| Approver | Approve eligible operator requests in assigned scopes; must differ from requester for high-impact actions |

A policy must prevent one authenticated identity from both requesting and
approving a high-impact action.

### Capability grants

Avoid a broad robot-control permission. Every gateway tool has a short-lived,
server-enforced capability grant containing:

- operation, such as read.topic_summary or bt.deploy;
- resource scope: robot ID, namespace, exact topic/service/action, and
  optionally a parameter name;
- authenticated principal and conversation/session;
- expiry and single-use semantics for approval-backed operations;
- request-rate, payload-size, deadline, and concurrency limits; and
- policy version, audit correlation ID, and, where required, approval record.

The gateway validates the capability immediately before execution and fails
closed if it cannot resolve identity, policy, or scope.

### Permission classes

| Class | Examples | Handling |
| --- | --- | --- |
| Observe | Health summary, TF pose, behavior-tree state | Available to a read-only agent only when user and source policy allow it |
| Recommend | Explain an anomaly; draft a BT or RPP proposal | No side effect; output is a proposal |
| Prepare | Create a staged artifact; validate configuration | Explicit request plus scoped grant; isolated workspace only |
| Author and register | Generate, validate, register, and start an RPP plugin candidate | Maintainer request, isolated RPP home, immutable version, and approval before activation |
| Act | Publish command; change parameter; deploy/run BT | Explicit request, policy check, visible confirmation, and eligible second-party approval |
| Administer | Change policy, providers, or context registry | Maintainer workflow only; never model-callable |

The first delivery exposes only Observe and Recommend. RPP authoring is added
only after its isolated build and activation controls are available. Adding a
button must not grant a new capability.

### Provider and secrets

Provider credentials reside in deployment-managed secret storage or the gateway
process environment. They never appear in browser storage, Vizanti persistence,
ROS parameters exposed to clients, prompts, or logs. A provider-adapter
interface permits an OpenAI-compatible provider, an on-site model, or another
approved backend without changing the permission model.

Requests to an external provider receive only the minimum validated and
redacted context needed for the task. Before the first message, the user sees
the provider and whether selected context leaves the robot network.

## Read-only context broker

Neither the conversational agent nor Jev receives unrestricted rosbridge
access. Both call registered context providers with typed queries and receive
bounded immutable snapshots.

Each provider declares:

- a stable provider ID and schema version;
- required ROS interfaces and permitted robot/namespace scope;
- fields and question classes it may expose;
- freshness and maximum payload limits;
- normalisation and redaction rules; and
- an owner and review status.

Examples: vehicle_health, navigation_state, battery_summary, latest_pose,
perception_summary, and behavior_tree_state. Providers query ROS locally,
return small typed summaries, and never interpolate arbitrary user prompt text
into a ROS request.

A decision profile combines a reviewed question template, expected answer
schema, allowed context-provider IDs, freshness requirement, and thresholds.
Jev runs profiles, not free-form questions supplied by a BT. This prevents
prompt injection and makes every data source inspectable and versioned.

## RPP online plugin authoring and activation

RPP is the runtime extension mechanism for this design. In the current RPP
model, a plugin type is a Cap'n Proto contract; a plugin is a C++ or Python
implementation of that contract; and a component is a configured runtime
instance. The registrator validates and registers plugins and plugin types,
generates cross-language interfaces, and the C++ or Python runtime loads an
implementation. See the local RPP
[plugin-type documentation](https://github.com/coe-marble/rpp_dev/blob/main/rpp_docs/docs/plugins-and-plugin-types.md)
and [architecture](https://github.com/coe-marble/rpp_dev/blob/main/rpp_docs/docs/architecture.md).

The AI Agent may author a new RPP plugin or a new plugin type online, but it
does so as an explicit Author and register operation. A newly created AI
conversation has none of this authority. The operation is scoped to a single
robot deployment and RPP workspace; it is not a write permission to the
developer's source tree or to the shared default RPP registry.

### RPP authoring capability

The gateway exposes a small set of typed authoring tools. They are mediated
tools, not shell access:

| Tool | Purpose | Required control |
| --- | --- | --- |
| rpp.create_draft | Create an isolated component/library workspace from an approved scaffold | Maintainer request and workspace scope |
| rpp.write_source | Write a proposed C++ or Python plugin and, when needed, Cap'n Proto type source | Versioned draft only; file/type allowlist and size limits |
| rpp.validate | Run registrator description and schema/source validation | Isolated worker; read-only result returned to model |
| rpp.build_candidate | Compile/package a candidate and generate interfaces | Isolated build worker with no deployment credentials |
| rpp.register_candidate | Register a new immutable version in the deployment-specific registry | Approval and provenance record |
| rpp.start_candidate | Launch the candidate in a supervised component-server process | Approval, resource limits, and capability manifest |
| rpp.activate_component | Bind a healthy candidate to a new or safely handed-over component instance | Explicit operational approval and rollback target |

The agent receives source, compiler, registrator, and test diagnostics as
bounded tool output. It never receives a general shell, arbitrary filesystem
write access, network egress, registry credentials, or the ability to edit its
own permissions.

### Plugin types and plugin libraries

Existing plugin types are the fast path. The agent selects a registered type,
implements its declared methods, and describes the plugin using RPP's normal
C++ or Python conventions. The registrator records plugin metadata and can
generate the interface needed by a component in the other language.

Creating a new type is also supported, but is a higher-impact workflow. The
agent creates a versioned Cap'n Proto schema annotated as an RPP plugin type,
adds it to the candidate library's plugin-type declarations, generates the
required C++ and Python interfaces, and validates compatibility. A published
type is immutable: a contract change creates a new type or version rather
than changing the interface underneath an active component.

Each generated plugin library includes a machine-readable manifest with:

- immutable library, type, plugin, and build-content identifiers;
- source revision, generator/model provenance, dependency lock data, and
  generated-interface hashes;
- requested RPP/ROS capabilities, parameters, and resource budget; and
- validation, approval, signature, health-check, and rollback records.

Use a deployment-specific RPP home owned by the runtime service account, not
the developer's shared default RPP home. The current registrator can upsert a
plugin when the same ID is registered. Therefore AI-created candidates must
use immutable, content-addressed IDs such as a plugin name plus build hash.
An approved alias may point to a version, but registering a candidate must
never replace the implementation selected by an active component.

### No-interruption activation protocol

RPP can load same-language plugins directly in a component process, while its
cross-language path uses a separate component-server process. Directly loading
AI-generated C++ into a long-lived Nav2 or behavior-tree process cannot offer
safe unload, rollback, or fault containment. For online AI-created plugins,
the deployment must therefore use a supervised out-of-process component server
even when the component and plugin use the same language. This may require an
explicit same-language sidecar execution mode in RPP.

Activation is a blue/green handover:

1. Create a draft in an isolated RPP workspace and assign an immutable ID.
2. Validate the declared plugin/type, build it in a sandbox, and run its
   contract, unit, and smoke checks without robot-control credentials.
3. Register the immutable candidate in the deployment RPP registry and
   generate required interfaces. Registration changes metadata only.
4. Start a new component-server process with a minimal capability manifest,
   CPU/memory/time limits, and no access to the active component's state.
5. Run health checks through the declared plugin-type interface and record a
   successful candidate version.
6. With explicit approval, create a new component binding or switch a stable
   alias at a defined safe handover point. The incumbent remains running until
   the candidate is healthy and the handover has completed.
7. Route only new requests to the candidate. Existing requests and behavior
   tree actions finish with their original component version.
8. On health failure, timeout, policy denial, or operator rollback, remove the
   candidate routing and retain the incumbent. Do not restart the existing
   behavior to recover.

This gives the user the requested online register-and-use path without a full
system shutdown. It does not promise that an in-flight plugin can be replaced
mid-call. State migration is a separate plugin-type-specific contract and is
opt-in; the safe default is a clean candidate instance.

### Generated-plugin permissions

A generated plugin starts with no ROS, filesystem, network, shell, or secret
authority. Its manifest requests narrowly defined capabilities, such as a
specific read-only context provider or a named output interface. The same
gateway policy engine grants or denies those capabilities at launch and on
each mediated operation. A plugin cannot gain an extra topic, service, action,
filesystem path, network destination, or credential merely because its source
contains code that attempts to use one.

For a control-capable RPP plugin, its control request must travel through the
same Act permission path as an AI tool: identity, exact resource scope,
operator confirmation, eligible approval, deadline, audit event, and kill
switch. Authoring and activating a plugin is not approval for its control
effects.

### Behavior-tree use of online RPP plugins

Do not dynamically load generated native code into the Nav2 behavior-tree
process. Instead, add a small, reviewed, static bridge node in
labust_nav2_behavior_tree that calls a stable marble_agents service for
an RPP component by immutable component ID or approved alias. The bridge uses
the component's declared plugin-type contract and returns RUNNING while the
sidecar executes.

This lets a new RPP decision, estimator, or context component become usable
by a behavior tree without restarting Nav2 or unloading an existing BT plugin
library. The active tree keeps its current component binding. A new behavior
tree deployment, or a configured safe handover point for a future request,
selects the candidate version. A running safety-critical tree is never
silently rewritten by the AI agent.

## marble_agents ROS 2 package

Create marble_agents as a C++ ROS 2 package for the Jev decision runtime. Put
ROS interfaces in a companion marble_agents_msgs package, so consumers need
not depend on the implementation.

~~~text
marble_agents_msgs/
  srv/JevDecide.srv

marble_agents/
  include/marble_agents/jev_decision_server.hpp
  src/jev_decision_server.cpp
  src/context_provider_registry.cpp
  src/decision_profile_registry.cpp
  config/jev_decision_profiles.yaml
  launch/marble_agents.launch.py
~~~

### Primary service interface

Jev is System One: a fast, bounded yes/no/unknown decision. Its primary API
is therefore a ROS 2 service. A service is simpler for callers, has no goal
lifecycle to manage, and still supports parallel requests when the server uses
a MultiThreadedExecutor and bounded worker pool.

~~~text
JevDecide.srv

Request
  string request_id
  string profile_id
  string robot_id
  string state_json
  builtin_interfaces/Duration timeout

Response
  YES = 1, NO = 2, UNKNOWN = 3, ERROR = 4
  decision
  confidence
  reason
  context_snapshot_id
  profile_version
~~~

The service has a strict short timeout and returns UNKNOWN or ERROR rather
than making the client wait for an unbounded decision. Clients should also set
their own transport timeout. A request ID lets callers discard a response from
an old behavior-tree tick after the node has been halted or restarted.

If a later feature needs remote evaluation, lengthy context collection,
cancellation, or progress feedback, add a separate JevEvaluate action for
that slow path. It is not Jev's default fast decision API.

Profile ID is mandatory. There is deliberately no unrestricted question field
in the ROS service. An arbitrary ROS client or BT XML must not turn the node
into a prompt-injection or data-exfiltration path. `state_json` is a bounded,
validated context value supplied by a reviewed context provider; it is not an
unbounded ROS-graph export.

### Parallel requests

The server accepts independent service requests but bounds concurrency:

- Run it under a MultiThreadedExecutor. Each accepted request owns immutable
  request context, deadline, and result state.
- Use a bounded worker pool or semaphore for context collection and decision
  evaluation. Reject requests with ERROR once the queue limit is reached.
- Enforce global, per-robot, per-profile, and per-caller quotas.
- Deduplicate identical in-flight profile, robot, and context-revision
  requests, while returning a distinct service response to each caller.
- Check the deadline before and after every provider call. Do not return a
  late result as a current decision.
- Cache only typed results with their profile version, snapshot ID, expiry, and
  confidence. Stale cache entries produce UNKNOWN, never YES.

Jev remains separate from the conversational gateway. It is a fast typed
decision component, not a general chat model. They may share context-provider
registries and audit conventions, but neither receives the other's authority.

## BehaviorTree.CPP plugin

Add a shared library named
labust_nav2_behavior_tree_jev_condition to labust_nav2_behavior_tree. It
contains a JevCondition node implemented with an asynchronous rclcpp service
client. The node must not block a behavior-tree tick.

| Port | Direction | Meaning |
| --- | --- | --- |
| service_name | input | Fully resolved Jev service name |
| profile_id | input | Registered decision profile |
| robot_id | input | Robot descriptor/namespace identity for policy and context scope |
| timeout | input | Bounded request deadline |
| min_confidence | input | Minimum confidence for a yes/no decision |
| decision | output | yes, no, unknown, or error |
| confidence | output | Returned confidence |
| reason | output | Bounded operator/debug explanation |
| snapshot_id | output | Context snapshot used by the decision |

Node behavior:

1. On its first tick, validate ports, submit one asynchronous service request, and return
   RUNNING.
2. While the request is active, return RUNNING without submitting another request.
3. A fresh YES above min_confidence returns SUCCESS.
4. NO returns FAILURE.
5. UNKNOWN, ERROR, timeout, invalid data, or insufficient
   confidence returns FAILURE and writes decision and reason output ports.
6. halt() marks the request ID stale and clears goal-local state. Any late
   service response is ignored; the server deadline bounds its remaining work.

For a tree that needs an explicit unknown branch, add a JevDecision action node
that writes a validated enum to the blackboard. Unknown must not map to
SUCCESS. Safety-relevant trees require a deterministic conventional fallback.

The plugin needs BT_REGISTER_NODES registration, a CMake target that compiles
its actual source, installation, and an entry in the navigator custom BT
plugin-library configuration. Deployment must reject a tree referencing
JevCondition when the library is unavailable.

## Provider and profile registry

The requested list of Jev plugins is a registry of reviewed context providers
and decision profiles, not dynamically executable arbitrary plugins. Discovery
APIs return only records that the caller may see.

Example profile:

~~~yaml
profile_id: navigation/path_is_clear
version: 1
providers:
  - navigation_state
  - lidar_clearance_summary
freshness_ms: 500
result:
  enum: [yes, no, unknown]
  min_confidence: 0.90
~~~

Profile review covers provider list, data classification, question template,
timeout, output schema, fallback behavior, and tests. Updating a profile
creates a new version and never changes an in-flight request.

## Rollout

1. Security foundation: identity boundary, gateway, audit store, secret
   handling, provider disclosure, and read-only policy.
2. Vizanti AI Agent: conversation/history/archive UI, streaming, snapshot
   display, and Observe-only providers.
3. Jev service: ROS interfaces, concurrent service server, profiles, bounded
   provider execution, and typed cache.
4. Behavior-tree adapter: asynchronous JevCondition, plugin registration, XML
   validation, and deterministic fallback tests.
5. RPP online workflow: isolated generation, registrator validation,
   versioned registration, sidecar health checks, blue/green activation, and
   rollback without interrupting the incumbent behavior.
6. Approved operations: introduce one narrow capability at a time with visible
   confirmation, second-party approval, audit review, and a kill switch.

## First-increment acceptance criteria

- Users can create, continue, search, archive, and restore conversations.
- A new conversation accesses only allowed read-only snapshots, and the UI
  shows exactly what snapshot was sent to the provider.
- Models cannot invoke shell, ROS control, parameter, BT deployment, or code
  loading tools because these are absent from their capability set.
- Every provider call and denied tool request is correlated to an authenticated
  user, conversation, robot scope, and audit event.
- Jev handles simultaneous independent service requests without shared mutable
  request state and respects deadlines and queue limits.
- JevCondition never blocks a BT tick and treats uncertainty as explicit
  non-success.
- An authorised maintainer can create an RPP plugin candidate online, register
  an immutable version, start it in a constrained sidecar, and activate it for
  new work without stopping an incumbent component or behavior tree.
- A failed candidate cannot replace the incumbent version, obtain undeclared
  ROS/filesystem/network authority, or alter a running safety-critical tree.

## Open decisions

- Identity provider/reverse-proxy mechanism for multi-user deployments.
- First provider backend(s), data-residency policy, and retention defaults.
- Initial reviewed context providers and data classifications.
- Which actions need second-party approval and who can approve them.
- Jevs implementation backend and calibrated confidence semantics before it is
  permitted in safety-relevant behavior trees.
- The RPP same-language sidecar interface and component handover contract
  needed to guarantee no-interruption activation.

