import React, { useState, useEffect } from 'react';
import { View, Text, ScrollView, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Modal, } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AudioRecorder } from '../components/AudioRecorder';
import { ImagePickerRow } from '../components/ImagePickerRow';
import { submitServiceBooking, uploadMediaFile, } from '../services/apiService';
import { getSavedProfile, saveProfile, } from '../config/api';
const TIME_SLOTS_HOME = [
    'Morning (10:00 AM - 01:00 PM)',
    'Afternoon (01:00 PM - 04:00 PM)',
    'Evening (04:00 PM - 08:00 PM)',
];
const TIME_SLOTS_STORE = [
    'Slot 1: 10:00 AM - 12:00 PM',
    'Slot 2: 12:00 PM - 03:00 PM',
    'Slot 3: 03:00 PM - 06:00 PM',
    'Slot 4: 06:00 PM - 08:30 PM',
];
const DEVICE_TYPES = [
    'Laptop',
    'Desktop / PC',
    'Printer',
    'CCTV / DVR',
    'Accessories / Storage',
    'Other Device',
];
export const BookingScreen = ({ route, navigation }) => {
    const initialTab = route?.params?.tab || 'home';
    const defaultService = route?.params?.defaultService || '';
    const [activeTab, setActiveTab] = useState(initialTab);
    // Form Fields
    const [customerName, setCustomerName] = useState('');
    const [phoneNumber, setPhoneNumber] = useState('');
    const [altPhoneNumber, setAltPhoneNumber] = useState('');
    const [address, setAddress] = useState('');
    const [deviceType, setDeviceType] = useState('Laptop');
    const [deviceBrand, setDeviceBrand] = useState('');
    const [deviceModel, setDeviceModel] = useState('');
    const [preferredDate, setPreferredDate] = useState('Tomorrow');
    const [preferredTimeSlot, setPreferredTimeSlot] = useState(TIME_SLOTS_HOME[0]);
    const [problemDescription, setProblemDescription] = useState(defaultService ? `Inquiry / Service needed for: ${defaultService}` : '');
    // Media
    const [voiceNoteUri, setVoiceNoteUri] = useState(null);
    const [imageUris, setImageUris] = useState([]);
    // UI state
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [uploadProgressText, setUploadProgressText] = useState('');
    const [successModalData, setSuccessModalData] = useState(null);
    // Load saved profile on mount
    useEffect(() => {
        getSavedProfile().then((profile) => {
            if (profile) {
                if (profile.name)
                    setCustomerName(profile.name);
                if (profile.phone)
                    setPhoneNumber(profile.phone);
                if (profile.altPhone)
                    setAltPhoneNumber(profile.altPhone);
                if (profile.address)
                    setAddress(profile.address);
            }
        });
    }, []);
    // Update time slot options when tab changes
    useEffect(() => {
        if (activeTab === 'home') {
            setPreferredTimeSlot(TIME_SLOTS_HOME[0]);
        }
        else {
            setPreferredTimeSlot(TIME_SLOTS_STORE[0]);
        }
    }, [activeTab]);
    function getDateOptions() {
        const today = new Date();
        const tomorrow = new Date();
        tomorrow.setDate(today.getDate() + 1);
        const dayAfter = new Date();
        dayAfter.setDate(today.getDate() + 2);
        const formatDate = (d) => d.toLocaleDateString('en-IN', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
        });
        return [
            { label: `Today (${formatDate(today)})`, value: 'Today' },
            { label: `Tomorrow (${formatDate(tomorrow)})`, value: 'Tomorrow' },
            { label: `Day After (${formatDate(dayAfter)})`, value: 'Day After' },
        ];
    }
    async function handleSubmit() {
        if (!customerName.trim()) {
            Alert.alert('Required Field', 'Please enter your full name.');
            return;
        }
        if (!phoneNumber.trim() || phoneNumber.trim().length < 10) {
            Alert.alert('Required Field', 'Please enter a valid 10-digit mobile number.');
            return;
        }
        if (activeTab === 'home' && !address.trim()) {
            Alert.alert('Required Field', 'Please enter your full doorstep address with landmark.');
            return;
        }
        if (!problemDescription.trim() && !voiceNoteUri) {
            Alert.alert('Problem Description Needed', 'Please enter a short description or record a voice note explaining the computer problem.');
            return;
        }
        setIsSubmitting(true);
        setUploadProgressText('Processing request...');
        try {
            let uploadedVoiceUrl = undefined;
            const uploadedImageUrls = [];
            // 1. Upload Voice Note if recorded
            if (voiceNoteUri) {
                setUploadProgressText('Uploading voice note to Cloudflare storage...');
                try {
                    const voiceExt = voiceNoteUri.split('.').pop() || 'm4a';
                    uploadedVoiceUrl = await uploadMediaFile(voiceNoteUri, `voice_${Date.now()}.${voiceExt}`, 'audio/m4a');
                }
                catch (uploadErr) {
                    console.warn('Voice upload failed, proceeding with description text:', uploadErr);
                }
            }
            // 2. Upload Images if any
            if (imageUris.length > 0) {
                for (let i = 0; i < imageUris.length; i++) {
                    setUploadProgressText(`Uploading problem photo ${i + 1} of ${imageUris.length}...`);
                    try {
                        const imgUri = imageUris[i];
                        const imgExt = imgUri.split('.').pop() || 'jpg';
                        const imgUrl = await uploadMediaFile(imgUri, `problem_img_${Date.now()}_${i}.${imgExt}`, 'image/jpeg');
                        uploadedImageUrls.push(imgUrl);
                    }
                    catch (imgErr) {
                        console.warn(`Image ${i} upload failed:`, imgErr);
                    }
                }
            }
            // 3. Save profile to storage for future visits
            const profile = {
                name: customerName.trim(),
                phone: phoneNumber.trim(),
                altPhone: altPhoneNumber.trim() || undefined,
                address: address.trim() || undefined,
            };
            await saveProfile(profile);
            // 4. Submit Service Request to backend
            setUploadProgressText('Submitting request to Gnapika Service Team...');
            const payload = {
                service_type: activeTab,
                customer_name: customerName.trim(),
                phone_number: phoneNumber.trim(),
                alt_phone_number: altPhoneNumber.trim() || undefined,
                address: activeTab === 'home' ? address.trim() : undefined,
                device_type: activeTab === 'store' ? deviceType : undefined,
                device_brand: activeTab === 'store' ? deviceBrand.trim() : undefined,
                device_model: activeTab === 'store' ? deviceModel.trim() : undefined,
                preferred_date: preferredDate,
                preferred_time_slot: preferredTimeSlot,
                problem_description: problemDescription.trim() || 'Described in attached voice note',
                voice_note_url: uploadedVoiceUrl,
                image_urls: uploadedImageUrls.length > 0 ? uploadedImageUrls : undefined,
            };
            const res = await submitServiceBooking(payload);
            setSuccessModalData({
                requestNumber: res.request?.request_number || 'SRV-PENDING',
                message: res.message || 'Your booking request has been sent successfully.',
                serviceType: activeTab === 'home' ? 'Home Doorstep Service' : 'Store Visit',
            });
            // Clear media & description
            setProblemDescription('');
            setVoiceNoteUri(null);
            setImageUris([]);
        }
        catch (err) {
            console.error('Booking submission error', err);
            Alert.alert('Booking Error', err?.message || 'Failed to submit service booking. Please check your internet connection.');
        }
        finally {
            setIsSubmitting(false);
            setUploadProgressText('');
        }
    }
    return (<View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Book a Computer Service</Text>
        <Text style={styles.headerSub}>Doorstep Home Service or Scheduled Store Visit</Text>

        {/* Tab Toggle Switch */}
        <View style={styles.tabSwitchContainer}>
          <TouchableOpacity style={[styles.tabBtn, activeTab === 'home' && styles.tabBtnActive]} onPress={() => setActiveTab('home')} activeOpacity={0.8}>
            <Ionicons name="home" size={18} color={activeTab === 'home' ? '#1e3a8a' : '#64748b'}/>
            <Text style={[
            styles.tabBtnText,
            activeTab === 'home' && styles.tabBtnTextActive,
        ]}>
              Home Doorstep Service
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.tabBtn, activeTab === 'store' && styles.tabBtnActive]} onPress={() => setActiveTab('store')} activeOpacity={0.8}>
            <Ionicons name="business" size={18} color={activeTab === 'store' ? '#1e3a8a' : '#64748b'}/>
            <Text style={[
            styles.tabBtnText,
            activeTab === 'store' && styles.tabBtnTextActive,
        ]}>
              Store Visit Booking
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Banner Explaining the Flow */}
        <View style={styles.infoBanner}>
          <Ionicons name="information-circle" size={20} color="#2563eb"/>
          <Text style={styles.infoBannerText}>
            {activeTab === 'home'
            ? 'Our certified hardware technician visits your home or office. Once approved, you can chat live with the assigned technician.'
            : 'Book a priority time slot at our store to avoid waiting in queue. Diagnostic report provided on spot.'}
          </Text>
        </View>

        {/* Section 1: Customer Contact Details */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionHeading}>1. Contact Information</Text>

          <Text style={styles.fieldLabel}>Full Name *</Text>
          <TextInput style={styles.input} placeholder="e.g. Ramesh Kumar" value={customerName} onChangeText={setCustomerName}/>

          <View style={styles.row}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.fieldLabel}>Mobile Phone *</Text>
              <TextInput style={styles.input} placeholder="10-digit number" keyboardType="phone-pad" maxLength={10} value={phoneNumber} onChangeText={setPhoneNumber}/>
            </View>

            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Alternative Phone</Text>
              <TextInput style={styles.input} placeholder="Optional" keyboardType="phone-pad" maxLength={10} value={altPhoneNumber} onChangeText={setAltPhoneNumber}/>
            </View>
          </View>

          {/* Doorstep Address for Home Service */}
          {activeTab === 'home' && (<View style={{ marginTop: 6 }}>
              <Text style={styles.fieldLabel}>Home / Office Doorstep Address *</Text>
              <TextInput style={[styles.input, styles.textAreaSmall]} placeholder="Complete address with Door No, Street, Landmark and Area..." multiline numberOfLines={3} value={address} onChangeText={setAddress}/>
            </View>)}
        </View>

        {/* Section 2: Store Service Specific Device Info */}
        {activeTab === 'store' && (<View style={styles.sectionCard}>
            <Text style={styles.sectionHeading}>2. Device Information</Text>

            <Text style={styles.fieldLabel}>Select Device Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
              {DEVICE_TYPES.map((type) => (<TouchableOpacity key={type} style={[
                    styles.chipBtn,
                    deviceType === type && styles.chipBtnActive,
                ]} onPress={() => setDeviceType(type)}>
                  <Text style={[
                    styles.chipBtnText,
                    deviceType === type && styles.chipBtnTextActive,
                ]}>
                    {type}
                  </Text>
                </TouchableOpacity>))}
            </ScrollView>

            <View style={styles.row}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.fieldLabel}>Brand</Text>
                <TextInput style={styles.input} placeholder="e.g. Dell, HP, Lenovo" value={deviceBrand} onChangeText={setDeviceBrand}/>
              </View>

              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Model Name / No.</Text>
                <TextInput style={styles.input} placeholder="e.g. Inspiron 15" value={deviceModel} onChangeText={setDeviceModel}/>
              </View>
            </View>
          </View>)}

        {/* Section 3: Problem Description, Voice Note & Images */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionHeading}>
            {activeTab === 'home' ? '2' : '3'}. Problem Description & Media
          </Text>

          <Text style={styles.fieldLabel}>Describe the Computer Problem</Text>
          <TextInput style={[styles.input, styles.textArea]} placeholder="e.g. Laptop not turning on after power surge, blue screen error, strange fan noise, display flickering..." multiline numberOfLines={4} value={problemDescription} onChangeText={setProblemDescription}/>

          {/* Voice Note Recording Component */}
          <Text style={[styles.fieldLabel, { marginTop: 12 }]}>
            Send a Voice Note (Optional - Speak directly to technician)
          </Text>
          <AudioRecorder onAudioRecorded={setVoiceNoteUri} initialUri={voiceNoteUri}/>

          {/* Images of the Problem Component */}
          <Text style={[styles.fieldLabel, { marginTop: 12 }]}>
            Photos / Error Screenshots (Optional - Max 4)
          </Text>
          <ImagePickerRow imageUris={imageUris} onImagesChanged={setImageUris} maxImages={4}/>
        </View>

        {/* Section 4: Date & Time Slot Selection */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionHeading}>
            {activeTab === 'home' ? '3' : '4'}. Available Date & Time Slot
          </Text>

          <Text style={styles.fieldLabel}>Preferred Date</Text>
          <View style={styles.dateRow}>
            {getDateOptions().map((opt) => (<TouchableOpacity key={opt.value} style={[
                styles.dateOptionBtn,
                preferredDate === opt.value && styles.dateOptionBtnActive,
            ]} onPress={() => setPreferredDate(opt.value)}>
                <Text style={[
                styles.dateOptionText,
                preferredDate === opt.value && styles.dateOptionTextActive,
            ]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>))}
          </View>

          <Text style={[styles.fieldLabel, { marginTop: 12 }]}>
            {activeTab === 'home' ? 'Available Time Window' : 'Scheduled Store Arrival Slot'}
          </Text>
          {(activeTab === 'home' ? TIME_SLOTS_HOME : TIME_SLOTS_STORE).map((slot) => (<TouchableOpacity key={slot} style={[
                styles.slotRadioBtn,
                preferredTimeSlot === slot && styles.slotRadioBtnActive,
            ]} onPress={() => setPreferredTimeSlot(slot)}>
              <Ionicons name={preferredTimeSlot === slot ? 'radio-button-on' : 'radio-button-off'} size={18} color={preferredTimeSlot === slot ? '#2563eb' : '#94a3b8'}/>
              <Text style={[
                styles.slotRadioText,
                preferredTimeSlot === slot && styles.slotRadioTextActive,
            ]}>
                {slot}
              </Text>
            </TouchableOpacity>))}
        </View>

        {/* Submit Button */}
        <TouchableOpacity style={[styles.submitBtn, isSubmitting && styles.submitBtnDisabled]} onPress={handleSubmit} disabled={isSubmitting} activeOpacity={0.8}>
          {isSubmitting ? (<View style={styles.submittingContent}>
              <ActivityIndicator color="#ffffff" size="small"/>
              <Text style={styles.submittingText}>{uploadProgressText}</Text>
            </View>) : (<View style={styles.submitInner}>
              <Ionicons name={activeTab === 'home' ? 'paper-plane' : 'calendar'} size={20} color="#ffffff"/>
              <Text style={styles.submitBtnText}>
                {activeTab === 'home'
                ? 'Send Home Service Request'
                : 'Confirm Store Visit Booking'}
              </Text>
            </View>)}
        </TouchableOpacity>
      </ScrollView>

      {/* Success Modal */}
      <Modal visible={!!successModalData} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.successCard}>
            <View style={styles.successIconCircle}>
              <Ionicons name="checkmark-circle" size={54} color="#16a34a"/>
            </View>

            <Text style={styles.successTitle}>Booking Request Sent!</Text>
            <Text style={styles.successRefNumber}>
              Request ID: {successModalData?.requestNumber}
            </Text>

            <Text style={styles.successMessage}>
              {successModalData?.message}
            </Text>

            <View style={styles.successStepList}>
              <View style={styles.successStepItem}>
                <Ionicons name="checkmark-done" size={16} color="#16a34a"/>
                <Text style={styles.successStepText}>Reflected in Gnapika Service Dashboard</Text>
              </View>
              <View style={styles.successStepItem}>
                <Ionicons name="time" size={16} color="#f59e0b"/>
                <Text style={styles.successStepText}>Service team will review & accept request</Text>
              </View>
              <View style={styles.successStepItem}>
                <Ionicons name="chatbubbles" size={16} color="#2563eb"/>
                <Text style={styles.successStepText}>Live chat unlocks as soon as accepted</Text>
              </View>
            </View>

            <TouchableOpacity style={styles.trackNavBtn} onPress={() => {
            const phone = phoneNumber;
            setSuccessModalData(null);
            navigation.navigate('TrackStatus', { lookupPhone: phone });
        }}>
              <Text style={styles.trackNavBtnText}>Track Status & Open Chat</Text>
              <Ionicons name="arrow-forward" size={18} color="#ffffff"/>
            </TouchableOpacity>

            <TouchableOpacity style={styles.closeModalBtn} onPress={() => setSuccessModalData(null)}>
              <Text style={styles.closeModalBtnText}>Back to Services</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>);
};
const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#f8fafc',
    },
    header: {
        backgroundColor: '#1e3a8a',
        paddingTop: 48,
        paddingBottom: 16,
        paddingHorizontal: 16,
    },
    headerTitle: {
        fontSize: 20,
        fontWeight: '800',
        color: '#ffffff',
    },
    headerSub: {
        fontSize: 12,
        color: '#93c5fd',
        marginTop: 2,
        marginBottom: 12,
    },
    tabSwitchContainer: {
        flexDirection: 'row',
        backgroundColor: 'rgba(255,255,255,0.15)',
        borderRadius: 12,
        padding: 4,
    },
    tabBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 10,
        borderRadius: 8,
        gap: 6,
    },
    tabBtnActive: {
        backgroundColor: '#ffffff',
        shadowColor: '#000',
        shadowOpacity: 0.1,
        shadowRadius: 4,
        elevation: 2,
    },
    tabBtnText: {
        fontSize: 12,
        fontWeight: '600',
        color: '#cbd5e1',
    },
    tabBtnTextActive: {
        color: '#1e3a8a',
        fontWeight: '800',
    },
    scrollContent: {
        padding: 16,
        paddingBottom: 40,
    },
    infoBanner: {
        flexDirection: 'row',
        backgroundColor: '#eff6ff',
        borderWidth: 1,
        borderColor: '#bfdbfe',
        borderRadius: 12,
        padding: 12,
        alignItems: 'center',
        marginBottom: 16,
        gap: 10,
    },
    infoBannerText: {
        flex: 1,
        fontSize: 12,
        color: '#1e40af',
        lineHeight: 17,
    },
    sectionCard: {
        backgroundColor: '#ffffff',
        borderRadius: 14,
        padding: 14,
        borderWidth: 1,
        borderColor: '#e2e8f0',
        marginBottom: 16,
    },
    sectionHeading: {
        fontSize: 15,
        fontWeight: '800',
        color: '#0f172a',
        marginBottom: 12,
    },
    fieldLabel: {
        fontSize: 12,
        fontWeight: '700',
        color: '#334155',
        marginBottom: 6,
    },
    input: {
        borderWidth: 1,
        borderColor: '#cbd5e1',
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        fontSize: 14,
        color: '#0f172a',
        backgroundColor: '#ffffff',
        marginBottom: 10,
    },
    textArea: {
        height: 90,
        textAlignVertical: 'top',
    },
    textAreaSmall: {
        height: 70,
        textAlignVertical: 'top',
    },
    row: {
        flexDirection: 'row',
    },
    chipBtn: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 20,
        backgroundColor: '#f1f5f9',
        marginRight: 8,
        borderWidth: 1,
        borderColor: '#e2e8f0',
    },
    chipBtnActive: {
        backgroundColor: '#2563eb',
        borderColor: '#2563eb',
    },
    chipBtnText: {
        fontSize: 12,
        fontWeight: '600',
        color: '#475569',
    },
    chipBtnTextActive: {
        color: '#ffffff',
        fontWeight: '700',
    },
    dateRow: {
        flexDirection: 'column',
        gap: 8,
        marginBottom: 10,
    },
    dateOptionBtn: {
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: '#e2e8f0',
        backgroundColor: '#f8fafc',
    },
    dateOptionBtnActive: {
        borderColor: '#2563eb',
        backgroundColor: '#eff6ff',
    },
    dateOptionText: {
        fontSize: 13,
        color: '#475569',
        fontWeight: '600',
    },
    dateOptionTextActive: {
        color: '#1e40af',
        fontWeight: '700',
    },
    slotRadioBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: '#e2e8f0',
        marginBottom: 8,
        gap: 8,
    },
    slotRadioBtnActive: {
        borderColor: '#2563eb',
        backgroundColor: '#f0f7ff',
    },
    slotRadioText: {
        fontSize: 13,
        color: '#475569',
    },
    slotRadioTextActive: {
        color: '#1e40af',
        fontWeight: '700',
    },
    submitBtn: {
        backgroundColor: '#2563eb',
        borderRadius: 14,
        paddingVertical: 14,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 8,
        shadowColor: '#2563eb',
        shadowOpacity: 0.3,
        shadowRadius: 8,
        elevation: 3,
    },
    submitBtnDisabled: {
        backgroundColor: '#93c5fd',
    },
    submitInner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    submitBtnText: {
        fontSize: 15,
        fontWeight: '800',
        color: '#ffffff',
    },
    submittingContent: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    submittingText: {
        fontSize: 13,
        color: '#ffffff',
        fontWeight: '600',
    },
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
    },
    successCard: {
        width: '100%',
        backgroundColor: '#ffffff',
        borderRadius: 20,
        padding: 24,
        alignItems: 'center',
        elevation: 6,
    },
    successIconCircle: {
        marginBottom: 12,
    },
    successTitle: {
        fontSize: 20,
        fontWeight: '800',
        color: '#0f172a',
        textAlign: 'center',
    },
    successRefNumber: {
        fontSize: 14,
        fontWeight: '800',
        color: '#2563eb',
        marginTop: 4,
        marginBottom: 8,
        backgroundColor: '#eff6ff',
        paddingHorizontal: 12,
        paddingVertical: 4,
        borderRadius: 8,
    },
    successMessage: {
        fontSize: 13,
        color: '#64748b',
        textAlign: 'center',
        lineHeight: 18,
        marginBottom: 16,
    },
    successStepList: {
        width: '100%',
        backgroundColor: '#f8fafc',
        borderRadius: 12,
        padding: 12,
        marginBottom: 20,
        gap: 8,
    },
    successStepItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    successStepText: {
        fontSize: 12,
        color: '#334155',
        fontWeight: '600',
    },
    trackNavBtn: {
        width: '100%',
        backgroundColor: '#2563eb',
        borderRadius: 12,
        paddingVertical: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        marginBottom: 10,
    },
    trackNavBtnText: {
        fontSize: 14,
        fontWeight: '800',
        color: '#ffffff',
    },
    closeModalBtn: {
        paddingVertical: 8,
    },
    closeModalBtnText: {
        fontSize: 13,
        color: '#64748b',
        fontWeight: '600',
    },
});
