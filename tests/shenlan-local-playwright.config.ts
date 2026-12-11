import '../config/scripts/test-runtime/environment/inherited-git-env-setup'
import { defineConfig } from '@stablyai/playwright-test'

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/shenlan-local-acceptance.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  workers: 1,
  metadata: { orcaHeadful: false },
  timeout: 180_000,
  use: { trace: 'retain-on-failure' }
})
