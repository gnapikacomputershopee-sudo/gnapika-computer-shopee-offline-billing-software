import React, { useState, useEffect } from 'react';
import { View, Text, ScrollView, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Modal, } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ImagePickerRow } from '../components/ImagePickerRow';
import { submitQuotationRequest, uploadMediaFile, } from '../services/apiService';
import { getSavedProfile, saveProfile } from '../config/api';
const ITEM_CATEGORIES = [
    'Custom Gaming / Creator PC',
    'Office Workstation Build',
    'Bulk Laptops for Business',
    'CCTV Security & Surveillance',
    'School / Lab Setup',
    'Storage & Server Solutions',
    'Custom Components & Accessories',
];
const BUDGET_RANGES = [
    '₹25,000 - ₹45,000',
    '₹45,000 - ₹75,000',
    '₹75,000 - ₹1,20,000',
    '₹1,20,000 - ₹2,00,000+',
    'Custom / Flexible Budget',
];
const URGENCIES = [
    'Immediate (Ready to buy this week)',
    'Within 1 to 2 Weeks',
    'Planning & Budgeting Phase',
];
export const QuotationRequestScreen = ({ navigation }) => {
    const [customerName, setCustomerName] = useState('');
    const [phoneNumber, setPhoneNumber] = useState('');
    const [email, setEmail] = useState('');
    const [companyName, setCompanyName] = useState('');
    const [itemType, setItemType] = useState(ITEM_CATEGORIES[0]);
    const [specsDescription, setSpecsDescription] = useState('');
    const [budgetEstimate, setBudgetEstimate] = useState(BUDGET_RANGES[1]);
    const [urgency, setUrgency] = useState(URGENCIES[0]);
    const [imageUris, setImageUris] = useState([]);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [progressText, setProgressText] = useState('');
    const [successQuoteId, setSuccessQuoteId] = useState(null);
    useEffect(() => {
        getSavedProfile().then((p) => {
            if (p) {
                if (p.name)
                    setCustomerName(p.name);
                if (p.phone)
                    setPhoneNumber(p.phone);
                if (p.email)
                    setEmail(p.email);
            }
        });
    }, []);
    async function handleSubmit() {
        if (!customerName.trim()) {
            Alert.alert('Required Field', 'Please enter your name.');
            return;
        }
        if (!phoneNumber.trim() || phoneNumber.trim().length < 10) {
            Alert.alert('Required Field', 'Please enter a valid 10-digit mobile number.');
            return;
        }
        if (!specsDescription.trim()) {
            Alert.alert('Requirements Needed', 'Please describe the components, processor, graphics card, or IT requirements you need a price quote for.');
            return;
        }
        setIsSubmitting(true);
        setProgressText('Preparing quotation request...');
        try {
            const uploadedAttachments = [];
            if (imageUris.length > 0) {
                for (let i = 0; i < imageUris.length; i++) {
                    setProgressText(`Uploading spec attachment ${i + 1} of ${imageUris.length}...`);
                    try {
                        const uri = imageUris[i];
                        const ext = uri.split('.').pop() || 'jpg';
                        const url = await uploadMediaFile(uri, `quote_ref_${Date.now()}_${i}.${ext}`, 'image/jpeg');
                        uploadedAttachments.push(url);
                    }
                    catch (e) {
                        console.warn('Attachment upload failed', e);
                    }
                }
            }
            // Save profile
            const p = {
                name: customerName.trim(),
                phone: phoneNumber.trim(),
                email: email.trim() || undefined,
            };
            await saveProfile(p);
            setProgressText('Sending directly to Store Owner...');
            const payload = {
                customer_name: customerName.trim(),
                phone_number: phoneNumber.trim(),
                email: email.trim() || undefined,
                company_name: companyName.trim() || undefined,
                item_type: itemType,
                requirements_description: specsDescription.trim(),
                budget_estimate: budgetEstimate,
                urgency: urgency,
                attachment_urls: uploadedAttachments.length > 0 ? uploadedAttachments : undefined,
            };
            const res = await submitQuotationRequest(payload);
            setSuccessQuoteId(res.request?.request_number || 'QRQ-SENT');
            setSpecsDescription('');
            setImageUris([]);
        }
        catch (err) {
            console.error('Quotation submission error', err);
            Alert.alert('Submission Error', err?.message || 'Failed to submit quotation request.');
        }
        finally {
            setIsSubmitting(false);
            setProgressText('');
        }
    }
    return (<View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Request Custom Quotation</Text>
        <Text style={styles.headerSub}>Delivered directly to Gnapika Store Owner</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Owner Direct Banner */}
        <View style={styles.ownerBadge}>
          <Ionicons name="ribbon" size={20} color="#7c3aed"/>
          <View style={{ flex: 1 }}>
            <Text style={styles.ownerBadgeTitle}>Direct Owner Pricing</Text>
            <Text style={styles.ownerBadgeSub}>
              This request goes directly to the owner. You receive wholesale pricing, GST invoice estimates, and custom hardware advice.
            </Text>
          </View>
        </View>

        {/* Section 1: Customer Details */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionHeading}>1. Contact Information</Text>

          <Text style={styles.fieldLabel}>Your Full Name *</Text>
          <TextInput style={styles.input} placeholder="e.g. Anand Varma" value={customerName} onChangeText={setCustomerName}/>

          <View style={styles.row}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.fieldLabel}>Mobile Number *</Text>
              <TextInput style={styles.input} placeholder="10-digit number" keyboardType="phone-pad" maxLength={10} value={phoneNumber} onChangeText={setPhoneNumber}/>
            </View>

            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Email Address</Text>
              <TextInput style={styles.input} placeholder="For PDF quote" keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail}/>
            </View>
          </View>

          <Text style={styles.fieldLabel}>Company / Organization Name (Optional)</Text>
          <TextInput style={styles.input} placeholder="e.g. Sri Sai Technologies / Freelancer" value={companyName} onChangeText={setCompanyName}/>
        </View>

        {/* Section 2: Hardware Category & Specs */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionHeading}>2. Requirements & Specifications</Text>

          <Text style={styles.fieldLabel}>Select Requirement Category</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
            {ITEM_CATEGORIES.map((cat) => (<TouchableOpacity key={cat} style={[
                styles.chipBtn,
                itemType === cat && styles.chipBtnActive,
            ]} onPress={() => setItemType(cat)}>
                <Text style={[
                styles.chipBtnText,
                itemType === cat && styles.chipBtnTextActive,
            ]}>
                  {cat}
                </Text>
              </TouchableOpacity>))}
          </ScrollView>

          <Text style={styles.fieldLabel}>
            Detailed Hardware Specs or Software Needed *
          </Text>
          <TextInput style={[styles.input, styles.textArea]} placeholder="e.g. Intel Core i7 14th Gen, 32GB DDR5 RAM, RTX 4070 12GB GPU, 1TB Samsung Gen4 NVMe, 750W Gold PSU, 27-inch 2K 144Hz Monitor..." multiline numberOfLines={5} value={specsDescription} onChangeText={setSpecsDescription}/>

          <Text style={[styles.fieldLabel, { marginTop: 10 }]}>
            Attach Spec Screenshots or Bill References (Optional)
          </Text>
          <ImagePickerRow imageUris={imageUris} onImagesChanged={setImageUris} maxImages={3}/>
        </View>

        {/* Section 3: Budget & Timeline */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionHeading}>3. Budget & Purchase Timeline</Text>

          <Text style={styles.fieldLabel}>Estimated Budget Target</Text>
          {BUDGET_RANGES.map((b) => (<TouchableOpacity key={b} style={[
                styles.slotRadioBtn,
                budgetEstimate === b && styles.slotRadioBtnActive,
            ]} onPress={() => setBudgetEstimate(b)}>
              <Ionicons name={budgetEstimate === b ? 'radio-button-on' : 'radio-button-off'} size={18} color={budgetEstimate === b ? '#7c3aed' : '#94a3b8'}/>
              <Text style={[
                styles.slotRadioText,
                budgetEstimate === b && styles.slotRadioTextActive,
            ]}>
                {b}
              </Text>
            </TouchableOpacity>))}

          <Text style={[styles.fieldLabel, { marginTop: 12 }]}>When are you planning to buy?</Text>
          {URGENCIES.map((u) => (<TouchableOpacity key={u} style={[
                styles.slotRadioBtn,
                urgency === u && styles.slotRadioBtnActive,
            ]} onPress={() => setUrgency(u)}>
              <Ionicons name={urgency === u ? 'radio-button-on' : 'radio-button-off'} size={18} color={urgency === u ? '#7c3aed' : '#94a3b8'}/>
              <Text style={[
                styles.slotRadioText,
                urgency === u && styles.slotRadioTextActive,
            ]}>
                {u}
              </Text>
            </TouchableOpacity>))}
        </View>

        {/* Submit Button */}
        <TouchableOpacity style={[styles.submitBtn, isSubmitting && styles.submitBtnDisabled]} onPress={handleSubmit} disabled={isSubmitting} activeOpacity={0.8}>
          {isSubmitting ? (<View style={styles.submittingContent}>
              <ActivityIndicator color="#ffffff" size="small"/>
              <Text style={styles.submittingText}>{progressText}</Text>
            </View>) : (<View style={styles.submitInner}>
              <Ionicons name="send" size={18} color="#ffffff"/>
              <Text style={styles.submitBtnText}>Submit Quotation to Owner</Text>
            </View>)}
        </TouchableOpacity>
      </ScrollView>

      {/* Confirmation Modal */}
      <Modal visible={!!successQuoteId} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.successCard}>
            <View style={styles.successIconCircle}>
              <Ionicons name="checkmark-done-circle" size={54} color="#7c3aed"/>
            </View>

            <Text style={styles.successTitle}>Quotation Request Sent!</Text>
            <Text style={styles.successRefNumber}>Quote ID: {successQuoteId}</Text>

            <Text style={styles.successMessage}>
              Your specs have been forwarded directly to the shop owner. The owner will review component stock and provide a detailed quotation.
            </Text>

            <TouchableOpacity style={styles.doneBtn} onPress={() => {
            setSuccessQuoteId(null);
            navigation.navigate('TrackStatus');
        }}>
              <Text style={styles.doneBtnText}>View My Inquiries</Text>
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
        backgroundColor: '#4c1d95',
        paddingTop: 48,
        paddingBottom: 20,
        paddingHorizontal: 16,
    },
    headerTitle: {
        fontSize: 20,
        fontWeight: '800',
        color: '#ffffff',
    },
    headerSub: {
        fontSize: 12,
        color: '#c4b5fd',
        marginTop: 2,
    },
    scrollContent: {
        padding: 16,
        paddingBottom: 40,
    },
    ownerBadge: {
        flexDirection: 'row',
        backgroundColor: '#f5f3ff',
        borderWidth: 1,
        borderColor: '#ddd6fe',
        borderRadius: 12,
        padding: 12,
        alignItems: 'center',
        marginBottom: 16,
        gap: 12,
    },
    ownerBadgeTitle: {
        fontSize: 13,
        fontWeight: '700',
        color: '#6b21a8',
    },
    ownerBadgeSub: {
        fontSize: 11,
        color: '#7e22ce',
        lineHeight: 16,
        marginTop: 2,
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
        height: 100,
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
        backgroundColor: '#7c3aed',
        borderColor: '#7c3aed',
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
        borderColor: '#7c3aed',
        backgroundColor: '#faf5ff',
    },
    slotRadioText: {
        fontSize: 13,
        color: '#475569',
    },
    slotRadioTextActive: {
        color: '#6b21a8',
        fontWeight: '700',
    },
    submitBtn: {
        backgroundColor: '#7c3aed',
        borderRadius: 14,
        paddingVertical: 14,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 8,
        shadowColor: '#7c3aed',
        shadowOpacity: 0.3,
        shadowRadius: 8,
        elevation: 3,
    },
    submitBtnDisabled: {
        backgroundColor: '#c4b5fd',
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
        color: '#7c3aed',
        marginTop: 4,
        marginBottom: 8,
        backgroundColor: '#f5f3ff',
        paddingHorizontal: 12,
        paddingVertical: 4,
        borderRadius: 8,
    },
    successMessage: {
        fontSize: 13,
        color: '#64748b',
        textAlign: 'center',
        lineHeight: 18,
        marginBottom: 20,
    },
    doneBtn: {
        width: '100%',
        backgroundColor: '#7c3aed',
        borderRadius: 12,
        paddingVertical: 12,
        alignItems: 'center',
    },
    doneBtnText: {
        fontSize: 14,
        fontWeight: '800',
        color: '#ffffff',
    },
});
