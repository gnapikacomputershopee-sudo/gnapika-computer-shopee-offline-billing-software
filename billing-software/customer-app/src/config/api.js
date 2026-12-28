import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
// Set EXPO_PUBLIC_API_URL to the cloud workspace origin for a physical device.
export const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL ||
    (Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000');
const API_STORAGE_KEY = '@gnapika_api_base_url';
const PROFILE_STORAGE_KEY = '@gnapika_customer_profile';
export async function getApiBaseUrl() {
    try {
        const saved = await AsyncStorage.getItem(API_STORAGE_KEY);
        if (saved && saved.trim())
            return saved.trim();
    }
    catch (e) {
        // ignore
    }
    return DEFAULT_API_URL;
}
export async function setApiBaseUrl(url) {
    await AsyncStorage.setItem(API_STORAGE_KEY, url.trim());
}
export async function getSavedProfile() {
    try {
        const data = await AsyncStorage.getItem(PROFILE_STORAGE_KEY);
        if (data)
            return JSON.parse(data);
    }
    catch (e) {
        // ignore
    }
    return null;
}
export async function saveProfile(profile) {
    try {
        await AsyncStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
    }
    catch (e) {
        // ignore
    }
}
