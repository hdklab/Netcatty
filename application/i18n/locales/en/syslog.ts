import type { Messages } from '../types';

export const enSyslogMessages: Messages = {
  'syslog.title': 'Remote system logs',

  'syslog.subtitle': 'Collect what other devices send to this machine over syslog',

  'syslog.toggle': 'Start or stop the syslog receiver',

  'syslog.status.running': 'Receiving',
  'syslog.status.stopped': 'Stopped',

  'syslog.listener.title': 'Listener',
  'syslog.listener.bindAddress': 'Bind address',
  'syslog.listener.udpPort': 'UDP port',
  'syslog.listener.tcpPort': 'TCP port',
  'syslog.listener.hint': 'Both UDP and TCP accept RFC 5424 and RFC 3164. Port 514 needs root on Linux; 5514 is the unprivileged default.',

  'syslog.bind.all': 'All interfaces',
  'syslog.bind.loopback': 'This PC (127.0.0.1)',

  'syslog.endpoints.title': 'Send logs here',
  'syslog.endpoints.empty': 'Start the receiver to get an endpoint.',
  'syslog.endpoints.copy': 'Copy endpoint',
  'syslog.endpoints.hint': 'Example: rsyslog `*.* @{{endpoint}}` (UDP) or `@@{{endpoint}}` (TCP)',

  'syslog.sources.title': 'Sources',
  'syslog.sources.empty': 'No source has sent anything yet.',
  'syslog.sources.all': 'All sources',

  'syslog.filter.placeholder': 'Filter logs…',
  'syslog.filter.regexPlaceholder': 'Regular expression, e.g. (error|fail).*timeout',
  'syslog.filter.regexHint': 'Treat the filter as a regular expression (case-insensitive)',
  'syslog.filter.allSeverities': 'All',
  'syslog.filter.invalidRegex': 'Invalid regular expression: {{message}}',

  'syslog.severity.emerg': 'Emergency',
  'syslog.severity.alert': 'Alert',
  'syslog.severity.crit': 'Critical',
  'syslog.severity.err': 'Error',
  'syslog.severity.warning': 'Warning',
  'syslog.severity.notice': 'Notice',
  'syslog.severity.info': 'Info',
  'syslog.severity.debug': 'Debug',

  'syslog.action.follow': 'Follow newest',
  'syslog.action.pause': 'Pause list',
  'syslog.action.resume': 'Resume list',
  'syslog.action.copy': 'Copy visible logs',
  'syslog.action.clear': 'Clear buffer',

  'syslog.copied': 'Copied',

  'syslog.meta.entries': '{{count}} shown',
  'syslog.meta.received': '{{count}} received',
  'syslog.meta.dropped': '{{count}} dropped',

  'syslog.paused': 'Paused — new entries are buffered',

  'syslog.empty.title': 'No logs received yet',
  'syslog.empty.hint': 'Point a device at {{endpoint}} — rsyslog: `*.* @{{endpoint}}` for UDP, `@@` for TCP.',
  'syslog.empty.filtered': 'No entries match the current filter.',

  'syslog.error.invalidPort': 'Ports must be between 1 and 65535.',
  'syslog.error.invalidAddress': 'That address does not belong to this machine.',
  'syslog.error.noTransport': 'Enable at least one of UDP or TCP.',
  'syslog.error.portInUse': 'That port is already in use by another program.',
  'syslog.error.permissionDenied': 'Access denied — ports below 1024 need extra privileges.',
  'syslog.error.listenFailed': 'The syslog receiver could not start.',
};
