import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Platform, Pressable, Share, Text, TextInput, View } from "react-native";
import { useAuth } from "../../src/auth/context";
import { colors, styles } from "../../src/ui";

type Profile = { personId: string; displayName: string; email: string };
type Claim = {
  id: string;
  personId: string;
  claimantUserId: string;
  claimantName: string | null;
  personName: string | null;
};

export default function ProfileScreen() {
  const router = useRouter();
  const { familyId, families, selectFamily, refreshFamilies, request, signOut } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [claims, setClaims] = useState<Claim[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadProfile = useCallback(async () => {
    if (!familyId) return;
    const response = await request(`/families/${familyId}/profile`);
    if (!response.ok) throw new Error("Could not load your profile");
    const data = (await response.json()) as Profile;
    setProfile(data);
    setDisplayName(data.displayName);
  }, [familyId, request]);

  const loadClaims = useCallback(async () => {
    if (!familyId) return;
    const response = await request(`/families/${familyId}/claims`);
    if (!response.ok) throw new Error("Could not load profile claims");
    const data = (await response.json()) as { claims: Claim[] };
    setClaims(data.claims);
  }, [familyId, request]);

  useEffect(() => {
    void loadProfile().catch((reason: unknown) =>
      setMessage(reason instanceof Error ? reason.message : "Could not load your profile"),
    );
    void loadClaims().catch((reason: unknown) =>
      setMessage(reason instanceof Error ? reason.message : "Could not load profile claims"),
    );
  }, [loadClaims, loadProfile]);

  async function saveProfile() {
    if (!familyId) return;
    setBusy(true);
    const response = await request(`/families/${familyId}/profile`, {
      method: "PATCH",
      body: JSON.stringify({ displayName }),
    });
    setBusy(false);
    if (!response.ok) {
      setMessage("Could not save your profile");
      return;
    }
    setMessage("Profile saved.");
    await loadProfile();
  }

  async function exportAccount() {
    try {
      const response = await request("/me/export");
      if (!response.ok) throw new Error("Could not export your account");
      const data = await response.json();
      const contents = JSON.stringify(data, null, 2);
      if (Platform.OS === "web") {
        const file = new Blob([contents], { type: "application/json" });
        const url = URL.createObjectURL(file);
        const link = document.createElement("a");
        link.href = url;
        link.download = "1lineage-account-export.json";
        link.click();
        URL.revokeObjectURL(url);
      } else {
        await Share.share({ title: "1Lineage account export", message: contents });
      }
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not export your account");
    }
  }

  async function deleteAccount() {
    const response = await request("/me", { method: "DELETE" });
    if (!response.ok) {
      setMessage("Could not delete your account");
      return;
    }
    await signOut();
    router.replace("/login");
  }

  async function reviewClaim(claimId: string, status: "approved" | "rejected") {
    if (!familyId) return;
    const response = await request(`/families/${familyId}/claims/${claimId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    if (!response.ok) {
      setMessage("Could not review this claim");
      return;
    }
    await loadClaims();
    if (status === "approved") setMessage("Profile claim approved.");
  }

  function confirmDelete() {
    if (Platform.OS === "web") {
      if (window.confirm("Delete your account? Your shared tree contributions may be retained, and your profile will be anonymized.")) {
        void deleteAccount();
      }
      return;
    }
    Alert.alert(
      "Delete your account?",
      "Your shared tree contributions may be retained, and your profile will be anonymized.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete account", style: "destructive", onPress: () => void deleteAccount() },
      ],
    );
  }

  return (
    <View style={styles.page}>
      <View style={styles.content}>
        <Text style={styles.title}>My profile</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void refreshFamilies().catch(() => setMessage("Could not refresh family access"))}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryButtonText}>Refresh family access</Text>
        </Pressable>
        {families.length > 1 ? (
          <View style={styles.card}>
            <Text style={styles.label}>Family space</Text>
            {families.map((family) => (
              <Pressable
                accessibilityRole="button"
                key={family.id}
                onPress={() => selectFamily(family.id)}
                style={styles.secondaryButton}
              >
                <Text style={styles.secondaryButtonText}>
                  {family.id === familyId ? `Selected: ${family.name}` : family.name}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {profile ? (
          <>
            <Text style={styles.label}>Display name</Text>
            <TextInput value={displayName} onChangeText={setDisplayName} style={styles.input} />
            <Text style={styles.subtitle}>{profile.email}</Text>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void saveProfile()} style={styles.button}>
              <Text style={styles.buttonText}>{busy ? "Saving..." : "Save profile"}</Text>
            </Pressable>
          </>
        ) : (
          <Text style={styles.subtitle}>Your profile is available after joining a family.</Text>
        )}
        {message ? <Text style={styles.subtitle}>{message}</Text> : null}
        {claims.length ? (
          <View style={styles.card}>
            <Text style={styles.label}>Profile claims awaiting approval</Text>
            {claims.map((claim) => (
              <View key={claim.id} style={{ gap: 8 }}>
                <Text style={styles.subtitle}>
                  {claim.claimantName ?? "A family member"} wants to claim {claim.personName ?? "this profile"}.
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void reviewClaim(claim.id, "approved")}
                    style={styles.button}
                  >
                    <Text style={styles.buttonText}>Approve</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void reviewClaim(claim.id, "rejected")}
                    style={styles.secondaryButton}
                  >
                    <Text style={styles.secondaryButtonText}>Reject</Text>
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        ) : null}
        <Pressable accessibilityRole="button" onPress={() => void exportAccount()} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>Export my account data</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => void signOut()} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>Sign out</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={confirmDelete} style={styles.secondaryButton}>
          <Text style={{ color: colors.danger, fontWeight: "600" }}>Delete account</Text>
        </Pressable>
      </View>
    </View>
  );
}
