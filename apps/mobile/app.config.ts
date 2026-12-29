import type { ExpoConfig } from "expo/config";

const plugins: NonNullable<ExpoConfig["plugins"]> = ["expo-router", "expo-secure-store"];
if (process.env.GOOGLE_IOS_URL_SCHEME) {
  plugins.push([
    "@react-native-google-signin/google-signin",
    { iosUrlScheme: process.env.GOOGLE_IOS_URL_SCHEME },
  ]);
}

const config: ExpoConfig = {
  name: "1Lineage",
  slug: "1lineage",
  scheme: "1lineage",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  plugins,
  experiments: { typedRoutes: true },
  ios: {
    bundleIdentifier: "com.ajugbo.onelineage",
    supportsTablet: true,
  },
  android: {
    package: "com.ajugbo.onelineage",
    adaptiveIcon: { backgroundColor: "#FFFFFF" },
  },
  web: {
    bundler: "metro",
    output: "static",
  },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL,
    googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    googleIosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
    eas: { projectId: process.env.EAS_PROJECT_ID },
  },
};

export default config;
