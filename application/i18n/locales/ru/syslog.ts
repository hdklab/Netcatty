import type { Messages } from '../types';

export const ruSyslogMessages: Messages = {
  'syslog.title': 'Удалённые системные журналы',

  'syslog.subtitle': 'Сбор журналов, которые другие устройства отправляют на этот компьютер по syslog',

  'syslog.toggle': 'Запустить или остановить приёмник syslog',

  'syslog.status.running': 'Приём',
  'syslog.status.stopped': 'Остановлен',

  'syslog.listener.title': 'Прослушивание',
  'syslog.listener.bindAddress': 'Адрес прослушивания',
  'syslog.listener.udpPort': 'Порт UDP',
  'syslog.listener.tcpPort': 'Порт TCP',
  'syslog.listener.hint': 'UDP и TCP принимают RFC 5424 и RFC 3164. Порт 514 требует root в Linux; 5514 — порт по умолчанию без привилегий.',

  'syslog.bind.all': 'Все интерфейсы',
  'syslog.bind.loopback': 'Этот ПК (127.0.0.1)',

  'syslog.endpoints.title': 'Куда отправлять журналы',
  'syslog.endpoints.empty': 'Запустите приёмник, чтобы получить адрес.',
  'syslog.endpoints.copy': 'Копировать адрес',
  'syslog.endpoints.hint': 'Пример: rsyslog `*.* @{{endpoint}}` (UDP) или `@@{{endpoint}}` (TCP)',

  'syslog.sources.title': 'Источники',
  'syslog.sources.empty': 'Пока ни одно устройство ничего не отправило.',
  'syslog.sources.all': 'Все источники',

  'syslog.filter.placeholder': 'Фильтр журналов…',
  'syslog.filter.regexPlaceholder': 'Регулярное выражение, например (error|fail).*timeout',
  'syslog.filter.regexHint': 'Считать фильтр регулярным выражением (без учёта регистра)',
  'syslog.filter.allSeverities': 'Все',
  'syslog.filter.invalidRegex': 'Неверное регулярное выражение: {{message}}',

  'syslog.severity.emerg': 'Авария',
  'syslog.severity.alert': 'Тревога',
  'syslog.severity.crit': 'Критично',
  'syslog.severity.err': 'Ошибка',
  'syslog.severity.warning': 'Предупреждение',
  'syslog.severity.notice': 'Уведомление',
  'syslog.severity.info': 'Информация',
  'syslog.severity.debug': 'Отладка',

  'syslog.action.follow': 'Следовать за новыми',
  'syslog.action.pause': 'Приостановить список',
  'syslog.action.resume': 'Продолжить список',
  'syslog.action.copy': 'Копировать видимые журналы',
  'syslog.action.clear': 'Очистить буфер',

  'syslog.copied': 'Скопировано',

  'syslog.meta.entries': 'показано {{count}}',
  'syslog.meta.received': 'получено {{count}}',
  'syslog.meta.dropped': 'отброшено {{count}}',

  'syslog.paused': 'Приостановлено — новые записи буферизуются',

  'syslog.empty.title': 'Журналы ещё не получены',
  'syslog.empty.hint': 'Направьте устройство на {{endpoint}} — rsyslog: `*.* @{{endpoint}}` для UDP, `@@` для TCP.',
  'syslog.empty.filtered': 'Ни одна запись не подходит под фильтр.',

  'syslog.error.invalidPort': 'Порты должны быть от 1 до 65535.',
  'syslog.error.invalidAddress': 'Этот адрес не принадлежит этому компьютеру.',
  'syslog.error.noTransport': 'Включите хотя бы UDP или TCP.',
  'syslog.error.portInUse': 'Этот порт уже занят другой программой.',
  'syslog.error.permissionDenied': 'Доступ запрещён — порты ниже 1024 требуют дополнительных прав.',
  'syslog.error.listenFailed': 'Не удалось запустить приёмник syslog.',
};
