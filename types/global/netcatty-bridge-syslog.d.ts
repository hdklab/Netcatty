declare global {
  interface NetcattyBridge {
    /**
     * Start the syslog receiver (RFC 5424 / RFC 3164, UDP + TCP) so remote
     * devices can send their system logs to this machine.
     */
    startSyslogServer?(options: {
      /** '127.0.0.1' for local-only, '0.0.0.0' to accept LAN devices. */
      bindHost: string;
      udpEnabled: boolean;
      tcpEnabled: boolean;
      udpPort: number;
      tcpPort: number;
    }): Promise<{
      success: boolean;
      status?: import("../../domain/syslog").SyslogServerStatus;
      /** 'invalid-port' | 'no-transport' | 'port-in-use' | 'permission-denied' | 'listen-failed' */
      error?: string;
      detail?: string;
    }>;
    stopSyslogServer?(): Promise<import("../../domain/syslog").SyslogServerStatus>;
    getSyslogServerStatus?(): Promise<import("../../domain/syslog").SyslogServerStatus>;
    /** Full buffer after a remount / renderer reload. */
    listSyslogEntries?(): Promise<{
      success: boolean;
      entries?: import("../../domain/syslog").SyslogEntry[];
    }>;
    clearSyslogEntries?(): Promise<{
      success: boolean;
      status?: import("../../domain/syslog").SyslogServerStatus;
    }>;
    /** Status frames pushed by the main process (coalesced). Returns an unsubscribe. */
    onSyslogServerStatus?(
      listener: (status: import("../../domain/syslog").SyslogServerStatus) => void,
    ): () => void;
    /** Parsed entry batches pushed by the main process. Returns an unsubscribe. */
    onSyslogBatch?(
      listener: (batch: {
        entries: import("../../domain/syslog").SyslogEntry[];
        counters: import("../../domain/syslog").SyslogCounters;
        sources: import("../../domain/syslog").SyslogSourceSummary[];
      }) => void,
    ): () => void;
  }
}

export {};
