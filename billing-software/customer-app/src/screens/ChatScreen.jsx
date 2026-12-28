import React, { useState, useEffect, useRef } from 'react';
import { View, Text, FlatList, TextInput, TouchableOpacity, Image, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform, Alert, Modal, } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { getChatMessages, sendChatMessage, uploadMediaFile, } from '../services/apiService';
import { getSavedProfile } from '../config/api';
export const ChatScreen = ({ route, navigation }) => {
    const { serviceRequestId, requestNumber, technicianName } = route.params || {};
    const [messages, setMessages] = useState([]);
    const [inputText, setInputText] = useState('');
    const [isSending, setIsSending] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [customerName, setCustomerName] = useState('Customer');
    const [previewImage, setPreviewImage] = useState(null);
    const flatListRef = useRef(null);
    const pollTimerRef = useRef(null);
    useEffect(() => {
        getSavedProfile().then((p) => {
            if (p?.name)
                setCustomerName(p.name);
        });
        loadMessages(true);
        // Poll for new messages every 4 seconds
        pollTimerRef.current = setInterval(() => {
            loadMessages(false);
        }, 4000);
        return () => {
            if (pollTimerRef.current)
                clearInterval(pollTimerRef.current);
        };
    }, [serviceRequestId]);
    async function loadMessages(showLoading = false) {
        if (!serviceRequestId)
            return;
        if (showLoading)
            setIsLoading(true);
        try {
            const data = await getChatMessages(serviceRequestId);
            setMessages(data);
        }
        catch (err) {
            console.error('Failed to load chat messages', err);
        }
        finally {
            if (showLoading)
                setIsLoading(false);
        }
    }
    async function handleSendText() {
        const text = inputText.trim();
        if (!text || isSending)
            return;
        setInputText('');
        setIsSending(true);
        try {
            const payload = {
                service_request_id: serviceRequestId,
                message_text: text,
                sender_type: 'customer',
                sender_name: customerName,
                media_type: 'none',
            };
            const newMsg = await sendChatMessage(payload);
            setMessages((prev) => [...prev, newMsg]);
            setTimeout(() => {
                flatListRef.current?.scrollToEnd({ animated: true });
            }, 100);
        }
        catch (err) {
            console.error('Send message error', err);
            Alert.alert('Error', 'Unable to send message. Please try again.');
        }
        finally {
            setIsSending(false);
        }
    }
    async function handleSendImage() {
        Alert.alert('Send Photo', 'Choose photo to send to technician', [
            {
                text: 'Take Photo',
                onPress: () => pickAndUpload(true),
            },
            {
                text: 'Choose from Gallery',
                onPress: () => pickAndUpload(false),
            },
            { text: 'Cancel', style: 'cancel' },
        ], { cancelable: true });
    }
    async function pickAndUpload(fromCamera) {
        try {
            let result;
            if (fromCamera) {
                const { status } = await ImagePicker.requestCameraPermissionsAsync();
                if (status !== 'granted') {
                    Alert.alert('Permission Denied', 'Camera permission is required.');
                    return;
                }
                result = await ImagePicker.launchCameraAsync({
                    mediaTypes: ImagePicker.MediaTypeOptions.Images,
                    quality: 0.7,
                });
            }
            else {
                const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
                if (status !== 'granted') {
                    Alert.alert('Permission Denied', 'Gallery permission is required.');
                    return;
                }
                result = await ImagePicker.launchImageLibraryAsync({
                    mediaTypes: ImagePicker.MediaTypeOptions.Images,
                    quality: 0.7,
                });
            }
            if (!result.canceled && result.assets && result.assets[0].uri) {
                const localUri = result.assets[0].uri;
                setIsSending(true);
                const ext = localUri.split('.').pop() || 'jpg';
                const uploadedUrl = await uploadMediaFile(localUri, `chat_${Date.now()}.${ext}`, 'image/jpeg');
                const payload = {
                    service_request_id: serviceRequestId,
                    message_text: 'Attached photo',
                    sender_type: 'customer',
                    sender_name: customerName,
                    media_url: uploadedUrl,
                    media_type: 'image',
                };
                const newMsg = await sendChatMessage(payload);
                setMessages((prev) => [...prev, newMsg]);
                setTimeout(() => {
                    flatListRef.current?.scrollToEnd({ animated: true });
                }, 100);
            }
        }
        catch (err) {
            console.error('Image chat upload error', err);
            Alert.alert('Upload Error', 'Failed to upload photo to chat.');
        }
        finally {
            setIsSending(false);
        }
    }
    function renderMessageItem({ item }) {
        const isCustomer = item.sender_type === 'customer';
        const isOwner = item.sender_type === 'owner';
        const isTech = item.sender_type === 'technician';
        const timeFormatted = item.created_at
            ? new Date(item.created_at).toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
            })
            : '';
        return (<View style={[
                styles.msgRow,
                isCustomer ? styles.msgRowRight : styles.msgRowLeft,
            ]}>
        <View style={[
                styles.bubble,
                isCustomer ? styles.bubbleCustomer : styles.bubbleTeam,
            ]}>
          {/* Sender Tag */}
          {!isCustomer && (<View style={styles.senderHeader}>
              <Text style={styles.senderName}>
                {item.sender_name || (isOwner ? 'Store Owner' : 'Technician')}
              </Text>
              <View style={[
                    styles.rolePill,
                    { backgroundColor: isOwner ? '#f3e8ff' : '#dcfce7' },
                ]}>
                <Text style={[
                    styles.rolePillText,
                    { color: isOwner ? '#7e22ce' : '#15803d' },
                ]}>
                  {isOwner ? 'Owner' : 'Service Team'}
                </Text>
              </View>
            </View>)}

          {/* Image if present */}
          {item.media_type === 'image' && item.media_url && (<TouchableOpacity onPress={() => setPreviewImage(item.media_url)} activeOpacity={0.8}>
              <Image source={{ uri: item.media_url }} style={styles.chatImage} resizeMode="cover"/>
            </TouchableOpacity>)}

          {/* Text Message */}
          {item.message_text && item.message_text !== 'Attached photo' && (<Text style={[
                    styles.msgText,
                    isCustomer ? styles.msgTextCustomer : styles.msgTextTeam,
                ]}>
              {item.message_text}
            </Text>)}

          {/* Timestamp */}
          <Text style={[
                styles.timeText,
                isCustomer ? styles.timeCustomer : styles.timeTeam,
            ]}>
            {timeFormatted}
          </Text>
        </View>
      </View>);
    }
    return (<KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color="#ffffff"/>
        </TouchableOpacity>

        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text style={styles.headerTitle}>#{requestNumber || 'Service Chat'}</Text>
          <Text style={styles.headerSub}>
            Live Support: {technicianName || 'Gnapika Support Team'}
          </Text>
        </View>

        <View style={styles.liveIndicator}>
          <View style={styles.onlineDot}/>
          <Text style={styles.liveText}>Online</Text>
        </View>
      </View>

      {/* Messages List */}
      {isLoading ? (<View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#2563eb"/>
          <Text style={styles.loadingText}>Connecting to service chat...</Text>
        </View>) : (<FlatList ref={flatListRef} data={messages} keyExtractor={(item, index) => item.id || String(index)} renderItem={renderMessageItem} contentContainerStyle={styles.messagesList} onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })} ListEmptyComponent={<View style={styles.emptyChat}>
              <Ionicons name="chatbubbles-outline" size={42} color="#94a3b8"/>
              <Text style={styles.emptyChatTitle}>Chat Connected</Text>
              <Text style={styles.emptyChatSub}>
                Your request has been approved! Send a message or photo to start chatting with the technician.
              </Text>
            </View>}/>)}

      {/* Input Bar */}
      <View style={styles.inputBar}>
        <TouchableOpacity style={styles.attachBtn} onPress={handleSendImage} disabled={isSending}>
          <Ionicons name="camera" size={22} color="#2563eb"/>
        </TouchableOpacity>

        <TextInput style={styles.textInput} placeholder="Type message or update..." value={inputText} onChangeText={setInputText} multiline maxLength={500}/>

        <TouchableOpacity style={[
            styles.sendBtn,
            (!inputText.trim() || isSending) && styles.sendBtnDisabled,
        ]} onPress={handleSendText} disabled={!inputText.trim() || isSending}>
          {isSending ? (<ActivityIndicator size="small" color="#ffffff"/>) : (<Ionicons name="send" size={18} color="#ffffff"/>)}
        </TouchableOpacity>
      </View>

      {/* Fullscreen Image Preview Lightbox */}
      <Modal visible={!!previewImage} transparent animationType="fade">
        <View style={styles.lightboxOverlay}>
          <TouchableOpacity style={styles.closeLightbox} onPress={() => setPreviewImage(null)}>
            <Ionicons name="close" size={28} color="#ffffff"/>
          </TouchableOpacity>
          {previewImage && (<Image source={{ uri: previewImage }} style={styles.lightboxImage} resizeMode="contain"/>)}
        </View>
      </Modal>
    </KeyboardAvoidingView>);
};
const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#f1f5f9',
    },
    header: {
        backgroundColor: '#1e3a8a',
        paddingTop: 46,
        paddingBottom: 14,
        paddingHorizontal: 16,
        flexDirection: 'row',
        alignItems: 'center',
    },
    backBtn: {
        padding: 4,
    },
    headerTitle: {
        fontSize: 16,
        fontWeight: '800',
        color: '#ffffff',
    },
    headerSub: {
        fontSize: 12,
        color: '#93c5fd',
    },
    liveIndicator: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255,255,255,0.15)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 12,
        gap: 6,
    },
    onlineDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: '#22c55e',
    },
    liveText: {
        fontSize: 11,
        fontWeight: '700',
        color: '#ffffff',
    },
    loadingContainer: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    loadingText: {
        marginTop: 10,
        fontSize: 13,
        color: '#64748b',
    },
    messagesList: {
        padding: 16,
        paddingBottom: 20,
    },
    emptyChat: {
        alignItems: 'center',
        justifyContent: 'center',
        padding: 30,
        marginTop: 40,
    },
    emptyChatTitle: {
        fontSize: 16,
        fontWeight: '700',
        color: '#334155',
        marginTop: 10,
    },
    emptyChatSub: {
        fontSize: 12,
        color: '#64748b',
        textAlign: 'center',
        marginTop: 6,
        lineHeight: 18,
    },
    msgRow: {
        marginBottom: 12,
        flexDirection: 'row',
    },
    msgRowRight: {
        justifyContent: 'flex-end',
    },
    msgRowLeft: {
        justifyContent: 'flex-start',
    },
    bubble: {
        maxWidth: '80%',
        borderRadius: 14,
        padding: 10,
    },
    bubbleCustomer: {
        backgroundColor: '#2563eb',
        borderBottomRightRadius: 2,
    },
    bubbleTeam: {
        backgroundColor: '#ffffff',
        borderBottomLeftRadius: 2,
        borderWidth: 1,
        borderColor: '#e2e8f0',
    },
    senderHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 4,
        gap: 6,
    },
    senderName: {
        fontSize: 11,
        fontWeight: '700',
        color: '#1e293b',
    },
    rolePill: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
    },
    rolePillText: {
        fontSize: 9,
        fontWeight: '800',
    },
    chatImage: {
        width: 200,
        height: 150,
        borderRadius: 8,
        marginBottom: 6,
    },
    msgText: {
        fontSize: 14,
        lineHeight: 20,
    },
    msgTextCustomer: {
        color: '#ffffff',
    },
    msgTextTeam: {
        color: '#0f172a',
    },
    timeText: {
        fontSize: 10,
        marginTop: 4,
        alignSelf: 'flex-end',
    },
    timeCustomer: {
        color: 'rgba(255,255,255,0.7)',
    },
    timeTeam: {
        color: '#94a3b8',
    },
    inputBar: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#ffffff',
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderTopWidth: 1,
        borderTopColor: '#e2e8f0',
        gap: 8,
    },
    attachBtn: {
        padding: 8,
        borderRadius: 20,
        backgroundColor: '#eff6ff',
    },
    textInput: {
        flex: 1,
        backgroundColor: '#f8fafc',
        borderWidth: 1,
        borderColor: '#cbd5e1',
        borderRadius: 20,
        paddingHorizontal: 14,
        paddingVertical: 8,
        fontSize: 14,
        maxHeight: 100,
    },
    sendBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: '#2563eb',
        alignItems: 'center',
        justifyContent: 'center',
    },
    sendBtnDisabled: {
        backgroundColor: '#cbd5e1',
    },
    lightboxOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.9)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    closeLightbox: {
        position: 'absolute',
        top: 48,
        right: 20,
        zIndex: 10,
        padding: 8,
    },
    lightboxImage: {
        width: '90%',
        height: '80%',
    },
});
