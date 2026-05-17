/**
 * App.tsx – root component with 3-tab navigation.
 *
 * Tabs:
 *   1. インポート  – image import, format/dither controls, preview
 *   2. 設定        – animation preset + display config
 *   3. 書き込み    – NFC write
 */

import React, { useEffect } from "react";
import { NavigationContainer } from "@react-navigation/native";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Text } from "react-native";

import { ImportScreen } from "./src/screens/ImportScreen";
import { ConfigScreen } from "./src/screens/ConfigScreen";
import { WriteScreen  } from "./src/screens/WriteScreen";
import { nfcInit }      from "./src/nfc/NFCWriter";

const Tab = createBottomTabNavigator();

function TabIcon({ label }: { label: string }) {
  return <Text style={{ fontSize: 20 }}>{label}</Text>;
}

export default function App() {
  useEffect(() => {
    // Pre-initialize NFC so the first tap is instant
    nfcInit().catch(() => {});
  }, []);

  return (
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
            name="Import"
            component={ImportScreen}
            options={{
              title: "インポート",
              tabBarLabel: "インポート",
              tabBarIcon: () => <TabIcon label="🖼" />,
            }}
          />
          <Tab.Screen
            name="Config"
            component={ConfigScreen}
            options={{
              title: "アニメーション設定",
              tabBarLabel: "設定",
              tabBarIcon: () => <TabIcon label="⚙️" />,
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
  );
}
