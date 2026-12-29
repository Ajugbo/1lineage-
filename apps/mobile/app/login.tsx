import { useRouter } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";
import { GoogleSignInButton } from "../src/auth/GoogleSignInButton";
import { useAuth } from "../src/auth/context";
import { styles } from "../src/ui";

export default function LoginScreen() {
  const router = useRouter();
  const { signIn, sessionError } = useAuth();
  const [error, setError] = useState<string | null>(sessionError);

  async function handleSignIn(idToken: string) {
    setError(null);
    try {
      await signIn(idToken);
      router.replace("/(tabs)/tree");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sign-in failed");
    }
  }

  return (
    <View style={[styles.page, { justifyContent: "center" }]}>
      <View style={styles.content}>
        <Text style={styles.title}>Your family, connected</Text>
        <Text style={styles.subtitle}>
          Build a private family tree together, one person and one story at a time.
        </Text>
        <GoogleSignInButton onIdToken={handleSignIn} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </View>
  );
}
