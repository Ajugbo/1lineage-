import { Stack } from "expo-router";
import { AuthProvider } from "../src/auth/context";

export default function RootLayout() {
  return (
    <AuthProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="login" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="invite/[token]" />
      </Stack>
    </AuthProvider>
  );
}
