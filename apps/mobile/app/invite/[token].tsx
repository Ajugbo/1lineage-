import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { GoogleSignInButton } from "../../src/auth/GoogleSignInButton";
import { useAuth } from "../../src/auth/context";
import { styles } from "../../src/ui";

export default function InviteScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const { user, signIn, request } = useAuth();
  const [message, setMessage] = useState("Checking invitation...");
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const response = await fetch(`${process.env.EXPO_PUBLIC_API_URL}/invites/${token}`);
      if (!active) return;
      if (response.ok) {
        setAvailable(true);
        setMessage("A family member invited you to claim a profile. Your request must be approved by a current family member.");
      } else {
        setMessage("This invitation is no longer available.");
      }
    })().catch(() => {
      if (active) setMessage("Could not check this invitation.");
    });
    return () => {
      active = false;
    };
  }, [token]);

  async function claim() {
    const response = await request(`/invites/${token}/claim`, { method: "POST", body: "{}" });
    if (!response.ok) {
      setMessage("Could not request this profile. It may already be claimed or the invitation may have expired.");
      return;
    }
    setMessage("Your request was sent. A current family member must approve it before you can access the tree.");
  }

  async function signInFromInvite(idToken: string) {
    await signIn(idToken, token);
    setAvailable(false);
    setMessage("Your request was sent. A current family member must approve it before you can access the tree.");
  }

  return (
    <View style={[styles.page, { justifyContent: "center" }]}>
      <View style={styles.content}>
        <Text style={styles.title}>Family invitation</Text>
        <Text style={styles.subtitle}>{message}</Text>
        {available && !user ? <GoogleSignInButton onIdToken={signInFromInvite} /> : null}
        {available && user ? (
          <Pressable accessibilityRole="button" onPress={() => void claim()} style={styles.button}>
            <Text style={styles.buttonText}>Request profile claim</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
