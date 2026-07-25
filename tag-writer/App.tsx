/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * App.tsx – root component with 2-tab navigation.
 *
 * Tabs:
 *   1. エディタ    – multi-layer pixel-art editor (SCT3)
 *   2. 書き込み    – NFC write
 */

import React, { useEffect } from "react";
import { NavigationContainer } from "@react-navigation/native";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Text, View, ScrollView, StyleSheet } from "react-native";

import { EditorScreen } from "./src/screens/EditorScreen";
import { WriteScreen  } from "./src/screens/WriteScreen";
import { nfcInit }      from "./src/nfc/NFCWriter";

const Tab = createBottomTabNavigator();

function TabIcon({ label }: { label: string }) {
  return <Text style={{ fontSize: 20 }}>{label}</Text>;
}

/** Shows any render-time crash on screen instead of a blank page. */
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: any) {
    // eslint-disable-next-line no-console
    console.error("App crashed:", error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <ScrollView style={styles.errRoot} contentContainerStyle={styles.errContent}>
          <Text style={styles.errTitle}>⚠ 画面の描画でエラーが発生しました</Text>
          <Text style={styles.errMsg}>{this.state.error.message}</Text>
          <Text style={styles.errStack}>{this.state.error.stack}</Text>
        </ScrollView>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  useEffect(() => {
    nfcInit().catch(() => {});
  }, []);

  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <NavigationContainer
          theme={{
            dark: true,
            colors: {
              primary:    "#4466cc",
              background: "#0f0f1a",
              card:       "#1a1a2e",
              text:       "#ffffff",
              border:     "#333",
              notification: "#ff4466",
            },
          }}
        >
          <Tab.Navigator
            screenOptions={{
              tabBarStyle:           { backgroundColor: "#1a1a2e", borderTopColor: "#333" },
              tabBarActiveTintColor: "#4466cc",
              tabBarInactiveTintColor: "#666",
              headerStyle:           { backgroundColor: "#1a1a2e" },
              headerTintColor:       "#fff",
            }}
          >
            <Tab.Screen
              name="Editor"
              component={EditorScreen}
              options={{
                title: "ドットエディタ",
                tabBarLabel: "エディタ",
                tabBarIcon: () => <TabIcon label="🎨" />,
              }}
            />
            <Tab.Screen
              name="Write"
              component={WriteScreen}
              options={{
                title: "タグに書き込む",
                tabBarLabel: "書き込み",
                tabBarIcon: () => <TabIcon label="📡" />,
              }}
            />
          </Tab.Navigator>
        </NavigationContainer>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  errRoot: { flex: 1, backgroundColor: "#2a0f12" },
  errContent: { padding: 20, gap: 12 },
  errTitle: { color: "#ff8888", fontSize: 16, fontWeight: "700" },
  errMsg: { color: "#ffcccc", fontSize: 14, fontFamily: "monospace" },
  errStack: { color: "#cc9999", fontSize: 11, fontFamily: "monospace" },
});
