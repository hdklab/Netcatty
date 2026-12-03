import type { SyslogTransport } from "./syslog";

declare module "./syslog.shared.cjs" {
  export function severityName(severity: number): string;
  export function severityFromName(name: string): number;
  export function parsePriority(text: string): {
    facility: number | null;
    severity: number | null;
    rest: string;
  };
  export function parseLegacyTimestamp(
    monthName: string,
    dayText: string,
    timeText: string,
    now: number,
  ): number | null;
  export function parseSyslogPayload(
    raw: string | Buffer,
    meta?: { receivedAt?: number; source?: string; transport?: SyslogTransport },
  ): Omit<import("./syslog").SyslogEntry, "id">;
  export function createSyslogTcpFramer(options?: { maxBuffer?: number }): {
    feed(chunk: string | Buffer): string[];
    readonly pendingChars: number;
  };
}
