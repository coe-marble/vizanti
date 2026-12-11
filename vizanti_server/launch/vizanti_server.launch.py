import os
from pathlib import Path

import launch
import launch_ros.actions


def default_behavior_tree_folder():
    mount_path = os.environ.get('MOUNT_PATH')
    if mount_path:
        return str(Path(mount_path) / 'ros2_ws' / 'src' / 'jetski' / 'data' / 'bt')
    return '~/.local/share/vizanti/btmanager/behavior_trees'


def generate_launch_description():

    #general params
    base_url = launch.substitutions.LaunchConfiguration('base_url', default='') #e.g. /vizanti
    port = launch.substitutions.LaunchConfiguration('port', default=5000)
    port_rosbridge = launch.substitutions.LaunchConfiguration('port_rosbridge', default=5001)
    flask_debug = launch.substitutions.LaunchConfiguration('flask_debug', default=False)
    default_widget_config = launch.substitutions.LaunchConfiguration('default_widget_config', default='') #e.g. ~/your_custom_config.json
    default_operator_settings = launch.substitutions.LaunchConfiguration('default_operator_settings')
    behavior_tree_folder = launch.substitutions.LaunchConfiguration('behavior_tree_folder', default=default_behavior_tree_folder())
    copy_demo_trees = launch.substitutions.LaunchConfiguration('copy_demo_trees', default=False)
    demo_behavior_tree_source = launch.substitutions.LaunchConfiguration('demo_behavior_tree_source', default='')
    allow_shell_commands = launch.substitutions.LaunchConfiguration('allow_shell_commands', default=True)
    shell_command_max_timeout_seconds = launch.substitutions.LaunchConfiguration('shell_command_max_timeout_seconds', default=30)

    #rosbridge internal params
    send_action_goals_in_new_thread = launch.substitutions.LaunchConfiguration('send_action_goals_in_new_thread', default='true')
    call_services_in_new_thread = launch.substitutions.LaunchConfiguration('call_services_in_new_thread', default='true')
    unregister_timeout = launch.substitutions.LaunchConfiguration('unregister_timeout', default='9999999.9')
    retry_startup_delay = launch.substitutions.LaunchConfiguration('retry_startup_delay', default='10.0')
    fragment_timeout = launch.substitutions.LaunchConfiguration('fragment_timeout', default='30')
    delay_between_messages = launch.substitutions.LaunchConfiguration('delay_between_messages', default='0.0')
    max_message_size = launch.substitutions.LaunchConfiguration('max_message_size', default='999999999')
    websocket_ping_interval = launch.substitutions.LaunchConfiguration('websocket_ping_interval', default='4.0')
    websocket_ping_timeout = launch.substitutions.LaunchConfiguration('websocket_ping_timeout', default='15.0')

    rosbridge_node = launch_ros.actions.Node(
        name='vizanti_rosbridge',
        package='rosbridge_server',
        executable='rosbridge_websocket',
        output='screen',
        parameters=[
            {'authenticate': False},
            {'port': port_rosbridge},
            {'address': '0.0.0.0'},
            {'retry_startup_delay': retry_startup_delay},
            {'fragment_timeout': fragment_timeout},
            {'delay_between_messages': delay_between_messages},
            {'max_message_size': max_message_size},
            {'unregister_timeout': unregister_timeout},
            {'use_compression': True},
            {'websocket_ping_interval': websocket_ping_interval},
            {'websocket_ping_timeout': websocket_ping_timeout},
            {'send_action_goals_in_new_thread': send_action_goals_in_new_thread},
            {'call_services_in_new_thread': call_services_in_new_thread}
        ]
    )

    rosapi_node = launch_ros.actions.Node(
        name='rosapi',
        package='rosapi',
        executable='rosapi_node'
    )

    flask_node = launch_ros.actions.Node(
        name='vizanti_flask_node',
        package='vizanti_server',
        executable='server.py',
        output='screen',
        parameters=[
            {'host': '0.0.0.0'},
            {'port': port},
            {'port_rosbridge': port_rosbridge},
            {'flask_debug': flask_debug},
            {'base_url': base_url},
            {'compression': "none"},
            {'default_widget_config': default_widget_config},
            {'default_operator_settings': default_operator_settings},
            {'behavior_tree_folder': behavior_tree_folder},
            {'copy_demo_trees': copy_demo_trees},
            {'demo_behavior_tree_source': demo_behavior_tree_source},
            {'allow_shell_commands': allow_shell_commands},
            {'shell_command_max_timeout_seconds': shell_command_max_timeout_seconds},
        ]
    )

    tf_handler_node = launch_ros.actions.Node(
        name='vizanti_tf_handler_node',
        package='vizanti_cpp',
        executable='tf_consolidator',
        output='screen'
    )

    return launch.LaunchDescription([
        launch.actions.DeclareLaunchArgument(
            'default_operator_settings', default_value='',
            description='JSON filename from vizanti/vizanti/settings for the operator view.',
        ),
        rosbridge_node,
        rosapi_node,
        flask_node,
        tf_handler_node
    ])

if __name__ == '__main__':
    launch.main()
