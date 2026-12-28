import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.franklycrafted.liftlog',
  appName: 'LiftLog',
  webDir: 'dist',
  android: {
    backgroundColor: '#09090b',
    allowMixedContent: false,
  },
};

export default config;
