import { defineConfig } from 'wxt';

export default defineConfig({
  manifestVersion: 3,
  manifest: {
    name: 'BranchTrack Job Clipper',
    version: '0.1.0',
    permissions: ['activeTab', 'storage'],
    host_permissions: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'],
    commands: {
      'capture-job': {
        suggested_key: { default: 'Alt+Shift+J' },
        description: 'Capture current job posting to BranchTrack',
      },
    },
    browser_specific_settings: {
      gecko: {
        id: 'branchtrack@personal.local',
        strict_min_version: '128.0',
      },
    },
  },
});
