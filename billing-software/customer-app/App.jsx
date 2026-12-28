import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { HomeScreen } from './src/screens/HomeScreen';
import { BookingScreen } from './src/screens/BookingScreen';
import { QuotationRequestScreen } from './src/screens/QuotationRequestScreen';
import { MyBookingsScreen } from './src/screens/MyBookingsScreen';
import { ChatScreen } from './src/screens/ChatScreen';
const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();
function MainTabNavigator() {
    return (<Tab.Navigator screenOptions={({ route }) => ({
            headerShown: false,
            tabBarActiveTintColor: '#1e3a8a',
            tabBarInactiveTintColor: '#94a3b8',
            tabBarStyle: {
                backgroundColor: '#ffffff',
                borderTopColor: '#e2e8f0',
                borderTopWidth: 1,
                height: 60,
                paddingBottom: 8,
                paddingTop: 6,
            },
            tabBarLabelStyle: {
                fontSize: 11,
                fontWeight: '700',
            },
            tabBarIcon: ({ focused, color, size }) => {
                let iconName = 'home';
                if (route.name === 'Home') {
                    iconName = focused ? 'home' : 'home-outline';
                }
                else if (route.name === 'ServiceBooking') {
                    iconName = focused ? 'construct' : 'construct-outline';
                }
                else if (route.name === 'QuotationRequest') {
                    iconName = focused ? 'document-text' : 'document-text-outline';
                }
                else if (route.name === 'TrackStatus') {
                    iconName = focused ? 'chatbubbles' : 'chatbubbles-outline';
                }
                return <Ionicons name={iconName} size={size || 22} color={color}/>;
            },
        })}>
      <Tab.Screen name="Home" component={HomeScreen} options={{ tabBarLabel: 'Services' }}/>
      <Tab.Screen name="ServiceBooking" component={BookingScreen} options={{ tabBarLabel: 'Book Service' }}/>
      <Tab.Screen name="QuotationRequest" component={QuotationRequestScreen} options={{ tabBarLabel: 'Quotations' }}/>
      <Tab.Screen name="TrackStatus" component={MyBookingsScreen} options={{ tabBarLabel: 'Track & Chat' }}/>
    </Tab.Navigator>);
}
export default function App() {
    return (<SafeAreaProvider>
      <StatusBar style="light" backgroundColor="#1e3a8a"/>
      <NavigationContainer>
        <Stack.Navigator screenOptions={{
            headerShown: false,
        }}>
          <Stack.Screen name="MainTabs" component={MainTabNavigator}/>
          <Stack.Screen name="ChatScreen" component={ChatScreen} options={{
            animation: 'slide_from_right',
        }}/>
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>);
}
