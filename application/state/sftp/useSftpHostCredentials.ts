import { useCallback } from "react";
import type { Host, Identity, KnownHost, SSHKey, TerminalSettings } from "../../../domain/models";
import { resolveHostAuth } from "../../../domain/sshAuth";
import { buildSshConnectionCredentials } from "../../../domain/sshConnectionCredentials";
import {
  resolveFtpSftpEndpoint,
  resolveSftpFileProtocolMode,
} from "../../../domain/sftpFtpHost";

interface UseSftpHostCredentialsParams {
  hosts: Host[];
  keys: SSHKey[];
  identities: Identity[];
  knownHosts?: KnownHost[];
  terminalSettings?: Pick<TerminalSettings, 'verifyHostKeys' | 'keepaliveInterval' | 'keepaliveCountMax'>;
}

export const buildSftpHostCredentials = ({
  host,
  hosts,
  keys,
  identities,
  knownHosts,
  terminalSettings,
  jumpHostsOverride,
}: UseSftpHostCredentialsParams & {
  host: Host;
  /**
   * Connect-time jump-host snapshots. When set, the chain resolves from these
   * pinned Host objects instead of the live `hosts` array, so leases opened
   * after a bastion edit keep connecting through the chain the pane's session
   * dialed - private hostnames can resolve differently per bastion.
   */
  jumpHostsOverride?: Host[];
}): NetcattySSHOptions => {
  // FTP file mode: the host's file service is FTP (a telnet/serial device, or an
  // explicit host choice). Nothing SSH-specific applies - no host keys, no sudo,
  // no transport reuse, and the endpoint carries its own port.
  if (resolveSftpFileProtocolMode(host) === "ftp") {
    const resolved = resolveHostAuth({ host, keys, identities });
    const target = resolveFtpSftpEndpoint({
      host,
      credentials: { username: resolved.username, password: resolved.password },
    });
    if (!target.ok) {
      const error = Object.assign(
        new Error(`Host "${host.label || host.hostname}" has no address to browse over FTP.`),
        { code: "SFTP_NO_FILE_SERVICE" },
      );
      throw error;
    }
    return {
      hostname: target.endpoint.hostname,
      hostId: host.id,
      hostLabel: host.label,
      port: target.endpoint.port,
      username: target.endpoint.username,
      password: target.endpoint.password,
      authMethod: "password",
      secure: target.endpoint.secure,
      insecure: target.endpoint.insecure,
      fileProtocol: "ftp",
      sudo: false,
      verifyHostKeys: false,
    };
  }

  const sshCredentials = buildSshConnectionCredentials({
    host,
    hosts,
    keys,
    identities,
    knownHosts,
    terminalSettings,
    jumpHostsOverride,
  });
  return {
    ...sshCredentials,
    sudo: host.sftpSudo,
    // "none" means the host opted out of file transfer; any path that still
    // reaches here falls back to auto instead of failing the connection.
    fileProtocol: host.sftpFileProtocol && host.sftpFileProtocol !== "none" ? host.sftpFileProtocol : "auto",
  };
};

export const useSftpHostCredentials = ({
  hosts,
  keys,
  identities,
  knownHosts,
  terminalSettings,
}: UseSftpHostCredentialsParams) =>
  useCallback(
    (host: Host): NetcattySSHOptions => buildSftpHostCredentials({ host, hosts, keys, identities, knownHosts, terminalSettings }),
    [hosts, identities, keys, knownHosts, terminalSettings],
  );
