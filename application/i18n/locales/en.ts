import { enMonitorMessages } from './en/monitor';
import type { Messages } from './types';
import { enCoreMessages } from './en/core';
import { enVaultMessages } from './en/vault';
import { enTerminalMessages } from './en/terminal';
import { enAiMessages } from './en/ai';
import { enSystemManagerMessages } from './en/systemManager';
import { enScriptsMessages } from './en/scripts';
import { enWorkflowMessages } from './en/workflow';
import { enSyslogMessages } from './en/syslog';

export type { Messages } from './types';

const en: Messages = {
  ...enMonitorMessages,
  ...enCoreMessages,
  ...enVaultMessages,
  ...enTerminalMessages,
  ...enAiMessages,
  ...enSystemManagerMessages,
  ...enScriptsMessages,
  ...enWorkflowMessages,
  ...enSyslogMessages,
};

export default en;
