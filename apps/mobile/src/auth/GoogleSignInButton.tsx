import Constants from "expo-constants";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { GoogleSignin } from "@react-native-google-signin/google-signin";
import { colors, styles } from "../ui";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
          }) => void;
          renderButton: (element: HTMLElement, options: Record<string, string>) => void;
          cancel: () => void;
        };
      };
    };
  }
}

type Props = { onIdToken: (idToken: string) => Promise<void> };

export function GoogleSignInButton({ onIdToken }: Props) {
  const buttonContainer = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const clientId = Constants.expoConfig?.extra?.googleWebClientId;
    if (typeof clientId !== "string" || !clientId) {
      setError("Set EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID before using Google sign-in.");
      return;
    }

    if (!document.getElementById("google-gsi")) {
      const script = document.createElement("script");
      script.id = "google-gsi";
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      document.head.appendChild(script);
    }

    let active = true;
    const interval = setInterval(() => {
      if (!active || !window.google || !buttonContainer.current) return;
      clearInterval(interval);
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (result) => {
          if (result.credential) {
            void onIdToken(result.credential).catch((reason: unknown) =>
              setError(reason instanceof Error ? reason.message : "Sign-in failed"),
            );
          }
        },
      });
      window.google.accounts.id.renderButton(buttonContainer.current, {
        theme: "outline",
        size: "large",
        text: "continue_with",
        width: "280",
      });
    }, 100);
    return () => {
      active = false;
      clearInterval(interval);
      window.google?.accounts.id.cancel();
    };
  }, [onIdToken]);

  async function signInNative() {
    try {
      setError(null);
      const clientId = Constants.expoConfig?.extra?.googleWebClientId;
      const iosClientId = Constants.expoConfig?.extra?.googleIosClientId;
      GoogleSignin.configure({
        ...(typeof clientId === "string" ? { webClientId: clientId } : {}),
        ...(typeof iosClientId === "string" ? { iosClientId } : {}),
      });
      const response = await GoogleSignin.signIn();
      if (response.type !== "success" || !response.data.idToken) {
        setError("Google did not return an ID token. Check the OAuth client setup.");
        return;
      }
      await onIdToken(response.data.idToken);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Google sign-in failed");
    }
  }

  if (Platform.OS === "web") {
    return (
      <View style={{ gap: 10 }}>
        <div ref={buttonContainer} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      <Pressable onPress={() => void signInNative()} style={styles.secondaryButton}>
        <Text style={{ color: colors.ink, fontWeight: "600" }}>Continue with Google</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}
