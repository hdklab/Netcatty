import type { Messages } from '../types';

export const esSyslogMessages: Messages = {
  'syslog.title': 'Registros del sistema remotos',

  'syslog.subtitle': 'Recoge lo que otros dispositivos envían a este equipo por syslog',

  'syslog.toggle': 'Iniciar o detener el receptor syslog',

  'syslog.status.running': 'Recibiendo',
  'syslog.status.stopped': 'Detenido',

  'syslog.listener.title': 'Escucha',
  'syslog.listener.bindAddress': 'Dirección de escucha',
  'syslog.listener.udpPort': 'Puerto UDP',
  'syslog.listener.tcpPort': 'Puerto TCP',
  'syslog.listener.hint': 'UDP y TCP aceptan RFC 5424 y RFC 3164. El puerto 514 requiere root en Linux; 5514 es el predeterminado sin privilegios.',

  'syslog.bind.all': 'Todas las interfaces',
  'syslog.bind.loopback': 'Este equipo (127.0.0.1)',

  'syslog.endpoints.title': 'Enviar registros aquí',
  'syslog.endpoints.empty': 'Inicia el receptor para obtener un destino.',
  'syslog.endpoints.copy': 'Copiar destino',
  'syslog.endpoints.hint': 'Ejemplo: rsyslog `*.* @{{endpoint}}` (UDP) o `@@{{endpoint}}` (TCP)',

  'syslog.sources.title': 'Orígenes',
  'syslog.sources.empty': 'Ningún origen ha enviado nada todavía.',
  'syslog.sources.all': 'Todos los orígenes',

  'syslog.filter.placeholder': 'Filtrar registros…',
  'syslog.filter.regexPlaceholder': 'Expresión regular, p. ej. (error|fail).*timeout',
  'syslog.filter.regexHint': 'Tratar el filtro como expresión regular (sin distinguir mayúsculas)',
  'syslog.filter.allSeverities': 'Todo',
  'syslog.filter.invalidRegex': 'Expresión regular no válida: {{message}}',

  'syslog.severity.emerg': 'Emergencia',
  'syslog.severity.alert': 'Alerta',
  'syslog.severity.crit': 'Crítico',
  'syslog.severity.err': 'Error',
  'syslog.severity.warning': 'Advertencia',
  'syslog.severity.notice': 'Aviso',
  'syslog.severity.info': 'Información',
  'syslog.severity.debug': 'Depuración',

  'syslog.action.follow': 'Seguir lo más reciente',
  'syslog.action.pause': 'Pausar lista',
  'syslog.action.resume': 'Reanudar lista',
  'syslog.action.copy': 'Copiar registros visibles',
  'syslog.action.clear': 'Vaciar búfer',

  'syslog.copied': 'Copiado',

  'syslog.meta.entries': '{{count}} mostrados',
  'syslog.meta.received': '{{count}} recibidos',
  'syslog.meta.dropped': '{{count}} descartados',

  'syslog.paused': 'En pausa: las entradas nuevas se almacenan',

  'syslog.empty.title': 'Aún no se han recibido registros',
  'syslog.empty.hint': 'Apunta un dispositivo a {{endpoint}}: rsyslog `*.* @{{endpoint}}` para UDP, `@@` para TCP.',
  'syslog.empty.filtered': 'Ninguna entrada coincide con el filtro actual.',

  'syslog.error.invalidPort': 'Los puertos deben estar entre 1 y 65535.',
  'syslog.error.invalidAddress': 'Esa dirección no pertenece a este equipo.',
  'syslog.error.noTransport': 'Activa al menos UDP o TCP.',
  'syslog.error.portInUse': 'Ese puerto ya lo usa otro programa.',
  'syslog.error.permissionDenied': 'Acceso denegado: los puertos bajo 1024 necesitan privilegios adicionales.',
  'syslog.error.listenFailed': 'No se pudo iniciar el receptor syslog.',
};
