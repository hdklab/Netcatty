import type { Messages } from '../types';

export const zhCnSyslogMessages: Messages = {
  'syslog.title': '远程系统日志',

  'syslog.subtitle': '用标准 syslog 协议收集其他设备发到本机的日志',

  'syslog.toggle': '启动或停止 syslog 接收器',

  'syslog.status.running': '接收中',
  'syslog.status.stopped': '已停止',

  'syslog.listener.title': '监听设置',
  'syslog.listener.bindAddress': '绑定地址',
  'syslog.listener.udpPort': 'UDP 端口',
  'syslog.listener.tcpPort': 'TCP 端口',
  'syslog.listener.hint': 'UDP 与 TCP 均兼容 RFC 5424 / RFC 3164。Linux 上 514 端口需要 root 权限，默认使用非特权端口 5514。',

  'syslog.bind.all': '所有网卡',
  'syslog.bind.loopback': '仅本机 (127.0.0.1)',

  'syslog.endpoints.title': '日志发送地址',
  'syslog.endpoints.empty': '启动接收器后这里会显示地址。',
  'syslog.endpoints.copy': '复制地址',
  'syslog.endpoints.hint': '示例：rsyslog 用 `*.* @{{endpoint}}`（UDP）或 `@@{{endpoint}}`（TCP）',

  'syslog.sources.title': '来源',
  'syslog.sources.empty': '还没有任何设备发送日志。',
  'syslog.sources.all': '全部来源',

  'syslog.filter.placeholder': '筛选日志…',
  'syslog.filter.regexPlaceholder': '正则表达式，例如 (error|fail).*timeout',
  'syslog.filter.regexHint': '把筛选内容当作正则表达式（不区分大小写）',
  'syslog.filter.allSeverities': '全部',
  'syslog.filter.invalidRegex': '正则表达式无效：{{message}}',

  'syslog.severity.emerg': '紧急',
  'syslog.severity.alert': '告警',
  'syslog.severity.crit': '严重',
  'syslog.severity.err': '错误',
  'syslog.severity.warning': '警告',
  'syslog.severity.notice': '通知',
  'syslog.severity.info': '信息',
  'syslog.severity.debug': '调试',

  'syslog.action.follow': '跟随最新',
  'syslog.action.pause': '暂停列表',
  'syslog.action.resume': '恢复列表',
  'syslog.action.copy': '复制当前日志',
  'syslog.action.clear': '清空缓冲',

  'syslog.copied': '已复制',

  'syslog.meta.entries': '显示 {{count}} 条',
  'syslog.meta.received': '共收到 {{count}} 条',
  'syslog.meta.dropped': '已丢弃 {{count}} 条',

  'syslog.paused': '已暂停，新日志仍在缓冲',

  'syslog.empty.title': '还没有收到日志',
  'syslog.empty.hint': '把设备的 syslog 指向 {{endpoint}} —— rsyslog：UDP 用 `*.* @{{endpoint}}`，TCP 用 `@@`。',
  'syslog.empty.filtered': '当前筛选条件下没有日志。',

  'syslog.error.invalidPort': '端口必须在 1 到 65535 之间。',
  'syslog.error.invalidAddress': '该地址不属于本机。',
  'syslog.error.noTransport': '至少启用 UDP 或 TCP 中的一种。',
  'syslog.error.portInUse': '该端口已被其他程序占用。',
  'syslog.error.permissionDenied': '权限不足——1024 以下的端口需要额外权限。',
  'syslog.error.listenFailed': 'syslog 接收器启动失败。',
};
