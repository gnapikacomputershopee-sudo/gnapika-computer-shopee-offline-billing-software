import React from 'react';
import { View, Text, TouchableOpacity, Image, ScrollView, StyleSheet, Alert, } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
export const ImagePickerRow = ({ imageUris, onImagesChanged, maxImages = 4, }) => {
    async function pickImage(fromCamera) {
        if (imageUris.length >= maxImages) {
            Alert.alert('Limit Reached', `You can attach up to ${maxImages} photos.`);
            return;
        }
        try {
            if (fromCamera) {
                const { status } = await ImagePicker.requestCameraPermissionsAsync();
                if (status !== 'granted') {
                    Alert.alert('Permission Denied', 'Camera permission is required to capture photos.');
                    return;
                }
                const result = await ImagePicker.launchCameraAsync({
                    mediaTypes: ImagePicker.MediaTypeOptions.Images,
                    allowsEditing: true,
                    quality: 0.7,
                });
                if (!result.canceled && result.assets && result.assets[0].uri) {
                    onImagesChanged([...imageUris, result.assets[0].uri]);
                }
            }
            else {
                const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
                if (status !== 'granted') {
                    Alert.alert('Permission Denied', 'Gallery access is required to select photos.');
                    return;
                }
                const result = await ImagePicker.launchImageLibraryAsync({
                    mediaTypes: ImagePicker.MediaTypeOptions.Images,
                    allowsMultipleSelection: true,
                    selectionLimit: maxImages - imageUris.length,
                    quality: 0.7,
                });
                if (!result.canceled && result.assets) {
                    const newUris = result.assets.map((a) => a.uri);
                    onImagesChanged([...imageUris, ...newUris].slice(0, maxImages));
                }
            }
        }
        catch (err) {
            console.error('Image pick error', err);
            Alert.alert('Error', 'Unable to pick photo. Please try again.');
        }
    }
    function promptSource() {
        Alert.alert('Attach Problem Photo', 'Choose source for your photo', [
            { text: 'Take Photo', onPress: () => pickImage(true) },
            { text: 'Choose from Gallery', onPress: () => pickImage(false) },
            { text: 'Cancel', style: 'cancel' },
        ], { cancelable: true });
    }
    function removeImage(index) {
        const updated = [...imageUris];
        updated.splice(index, 1);
        onImagesChanged(updated);
    }
    return (<View style={styles.container}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {imageUris.map((uri, idx) => (<View key={idx} style={styles.thumbWrapper}>
            <Image source={{ uri }} style={styles.thumbImage}/>
            <TouchableOpacity style={styles.removeBadge} onPress={() => removeImage(idx)}>
              <Ionicons name="close" size={14} color="#ffffff"/>
            </TouchableOpacity>
          </View>))}

        {imageUris.length < maxImages && (<TouchableOpacity style={styles.addBtn} onPress={promptSource} activeOpacity={0.7}>
            <Ionicons name="camera-outline" size={24} color="#2563eb"/>
            <Text style={styles.addBtnText}>Add Photo</Text>
            <Text style={styles.addBtnSub}>
              ({imageUris.length}/{maxImages})
            </Text>
          </TouchableOpacity>)}
      </ScrollView>
    </View>);
};
const styles = StyleSheet.create({
    container: {
        marginVertical: 6,
    },
    thumbWrapper: {
        position: 'relative',
        marginRight: 10,
    },
    thumbImage: {
        width: 76,
        height: 76,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: '#cbd5e1',
    },
    removeBadge: {
        position: 'absolute',
        top: -6,
        right: -6,
        backgroundColor: '#ef4444',
        width: 20,
        height: 20,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    addBtn: {
        width: 86,
        height: 76,
        borderRadius: 8,
        borderWidth: 1.5,
        borderColor: '#bfdbfe',
        borderStyle: 'dashed',
        backgroundColor: '#eff6ff',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 4,
    },
    addBtnText: {
        fontSize: 11,
        fontWeight: '700',
        color: '#1e40af',
        marginTop: 2,
    },
    addBtnSub: {
        fontSize: 10,
        color: '#64748b',
    },
});
