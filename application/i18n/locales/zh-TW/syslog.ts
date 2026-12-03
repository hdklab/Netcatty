import type { Messages } from '../types';

export const zhTwSyslogMessages: Messages = {
  'syslog.title': '遠端系統日誌',

  'syslog.subtitle': '用標準 syslog 協定收集其他裝置送到本機的日誌',

  'syslog.toggle': '啟動或停止 syslog 接收器',

  'syslog.status.running': '接收中',
  'syslog.status.stopped': '已停止',

  'syslog.listener.title': '監聽設定',
  'syslog.listener.bindAddress': '綁定位址',
  'syslog.listener.udpPort': 'UDP 埠',
  'syslog.listener.tcpPort': 'TCP 埠',
  'syslog.listener.hint': 'UDP 與 TCP 皆相容 RFC 5424 / RFC 3164。Linux 上 514 埠需要 root 權限，預設使用非特權埠 5514。',

  'syslog.bind.all': '所有網卡',
  'syslog.bind.loopback': '僅本機 (127.0.0.1)',

  'syslog.endpoints.title': '日誌傳送位址',
  'syslog.endpoints.empty': '啟動接收器後這裡會顯示位址。',
  'syslog.endpoints.copy': '複製位址',
  'syslog.endpoints.hint': '範例：rsyslog 用 `*.* @{{endpoint}}`（UDP）或 `@@{{endpoint}}`（TCP）',

  'syslog.sources.title': '來源',
  'syslog.sources.empty': '還沒有任何裝置傳送日誌。',
  'syslog.sources.all': '全部來源',

  'syslog.filter.placeholder': '篩選日誌…',
  'syslog.filter.regexPlaceholder': '正規表達式，例如 (error|fail).*timeout',
  'syslog.filter.regexHint': '把篩選內容當作正規表達式（不分大小寫）',
  'syslog.filter.allSeverities': '全部',
  'syslog.filter.invalidRegex': '正規表達式無效：{{message}}',

  'syslog.severity.emerg': '緊急',
  'syslog.severity.alert': '警示',
  'syslog.severity.crit': '嚴重',
  'syslog.severity.err': '錯誤',
  'syslog.severity.warning': '警告',
  'syslog.severity.notice': '通知',
  'syslog.severity.info': '資訊',
  'syslog.severity.debug': '除錯',

  'syslog.action.follow': '跟隨最新',
  'syslog.action.pause': '暫停清單',
  'syslog.action.resume': '恢復清單',
  'syslog.action.copy': '複製目前日誌',
  'syslog.action.clear': '清空緩衝',

  'syslog.copied': '已複製',

  'syslog.meta.entries': '顯示 {{count}} 筆',
  'syslog.meta.received': '共收到 {{count}} 筆',
  'syslog.meta.dropped': '已丟棄 {{count}} 筆',

  'syslog.paused': '已暫停，新日誌仍在緩衝',

  'syslog.empty.title': '還沒有收到日誌',
  'syslog.empty.hint': '把裝置的 syslog 指向 {{endpoint}} —— rsyslog：UDP 用 `*.* @{{endpoint}}`，TCP 用 `@@`。',
  'syslog.empty.filtered': '目前篩選條件下沒有日誌。',

  'syslog.error.invalidPort': '埠必須介於 1 到 65535 之間。',
  'syslog.error.invalidAddress': '該位址不屬於本機。',
  'syslog.error.noTransport': '至少啟用 UDP 或 TCP 其中一種。',
  'syslog.error.portInUse': '該埠已被其他程式占用。',
  'syslog.error.permissionDenied': '權限不足——1024 以下的埠需要額外權限。',
  'syslog.error.listenFailed': 'syslog 接收器啟動失敗。',
};
