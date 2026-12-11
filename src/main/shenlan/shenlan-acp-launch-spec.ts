import { join } from 'node:path'
import { GENERIC_ACP_DIALECT } from '../acp/acp-dialects/acp-dialect'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'

export const SHENLAN_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'shenlan',
  command: 'shenlan',
  args: () => ['acp'],
  env: {},
  dialect: GENERIC_ACP_DIALECT,
  loginCommand: ['shenlan', '--setup'],
  account: directoryAccountBinding('SHENLAN_CONFIG_DIR', (homePath) => join(homePath, '.shenlan')),
  installDirectories: ({ homePath }) => [join(homePath, '.local', 'bin')],
  modelDiscovery: { kind: 'unavailable', reason: 'Shenlan uses its own model configuration.' },
  transcriptImport: null,
  sessionHistory: {
    rowAgents: [],
    rowSessionId: (link) => link.handle.nativeId,
    parseResumeArgs: () => null
  },
  keepsEverySession: true
}
