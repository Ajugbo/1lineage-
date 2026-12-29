import { Tabs } from "expo-router";
import { colors } from "../../src/ui";

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.ink,
        tabBarActiveTintColor: colors.primary,
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen name="tree" options={{ title: "Family tree" }} />
      <Tabs.Screen name="feed" options={{ title: "Family feed" }} />
      <Tabs.Screen name="profile" options={{ title: "My profile" }} />
      <Tabs.Screen name="quick-add" options={{ href: null, title: "Quick add" }} />
    </Tabs>
  );
}
